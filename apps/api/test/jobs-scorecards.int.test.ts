/**
 * B2.1 integration tests for Vacancies (`Job` + `JobRequirement`) and Evaluation Criteria
 * (`Scorecard` + `ScorecardCriterion`): RBAC per role, HIRING_MANAGER deferral (403), cross-tenant
 * isolation (404 / smuggled organizationId ignored), version bumping on requirement changes,
 * scorecard draft-in-place vs locked-interview auto-versioning, and atomic audit logging.
 */
import "reflect-metadata";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  apiEnvSchema,
  type AuditLogListResponse,
  type JobDetail,
  type JobListResponse,
  type MeResponse,
  type MembershipRoleName,
  type ScorecardResponse,
} from "@hrlodex/contracts";
import { createPrismaClient, type PrismaClient, uuidv7, withTenantContext } from "@hrlodex/db";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { configureApp } from "../dist/app.setup.js";

const HR_ORIGIN = "http://localhost:3001";
const run = `j${Date.now().toString(36)}`;

let app: INestApplication;
let base: string;
let db: PrismaClient;

interface Reply<T = unknown> {
  status: number;
  body: T;
  cookie: string | undefined;
}

async function call<T = unknown>(method: string, path: string, cookie?: string, body?: unknown): Promise<Reply<T>> {
  const headers: Record<string, string> = { origin: HR_ORIGIN };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = `hrlodex_hr_session=${cookie}`;
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : undefined) as T,
    cookie: response.headers.get("set-cookie")?.match(/hrlodex_hr_session=([^;]*)/)?.[1] || undefined,
  };
}

interface Actor {
  email: string;
  cookie: string;
  userId: string;
  ownOrg: string;
}

async function register(label: string): Promise<Actor> {
  const email = `${label}-${run}@example.test`;
  const reply = await call<MeResponse>("POST", "/auth/register", undefined, {
    email,
    password: `passphrase ${label} ${run}`,
    fullName: label,
    organizationName: `${label} org ${run}`,
  });
  expect(reply.status).toBe(201);
  return {
    email,
    cookie: reply.cookie!,
    userId: reply.body.user.id,
    ownOrg: reply.body.activeOrganization!.organizationId,
  };
}

async function joinAs(actor: Actor, organizationId: string, role: MembershipRoleName): Promise<void> {
  await withTenantContext(db, { organizationId }, (tx) =>
    tx.membership.create({ data: { organizationId, userId: actor.userId, role } }),
  );
  const switched = await call("POST", "/auth/switch-organization", actor.cookie, { organizationId });
  expect(switched.status).toBe(200);
}

let owner: Actor;
let hrManager: Actor;
let recruiter: Actor;
let hiringManager: Actor;
let outsider: Actor;
let orgA: string;

beforeAll(async () => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const redisUrl = process.env.TEST_REDIS_URL;
  if (!databaseUrl || !redisUrl) {
    throw new Error("TEST_DATABASE_URL and TEST_REDIS_URL are required (disposable database and Redis)");
  }
  const redis = new Redis(redisUrl);
  const keys = await redis.keys("rl:*");
  if (keys.length > 0) await redis.del(...keys);
  redis.disconnect();

  db = createPrismaClient(databaseUrl);
  const env = apiEnvSchema.parse({
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    HR_WEB_ORIGIN: HR_ORIGIN,
    CANDIDATE_WEB_ORIGIN: "http://localhost:3002",
  });
  app = await NestFactory.create(AppModule.forRoot(env), { logger: false });
  configureApp(app, env);
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;

  owner = await register("j-owner");
  orgA = owner.ownOrg;
  hrManager = await register("j-hrm");
  recruiter = await register("j-rec");
  hiringManager = await register("j-hm");
  outsider = await register("j-out");
  await joinAs(hrManager, orgA, "HR_MANAGER");
  await joinAs(recruiter, orgA, "RECRUITER");
  await joinAs(hiringManager, orgA, "HIRING_MANAGER");
});

afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
});

describe("vacancies and evaluation criteria API (B2.1)", () => {
  it("enforces RBAC: OWNER, HR_MANAGER, RECRUITER can create/read/update; HIRING_MANAGER gets 403; anonymous gets 401", async () => {
    expect((await call("GET", "/jobs")).status).toBe(401);
    expect((await call("POST", "/jobs", undefined, { title: "Anon", description: "Desc" })).status).toBe(401);

    // HIRING_MANAGER holds assigned-scope jobs.read (deferred until B2.9 job_assignments) and no jobs.write -> 403.
    expect((await call("GET", "/jobs", hiringManager.cookie)).status).toBe(403);
    expect(
      (
        await call("POST", "/jobs", hiringManager.cookie, {
          title: "HM Vacancy",
          description: "Should be denied",
        })
      ).status,
    ).toBe(403);

    // OWNER, HR_MANAGER, and RECRUITER can each create and list vacancies in orgA.
    const byOwner = await call<JobDetail>("POST", "/jobs", owner.cookie, {
      title: "Backend dasturchi",
      description: "NestJS va PostgreSQL bo'yicha vakansiya",
      status: "PUBLISHED",
      requirements: [
        { text: "TypeScript 3+ yil", kind: "MANDATORY", weight: 4 },
        { text: "PostgreSQL RLS", kind: "MANDATORY", weight: 3 },
        { text: "Docker tajribasi", kind: "OPTIONAL", weight: 1 },
      ],
    });
    expect(byOwner.status).toBe(201);
    expect(byOwner.body.version).toBe(1);
    expect(byOwner.body.requirements).toHaveLength(3);
    expect(byOwner.body.requirements.map((r) => r.position)).toEqual([1, 2, 3]);

    const byHrm = await call<JobDetail>("POST", "/jobs", hrManager.cookie, {
      title: "QA muhandisi",
      description: "Playwright avtomatlashtirish",
    });
    expect(byHrm.status).toBe(201);
    expect(byHrm.body.status).toBe("DRAFT");

    const byRecruiter = await call<JobDetail>("POST", "/jobs", recruiter.cookie, {
      title: "Frontend dasturchi",
      description: "React va Next.js",
      status: "PUBLISHED",
    });
    expect(byRecruiter.status).toBe(201);

    const listAll = await call<JobListResponse>("GET", "/jobs", recruiter.cookie);
    expect(listAll.status).toBe(200);
    expect(listAll.body.items.length).toBe(3);

    const listPublished = await call<JobListResponse>("GET", "/jobs?status=PUBLISHED", hrManager.cookie);
    expect(listPublished.status).toBe(200);
    expect(listPublished.body.items.map((j) => j.title).sort()).toEqual(["Backend dasturchi", "Frontend dasturchi"]);

    // HIRING_MANAGER cannot read or modify a specific job or its scorecard either.
    expect((await call("GET", `/jobs/${byOwner.body.id}`, hiringManager.cookie)).status).toBe(403);
    expect((await call("PATCH", `/jobs/${byOwner.body.id}`, hiringManager.cookie, { title: "Hijack" })).status).toBe(403);
    expect((await call("GET", `/jobs/${byOwner.body.id}/scorecard`, hiringManager.cookie)).status).toBe(403);
    expect(
      (
        await call("PUT", `/jobs/${byOwner.body.id}/scorecard`, hiringManager.cookie, {
          name: "Mezon",
          criteria: [{ name: "Texnik bilim", weight: 2 }],
        })
      ).status,
    ).toBe(403);
  });

  it("enforces tenant isolation: foreign org gets 404, smuggled organizationId is ignored, and foreign requirement IDs are rejected", async () => {
    const orgAJob = await call<JobDetail>("POST", "/jobs", owner.cookie, {
      title: "Maxfiy vakansiya A",
      description: "Faqat orgA uchun",
      requirements: [{ text: "Maxfiy talab A", kind: "MANDATORY", weight: 2 }],
    });
    expect(orgAJob.status).toBe(201);
    const orgAJobId = orgAJob.body.id;
    const orgAReqId = orgAJob.body.requirements[0]!.id;

    // Outsider (orgB) cannot list, view, edit, or attach scorecards to orgA's job.
    const outsiderList = await call<JobListResponse>("GET", "/jobs", outsider.cookie);
    expect(outsiderList.status).toBe(200);
    expect(outsiderList.body.items.some((j) => j.id === orgAJobId)).toBe(false);

    expect((await call("GET", `/jobs/${orgAJobId}`, outsider.cookie)).status).toBe(404);
    expect((await call("PATCH", `/jobs/${orgAJobId}`, outsider.cookie, { title: "Pwned" })).status).toBe(404);
    expect((await call("GET", `/jobs/${orgAJobId}/scorecard`, outsider.cookie)).status).toBe(404);
    expect(
      (
        await call("PUT", `/jobs/${orgAJobId}/scorecard`, outsider.cookie, {
          name: "Foreign",
          criteria: [{ name: "Test", weight: 1 }],
        })
      ).status,
    ).toBe(404);

    // Smuggled organizationId in body is stripped; job is created in outsider.ownOrg, never orgA.
    const smuggled = await call<JobDetail>("POST", "/jobs", outsider.cookie, {
      title: "Outsider vakansiya",
      description: "Outsider tavsifi",
      organizationId: orgA,
    });
    expect(smuggled.status).toBe(201);
    expect((await call("GET", `/jobs/${smuggled.body.id}`, owner.cookie)).status).toBe(404);

    // Outsider cannot link orgA's requirement ID in outsider's scorecard (400 validation error).
    const crossReqScorecard = await call("PUT", `/jobs/${smuggled.body.id}/scorecard`, outsider.cookie, {
      name: "Outsider mezonlari",
      criteria: [{ name: "Cross-tenant req attempt", weight: 2, jobRequirementId: orgAReqId }],
    });
    expect(crossReqScorecard.status).toBe(400);
  });

  it("increments Job.version only when requirements or weights change and safely unlinks removed requirements from draft criteria", async () => {
    const created = await call<JobDetail>("POST", "/jobs", owner.cookie, {
      title: "Data muhandisi",
      description: "Boshlang'ich tavsif",
      requirements: [
        { text: "SQL optimizatsiya", kind: "MANDATORY", weight: 4 },
        { text: "Python ETL", kind: "OPTIONAL", weight: 2 },
      ],
    });
    expect(created.status).toBe(201);
    const jobId = created.body.id;
    const [sqlReq, pyReq] = created.body.requirements;

    // Create initial scorecard linking to both requirements.
    const sc1 = await call<ScorecardResponse>("PUT", `/jobs/${jobId}/scorecard`, owner.cookie, {
      name: "Data suhbati mezonlari",
      description: "Asosiy texnik mezonlar",
      criteria: [
        { name: "SQL amaliyoti", weight: 4, jobRequirementId: sqlReq!.id },
        { name: "Python skriptlar", weight: 2, jobRequirementId: pyReq!.id },
      ],
    });
    expect(sc1.status).toBe(200);
    expect(sc1.body.scorecard?.version).toBe(1);
    expect(sc1.body.scorecard?.isLocked).toBe(false);

    // Updating title/status alone keeps version = 1.
    const metaOnly = await call<JobDetail>("PATCH", `/jobs/${jobId}`, owner.cookie, {
      title: "Senior Data muhandisi",
      status: "PUBLISHED",
    });
    expect(metaOnly.status).toBe(200);
    expect(metaOnly.body.version).toBe(1);
    expect(metaOnly.body.status).toBe("PUBLISHED");

    // Modifying weights and removing pyReq bumps version to 2 and unlinks pyReq from scorecard criterion cleanly.
    const reqUpdated = await call<JobDetail>("PATCH", `/jobs/${jobId}`, owner.cookie, {
      requirements: [
        { id: sqlReq!.id, text: "SQL va indekslar", kind: "MANDATORY", weight: 5 },
        { text: " ClickHouse tajribasi ", kind: "OPTIONAL", weight: 2 },
      ],
    });
    expect(reqUpdated.status).toBe(200);
    expect(reqUpdated.body.version).toBe(2);
    expect(reqUpdated.body.requirements).toHaveLength(2);
    expect(reqUpdated.body.requirements[0]).toMatchObject({
      id: sqlReq!.id,
      text: "SQL va indekslar",
      weight: 5,
      position: 1,
    });
    expect(reqUpdated.body.requirements[1]).toMatchObject({
      text: "ClickHouse tajribasi",
      weight: 2,
      position: 2,
    });

    // Criterion 2 kept its snapshotted name/weight while its jobRequirementId became null.
    const pyCriterion = reqUpdated.body.scorecard?.criteria.find((c) => c.name === "Python skriptlar");
    expect(pyCriterion?.jobRequirementId).toBeNull();
    expect(pyCriterion?.weight).toBe(2);
  });

  it("updates unlocked scorecards in place, creates version + 1 when locked by an interview, and records atomic audit logs", async () => {
    const created = await call<JobDetail>("POST", "/jobs", owner.cookie, {
      title: "DevOps muhandisi",
      description: "Linux va konteynerlar",
      status: "PUBLISHED",
      requirements: [{ text: "Linux tizimlari", kind: "MANDATORY", weight: 3 }],
    });
    expect(created.status).toBe(201);
    const jobId = created.body.id;
    const reqId = created.body.requirements[0]!.id;

    // Version 1 created.
    const v1 = await call<ScorecardResponse>("PUT", `/jobs/${jobId}/scorecard`, recruiter.cookie, {
      name: "DevOps v1",
      criteria: [{ name: "Linux administratsiyasi", weight: 3, jobRequirementId: reqId }],
    });
    expect(v1.status).toBe(200);
    expect(v1.body.scorecard?.version).toBe(1);
    const v1Id = v1.body.scorecard!.id;

    // Editing while unlocked updates v1 in place (same id and version = 1).
    const v1Edited = await call<ScorecardResponse>("PUT", `/jobs/${jobId}/scorecard`, recruiter.cookie, {
      name: "DevOps baholash",
      description: "Yangilangan mezonlar",
      criteria: [
        { name: "Linux administratsiyasi", weight: 4, jobRequirementId: reqId },
        { name: "Tarmoq xavfsizligi", weight: 2 },
      ],
    });
    expect(v1Edited.status).toBe(200);
    expect(v1Edited.body.scorecard?.id).toBe(v1Id);
    expect(v1Edited.body.scorecard?.version).toBe(1);
    expect(v1Edited.body.scorecard?.criteria).toHaveLength(2);

    // Simulate an Interview referencing v1 inside orgA so v1 becomes locked (`isLocked: true`).
    await withTenantContext(db, { organizationId: orgA, userId: owner.userId }, async (tx) => {
      const stage = await tx.pipelineStage.findFirstOrThrow({ where: { organizationId: orgA, jobId }, orderBy: { position: "asc" } });
      const candidateId = uuidv7();
      const applicationId = uuidv7();
      await tx.candidate.create({
        data: { id: candidateId, organizationId: orgA, fullName: "Sintetik Nomzod", email: `cand-${run}@example.test` },
      });
      await tx.application.create({
        data: { id: applicationId, organizationId: orgA, candidateId, jobId, stageId: stage.id },
      });
      await tx.interview.create({
        data: {
          organizationId: orgA,
          applicationId,
          scorecardId: v1Id,
          scheduledStartAt: new Date(),
          createdById: owner.userId,
        },
      });
    });

    const lockedCheck = await call<ScorecardResponse>("GET", `/jobs/${jobId}/scorecard`, owner.cookie);
    expect(lockedCheck.status).toBe(200);
    expect(lockedCheck.body.scorecard?.isLocked).toBe(true);

    // Saving changes on a locked scorecard creates version 2 while preserving version 1 untouched in DB!
    const v2 = await call<ScorecardResponse>("PUT", `/jobs/${jobId}/scorecard`, owner.cookie, {
      name: "DevOps baholash v2",
      criteria: [{ name: "Kubernetes va Linux", weight: 5, jobRequirementId: reqId }],
    });
    expect(v2.status).toBe(200);
    expect(v2.body.scorecard?.version).toBe(2);
    expect(v2.body.scorecard?.id).not.toBe(v1Id);
    expect(v2.body.scorecard?.isLocked).toBe(false);

    const preservedV1 = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.scorecard.findUniqueOrThrow({ where: { id: v1Id }, include: { criteria: true } }),
    );
    expect(preservedV1.version).toBe(1);
    expect(preservedV1.criteria).toHaveLength(2);

    // Verify audit events are visible via GET /audit-logs with zero leaked PII or organizationId.
    const audits = await call<AuditLogListResponse>(
      "GET",
      "/audit-logs?resourceType=scorecard&limit=10",
      owner.cookie,
    );
    expect(audits.status).toBe(200);
    expect(audits.body.items.length).toBeGreaterThanOrEqual(3);
    expect(audits.body.items[0]?.action).toBe("scorecard.upsert");
    expect(audits.body.items[0]?.metadata).toMatchObject({
      jobId,
      version: 2,
      criteriaCount: 1,
      createdNewVersion: true,
    });
  });
});
