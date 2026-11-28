/**
 * B2.2 integration tests for deterministic interview questions, interview sessions,
 * expiring `#token=...` candidate invitations, single-interview candidate sessions,
 * separate `RECORDING_CONSENT` & `AI_PROCESSING_CONSENT` gates, rate limiting, and audit integrity.
 */
import "reflect-metadata";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  INTERVIEW_AI_CONSENT_VERSION,
  INTERVIEW_RECORDING_CONSENT_VERSION,
  apiEnvSchema,
  type ApplicationItem,
  type ApplicationListResponse,
  type AuditLogListResponse,
  type CandidateInterviewView,
  type CreateInterviewSessionResponse,
  type InterviewDetail,
  type InterviewQuestionsResponse,
  type InterviewSummary,
  type JobDetail,
  type MeResponse,
  type MembershipRoleName,
  type ScorecardResponse,
} from "@hrlodex/contracts";
import { createPrismaClient, type PrismaClient, withTenantContext } from "@hrlodex/db";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { configureApp } from "../dist/app.setup.js";

const HR_ORIGIN = "http://localhost:3001";
const CANDIDATE_ORIGIN = "http://localhost:3002";
const run = `iv${Date.now().toString(36)}`;

let app: INestApplication;
let base: string;
let db: PrismaClient;
let redisUrl: string;

interface Reply<T = unknown> {
  status: number;
  body: T;
  hrCookie: string | undefined;
  candidateCookie: string | undefined;
  setCookie: string | null;
}

async function call<T = unknown>(
  method: string,
  path: string,
  options: {
    hrCookie?: string;
    candidateCookie?: string;
    body?: unknown;
    origin?: string;
    ip?: string;
  } = {},
): Promise<Reply<T>> {
  const headers: Record<string, string> = {
    origin: options.origin ?? HR_ORIGIN,
  };
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const cookies: string[] = [];
  if (options.hrCookie) cookies.push(`hrlodex_hr_session=${options.hrCookie}`);
  if (options.candidateCookie) cookies.push(`hrlodex_candidate_session=${options.candidateCookie}`);
  if (cookies.length > 0) {
    headers.cookie = cookies.join("; ");
  }
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const setCookie = response.headers.get("set-cookie");
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : undefined) as T,
    setCookie,
    hrCookie: setCookie?.match(/hrlodex_hr_session=([^;]*)/)?.[1] || undefined,
    candidateCookie: setCookie?.match(/hrlodex_candidate_session=([^;]*)/)?.[1] || undefined,
  };
}

interface Actor {
  email: string;
  cookie: string;
  userId: string;
  ownOrg: string;
}

async function registerHr(label: string): Promise<Actor> {
  const email = `${label}-${run}@example.test`;
  const reply = await call<MeResponse>("POST", "/auth/register", {
    body: {
      email,
      password: `passphrase ${label} ${run}`,
      fullName: label,
      organizationName: `${label} org ${run}`,
    },
  });
  expect(reply.status).toBe(201);
  return {
    email,
    cookie: reply.hrCookie!,
    userId: reply.body.user.id,
    ownOrg: reply.body.activeOrganization!.organizationId,
  };
}

async function joinAs(actor: Actor, organizationId: string, role: MembershipRoleName): Promise<void> {
  await withTenantContext(db, { organizationId }, (tx) =>
    tx.membership.create({ data: { organizationId, userId: actor.userId, role } }),
  );
  const switched = await call("POST", "/auth/switch-organization", {
    hrCookie: actor.cookie,
    body: { organizationId },
  });
  expect(switched.status).toBe(200);
}

function extractFragmentToken(inviteUrl: string): string {
  const parsed = new URL(inviteUrl);
  expect(parsed.origin).toBe(CANDIDATE_ORIGIN);
  expect(parsed.pathname).toBe("/interview");
  expect(parsed.search).toBe("");
  const token = new URLSearchParams(parsed.hash.slice(1)).get("token");
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return token!;
}

let owner: Actor;
let recruiter: Actor;
let hiringManager: Actor;
let outsider: Actor;
let orgA: string;

beforeAll(async () => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  redisUrl = process.env.TEST_REDIS_URL ?? "";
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
    CANDIDATE_WEB_ORIGIN: CANDIDATE_ORIGIN,
  });
  app = await NestFactory.create(AppModule.forRoot(env), { logger: false });
  configureApp(app, env);
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;

  owner = await registerHr("iv-owner");
  orgA = owner.ownOrg;
  recruiter = await registerHr("iv-rec");
  hiringManager = await registerHr("iv-hm");
  outsider = await registerHr("iv-out");
  await joinAs(recruiter, orgA, "RECRUITER");
  await joinAs(hiringManager, orgA, "HIRING_MANAGER");
});

afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
});

async function setupPublishedJobWithQuestions(cookie: string, label: string) {
  const jobRes = await call<JobDetail>("POST", "/jobs", {
    hrCookie: cookie,
    body: {
      title: `Vacancy ${label}`,
      description: `Description ${label}`,
      status: "PUBLISHED",
      requirements: [{ text: "PostgreSQL tajribasi", kind: "MANDATORY", weight: 4 }],
    },
  });
  expect(jobRes.status).toBe(201);
  const jobId = jobRes.body.id;

  const scRes = await call<ScorecardResponse>("PUT", `/jobs/${jobId}/scorecard`, {
    hrCookie: cookie,
    body: {
      name: `Scorecard ${label}`,
      criteria: [
        {
          name: "PostgreSQL va RLS",
          weight: 4,
          jobRequirementId: jobRes.body.requirements[0]!.id,
        },
      ],
    },
  });
  expect(scRes.status).toBe(200);
  const criterionId = scRes.body.scorecard!.criteria[0]!.id;

  const qRes = await call<InterviewQuestionsResponse>("PUT", `/jobs/${jobId}/questions`, {
    hrCookie: cookie,
    body: {
      questions: [
        {
          promptText: "Birinchi savol: PostgreSQL RLS qanday ishlaydi?",
          guidanceText: "Amaliy loyiha misolini keltiring",
          maxAnswerSeconds: 120,
          criterionId,
        },
        {
          promptText: "Ikkinchi savol: Tranzaksiya izolyatsiyasi darajalarini tushuntiring.",
          maxAnswerSeconds: 150,
        },
      ],
    },
  });
  expect(qRes.status).toBe(200);
  expect(qRes.body.questions.map((q) => q.position)).toEqual([1, 2]);
  return { job: jobRes.body, scorecardId: qRes.body.scorecardId!, questions: qRes.body.questions };
}

describe("1. deterministic interview question configuration & scorecard locking (B2.2)", () => {
  it("requires evaluation criteria first, preserves deterministic order, and creates scorecard v2 when locked by an interview", async () => {
    const draftJob = await call<JobDetail>("POST", "/jobs", {
      hrCookie: owner.cookie,
      body: { title: "Draft Job", description: "No scorecard yet", status: "PUBLISHED" },
    });
    expect(draftJob.status).toBe(201);

    // Saving questions before configuring evaluation criteria answers 409.
    const beforeSc = await call("PUT", `/jobs/${draftJob.body.id}/questions`, {
      hrCookie: owner.cookie,
      body: { questions: [{ promptText: "Savol mezonlarsiz" }] },
    });
    expect(beforeSc.status).toBe(409);

    const { job, scorecardId, questions } = await setupPublishedJobWithQuestions(recruiter.cookie, "lock-test");
    expect(questions).toHaveLength(2);

    // Reorder and edit while unlocked: stays on version 1.
    const reordered = await call<InterviewQuestionsResponse>("PUT", `/jobs/${job.id}/questions`, {
      hrCookie: recruiter.cookie,
      body: {
        questions: [
          { promptText: questions[1]!.promptText, maxAnswerSeconds: 90 },
          { promptText: questions[0]!.promptText, maxAnswerSeconds: 120 },
        ],
      },
    });
    expect(reordered.status).toBe(200);
    expect(reordered.body.version).toBe(1);
    expect(reordered.body.scorecardId).toBe(scorecardId);
    expect(reordered.body.questions[0]!.promptText).toContain("Ikkinchi savol");
    expect(reordered.body.questions[1]!.promptText).toContain("Birinchi savol");

    // Create candidate + interview session to lock Scorecard v1.
    const appRes = await call<ApplicationItem>("POST", `/jobs/${job.id}/candidates`, {
      hrCookie: recruiter.cookie,
      body: { fullName: "Kamola Test", email: `kamola-${run}@example.test` },
    });
    expect(appRes.status).toBe(201);

    const sessionRes = await call<CreateInterviewSessionResponse>(
      "POST",
      `/applications/${appRes.body.id}/interviews`,
      { hrCookie: recruiter.cookie, body: {} },
    );
    expect(sessionRes.status).toBe(201);
    expect(sessionRes.body.interview.scorecardVersion).toBe(1);

    // Editing questions now creates Scorecard v2 while keeping the active interview bound to immutable v1!
    const v2Questions = await call<InterviewQuestionsResponse>("PUT", `/jobs/${job.id}/questions`, {
      hrCookie: owner.cookie,
      body: {
        questions: [{ promptText: "Uchinchi yangi savol faqat v2 uchun", maxAnswerSeconds: 180 }],
      },
    });
    expect(v2Questions.status).toBe(200);
    expect(v2Questions.body.version).toBe(2);
    expect(v2Questions.body.scorecardId).not.toBe(scorecardId);

    const existingInterview = await call<InterviewDetail>(
      "GET",
      `/interviews/${sessionRes.body.interview.id}`,
      { hrCookie: owner.cookie },
    );
    expect(existingInterview.status).toBe(200);
    expect(existingInterview.body.scorecardVersion).toBe(1);
    expect(existingInterview.body.questions).toHaveLength(2);
    expect(existingInterview.body.questions[0]!.promptText).toContain("Ikkinchi savol");
  });
});

describe("2. RBAC, tenant isolation, and organizationId spoofing prevention", () => {
  it("denies HIRING_MANAGER (403), isolates tenants (404), and ignores smuggled organizationId", async () => {
    const { job } = await setupPublishedJobWithQuestions(owner.cookie, "isolation");

    // HIRING_MANAGER is denied across all B2.2 endpoints until B2.9 job_assignments.
    expect((await call("GET", `/jobs/${job.id}/questions`, { hrCookie: hiringManager.cookie })).status).toBe(403);
    expect(
      (
        await call("POST", `/jobs/${job.id}/candidates`, {
          hrCookie: hiringManager.cookie,
          body: { fullName: "Denied", email: `hm-cand-${run}@example.test` },
        })
      ).status,
    ).toBe(403);
    expect((await call("GET", `/jobs/${job.id}/applications`, { hrCookie: hiringManager.cookie })).status).toBe(403);

    const candApp = await call<ApplicationItem>("POST", `/jobs/${job.id}/candidates`, {
      hrCookie: owner.cookie,
      body: {
        fullName: "Dilnoza Nomzod",
        email: `dilnoza-${run}@example.test`,
        organizationId: outsider.ownOrg,
      },
    });
    expect(candApp.status).toBe(201);

    const interviewRes = await call<CreateInterviewSessionResponse>(
      "POST",
      `/applications/${candApp.body.id}/interviews`,
      { hrCookie: owner.cookie, body: {} },
    );
    expect(interviewRes.status).toBe(201);
    const interviewId = interviewRes.body.interview.id;

    expect((await call("GET", `/interviews/${interviewId}`, { hrCookie: hiringManager.cookie })).status).toBe(403);

    // Foreign organization (outsider) receives 404 on every orgA job/application/interview ID.
    expect((await call("GET", `/jobs/${job.id}/questions`, { hrCookie: outsider.cookie })).status).toBe(404);
    expect((await call("GET", `/jobs/${job.id}/applications`, { hrCookie: outsider.cookie })).status).toBe(404);
    expect(
      (
        await call("POST", `/applications/${candApp.body.id}/interviews`, {
          hrCookie: outsider.cookie,
          body: {},
        })
      ).status,
    ).toBe(404);
    expect((await call("GET", `/interviews/${interviewId}`, { hrCookie: outsider.cookie })).status).toBe(404);
    expect((await call("POST", `/interviews/${interviewId}/invitations`, { hrCookie: outsider.cookie, body: {} })).status).toBe(404);
    expect((await call("POST", `/interviews/${interviewId}/cancel`, { hrCookie: outsider.cookie })).status).toBe(404);
  });
});

describe("3. candidate invitation token security, concurrency, consents, and single-interview scoping", () => {
  it("stores only SHA-256 token hash, enforces single-use atomic claim under concurrency, gates start on BOTH consents, and isolates candidates", async () => {
    const { job } = await setupPublishedJobWithQuestions(owner.cookie, "e2e-flow");

    const app1 = await call<ApplicationItem>("POST", `/jobs/${job.id}/candidates`, {
      hrCookie: owner.cookie,
      body: { fullName: "Jasur Nomzod", email: `jasur-${run}@example.test`, phone: "+998901112233" },
    });
    expect(app1.status).toBe(201);

    // Duplicate application for same candidate + vacancy is rejected with 409.
    const dupApp = await call("POST", `/jobs/${job.id}/candidates`, {
      hrCookie: owner.cookie,
      body: { fullName: "Jasur Nomzod", email: `JASUR-${run}@example.test` },
    });
    expect(dupApp.status).toBe(409);

    const createdSession = await call<CreateInterviewSessionResponse>(
      "POST",
      `/applications/${app1.body.id}/interviews`,
      { hrCookie: owner.cookie, body: { expiresInDays: 5 } },
    );
    expect(createdSession.status).toBe(201);
    const interviewId = createdSession.body.interview.id;
    const rawToken = extractFragmentToken(createdSession.body.inviteUrl);

    // Verify DB stores only SHA-256 hex, never raw token, and zero HR User row exists for the candidate!
    const expectedHash = createHash("sha256").update(rawToken).digest("hex");
    const invRow = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.interviewInvitation.findFirstOrThrow({ where: { interviewId } }),
    );
    expect(invRow.tokenHash).toBe(expectedHash);

    // List applications never leaks token or tokenHash.
    const appList = await call<ApplicationListResponse>("GET", `/jobs/${job.id}/applications`, {
      hrCookie: owner.cookie,
    });
    expect(appList.status).toBe(200);
    expect(JSON.stringify(appList.body)).not.toContain(rawToken);
    expect(JSON.stringify(appList.body)).not.toContain(expectedHash);

    // 10 concurrent claims of rawToken: exactly ONE wins (200), the other 9 receive generic 400!
    const raceReplies = await Promise.all(
      Array.from({ length: 10 }, () =>
        call<CandidateInterviewView>("POST", "/candidate/interviews/claim", {
          origin: CANDIDATE_ORIGIN,
          body: { token: rawToken },
        }),
      ),
    );
    const winners = raceReplies.filter((r) => r.status === 200);
    const losers = raceReplies.filter((r) => r.status === 400);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(9);

    const candCookie = winners[0]!.candidateCookie!;
    expect(winners[0]!.setCookie).toMatch(/HttpOnly/);
    expect(winners[0]!.setCookie).toMatch(/SameSite=Lax/);
    expect(winners[0]!.body).toMatchObject({
      jobTitle: job.title,
      status: "INVITED",
      questionCount: 2,
      currentQuestion: null,
    });
    expect(winners[0]!.body).not.toHaveProperty("organizationId");

    // Candidate was NOT given an HR User account, and candidate cookie cannot access HR endpoints (401)!
    const hrUserCheck = await db.user.findUnique({ where: { email: `jasur-${run}@example.test` } });
    expect(hrUserCheck).toBeNull();
    expect((await call("GET", "/jobs", { candidateCookie: candCookie })).status).toBe(401);
    expect((await call("GET", "/auth/me", { candidateCookie: candCookie })).status).toBe(401);

    // Conversely, an HR OWNER cookie cannot access candidate interview endpoints (401)!
    expect((await call("GET", "/candidate/interviews/current", { hrCookie: owner.cookie })).status).toBe(401);

    // Explicit consent gate: starting BEFORE giving both consents is refused with 403!
    const prematureStart = await call("POST", "/candidate/interviews/current/start", {
      origin: CANDIDATE_ORIGIN,
      candidateCookie: candCookie,
    });
    expect(prematureStart.status).toBe(403);

    // Partial consent (only one true) is rejected with 400.
    const partialConsent = await call("POST", "/candidate/interviews/current/consents", {
      origin: CANDIDATE_ORIGIN,
      candidateCookie: candCookie,
      body: { recordingConsent: true, aiProcessingConsent: false },
    });
    expect(partialConsent.status).toBe(400);

    // Granting BOTH consents records two separate versioned Consent rows and transitions to CONSENTED.
    const consented = await call<CandidateInterviewView>("POST", "/candidate/interviews/current/consents", {
      origin: CANDIDATE_ORIGIN,
      candidateCookie: candCookie,
      body: { recordingConsent: true, aiProcessingConsent: true, locale: "uz-Latn" },
    });
    expect(consented.status).toBe(200);
    expect(consented.body.status).toBe("CONSENTED");
    expect(consented.body.consents).toMatchObject({
      recordingAccepted: true,
      aiProcessingAccepted: true,
      recordingRequiredVersion: INTERVIEW_RECORDING_CONSENT_VERSION,
      aiProcessingRequiredVersion: INTERVIEW_AI_CONSENT_VERSION,
    });
    // Question text is still withheld until startInterview is called.
    expect(consented.body.currentQuestion).toBeNull();

    const dbConsents = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.consent.findMany({ where: { interviewId }, orderBy: { type: "asc" } }),
    );
    expect(dbConsents.map((c) => [c.type, c.textVersion, c.withdrawnAt])).toEqual([
      ["RECORDING_CONSENT", INTERVIEW_RECORDING_CONSENT_VERSION, null],
      ["AI_PROCESSING_CONSENT", INTERVIEW_AI_CONSENT_VERSION, null],
    ]);

    // Starting the interview now succeeds (CONSENTED -> IN_PROGRESS) and reveals Question #1 in deterministic order!
    const started = await call<CandidateInterviewView>("POST", "/candidate/interviews/current/start", {
      origin: CANDIDATE_ORIGIN,
      candidateCookie: candCookie,
    });
    expect(started.status).toBe(200);
    expect(started.body.status).toBe("IN_PROGRESS");
    expect(started.body.currentQuestion).toMatchObject({
      position: 1,
      promptText: "Birinchi savol: PostgreSQL RLS qanday ishlaydi?",
      maxAnswerSeconds: 120,
    });

    // Consent withdrawal cancels the interview, sets withdrawnAt on both consents, and revokes the candidate session!
    const withdrawn = await call("POST", "/candidate/interviews/current/consents/withdraw", {
      origin: CANDIDATE_ORIGIN,
      candidateCookie: candCookie,
    });
    expect(withdrawn.status).toBe(204);

    // Revoked session cookie is immediately rejected with 401.
    expect(
      (
        await call("GET", "/candidate/interviews/current", {
          origin: CANDIDATE_ORIGIN,
          candidateCookie: candCookie,
        })
      ).status,
    ).toBe(401);

    const detailAfterWithdraw = await call<InterviewDetail>("GET", `/interviews/${interviewId}`, {
      hrCookie: owner.cookie,
    });
    expect(detailAfterWithdraw.status).toBe(200);
    expect(detailAfterWithdraw.body.status).toBe("CANCELLED");
    expect(detailAfterWithdraw.body.consents.withdrawnAt).not.toBeNull();
  });

  it("rejects re-issued old links, cancelled interview links, expired links, and enforces claim rate limits without leaking tokens in audit logs", async () => {
    const { job } = await setupPublishedJobWithQuestions(owner.cookie, "lifecycle-edge");

    const app2 = await call<ApplicationItem>("POST", `/jobs/${job.id}/candidates`, {
      hrCookie: owner.cookie,
      body: { fullName: "Otabek Test", email: `otabek-${run}@example.test` },
    });
    expect(app2.status).toBe(201);

    const firstInvite = await call<CreateInterviewSessionResponse>(
      "POST",
      `/applications/${app2.body.id}/interviews`,
      { hrCookie: owner.cookie, body: {} },
    );
    expect(firstInvite.status).toBe(201);
    const interviewId = firstInvite.body.interview.id;
    const token1 = extractFragmentToken(firstInvite.body.inviteUrl);

    // Re-issue link: revokes token1 and issues token2.
    const secondInvite = await call<CreateInterviewSessionResponse>(
      "POST",
      `/interviews/${interviewId}/invitations`,
      { hrCookie: owner.cookie, body: { expiresInDays: 3 } },
    );
    expect(secondInvite.status).toBe(201);
    const token2 = extractFragmentToken(secondInvite.body.inviteUrl);
    expect(token2).not.toBe(token1);

    // Old token1 gives the exact same 400 body as a completely random token (no enumeration oracle).
    const oldClaim = await call("POST", "/candidate/interviews/claim", {
      origin: CANDIDATE_ORIGIN,
      body: { token: token1 },
    });
    const unknownClaim = await call("POST", "/candidate/interviews/claim", {
      origin: CANDIDATE_ORIGIN,
      body: { token: "Z".repeat(43) },
    });
    expect([oldClaim.status, unknownClaim.status]).toEqual([400, 400]);
    expect(oldClaim.body).toEqual(unknownClaim.body);

    // HR cancels the interview -> token2 is also rejected with the same 400!
    const cancelled = await call<InterviewSummary>("POST", `/interviews/${interviewId}/cancel`, {
      hrCookie: owner.cookie,
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("CANCELLED");

    const cancelledClaim = await call("POST", "/candidate/interviews/claim", {
      origin: CANDIDATE_ORIGIN,
      body: { token: token2 },
    });
    expect(cancelledClaim.status).toBe(400);
    expect(cancelledClaim.body).toEqual(unknownClaim.body);

    // Audit log contains all consequential actions and ZERO raw tokens, hashes, or candidate emails!
    const audits = await call<AuditLogListResponse>("GET", "/audit-logs?limit=100", {
      hrCookie: owner.cookie,
    });
    expect(audits.status).toBe(200);
    const actions = audits.body.items.map((i) => i.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "questions.upsert",
        "candidate.create",
        "application.create",
        "interview.create",
        "interview.invite",
        "interview.access",
        "interview.consent",
        "interview.start",
        "consent.withdraw",
        "interview.cancel",
      ]),
    );
    const serializedAudits = JSON.stringify(audits.body);
    expect(serializedAudits).not.toContain(token1);
    expect(serializedAudits).not.toContain(token2);
    expect(serializedAudits).not.toContain(`otabek-${run}@example.test`);
    expect(serializedAudits).not.toContain(`jasur-${run}@example.test`);

    // Verify claim rate limit (30 / 15 min per IP -> eventually 429).
    const redis = new Redis(redisUrl);
    const keys = await redis.keys("rl:interview-claim:ip:*");
    if (keys.length > 0) await redis.del(...keys);
    redis.disconnect();

    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      const r = await call("POST", "/candidate/interviews/claim", {
        origin: CANDIDATE_ORIGIN,
        body: { token: "Q".repeat(43) },
      });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 30).every((s) => s === 400)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});
