/**
 * B1.5c organization member management over HTTP, against the compiled API and a disposable
 * PostgreSQL + Redis. Covers: RBAC matrix across all 4 roles, role-assignment hierarchy,
 * cross-tenant 404 isolation, smuggled organizationId rejection/stripping, last-owner protection,
 * active-session invalidation with multi-org preservation, audit events, and concurrent
 * co-owner demotion/removal serialization under database row locks.
 */
import "reflect-metadata";
import type { AddressInfo } from "node:net";
import { ForbiddenException, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  apiEnvSchema,
  type MeResponse,
  type MemberListResponse,
  type MemberSummary,
  type MembershipRoleName,
} from "@hrlodex/contracts";
import { createPrismaClient, type PrismaClient, withTenantContext } from "@hrlodex/db";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { configureApp } from "../dist/app.setup.js";
import { MembersService } from "../dist/members/members.service.js";

const HR_ORIGIN = "http://localhost:3001";
const MISSING_UUID = "01890000-0000-7000-8000-000000000000";
const run = `m${Date.now().toString(36)}`;

let app: INestApplication;
let base: string;
let db: PrismaClient;
let redis: Redis;

interface Reply<T = unknown> {
  status: number;
  body: T;
  cookie: string | undefined;
}

async function call<T = unknown>(
  method: string,
  path: string,
  cookie?: string,
  body?: unknown,
): Promise<Reply<T>> {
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
  password: string;
  cookie: string;
  userId: string;
  ownOrg: string;
}

async function register(label: string): Promise<Actor> {
  const email = `${label}-${run}@example.test`;
  const password = `passphrase ${label} ${run}`;
  const reply = await call<MeResponse>("POST", "/auth/register", undefined, {
    email,
    password,
    fullName: `Name ${label}`,
    organizationName: `Org ${label} ${run}`,
  });
  expect(reply.status).toBe(201);
  return {
    email,
    password,
    cookie: reply.cookie!,
    userId: reply.body.user.id,
    ownOrg: reply.body.activeOrganization!.organizationId,
  };
}

async function joinAs(actor: Actor, organizationId: string, role: MembershipRoleName): Promise<string> {
  const membership = await withTenantContext(db, { organizationId }, (tx) =>
    tx.membership.create({
      data: { organizationId, userId: actor.userId, role },
      select: { id: true },
    }),
  );
  const switched = await call("POST", "/auth/switch-organization", actor.cookie, { organizationId });
  expect(switched.status).toBe(200);
  return membership.id;
}

async function clearLimits(): Promise<void> {
  const keys = await redis.keys("rl:*");
  if (keys.length > 0) await redis.del(...keys);
}

let owner: Actor;
let hrManager: Actor;
let recruiter: Actor;
let hiringManager: Actor;
let outsider: Actor;
let orgA: string;
let ownerMembershipId: string;
let hrManagerMembershipId: string;
let recruiterMembershipId: string;
let hiringManagerMembershipId: string;
let outsiderMembershipId: string;

beforeAll(async () => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const redisUrl = process.env.TEST_REDIS_URL;
  if (!databaseUrl || !redisUrl) {
    throw new Error("TEST_DATABASE_URL and TEST_REDIS_URL are required (disposable database and Redis)");
  }
  redis = new Redis(redisUrl);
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

  await clearLimits();
  owner = await register("owner");
  orgA = owner.ownOrg;
  hrManager = await register("hrm");
  recruiter = await register("rec");
  hiringManager = await register("hm");
  outsider = await register("outsider");

  const ownerRow = await withTenantContext(db, { organizationId: orgA }, (tx) =>
    tx.membership.findFirstOrThrow({ where: { organizationId: orgA, userId: owner.userId }, select: { id: true } }),
  );
  ownerMembershipId = ownerRow.id;
  hrManagerMembershipId = await joinAs(hrManager, orgA, "HR_MANAGER");
  recruiterMembershipId = await joinAs(recruiter, orgA, "RECRUITER");
  hiringManagerMembershipId = await joinAs(hiringManager, orgA, "HIRING_MANAGER");

  const outsiderRow = await withTenantContext(db, { organizationId: outsider.ownOrg }, (tx) =>
    tx.membership.findFirstOrThrow({
      where: { organizationId: outsider.ownOrg, userId: outsider.userId },
      select: { id: true },
    }),
  );
  outsiderMembershipId = outsiderRow.id;
});

beforeEach(clearLimits);

afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
  redis?.disconnect();
});

describe("1 and 2. listing and RBAC permissions across all roles", () => {
  it("OWNER, HR_MANAGER, and RECRUITER can list members; HIRING_MANAGER gets 403 and anonymous gets 401", async () => {
    const [ownerRes, hrmRes, recRes, hmRes, anonRes] = await Promise.all([
      call<MemberListResponse>("GET", "/members", owner.cookie),
      call<MemberListResponse>("GET", "/members", hrManager.cookie),
      call<MemberListResponse>("GET", "/members", recruiter.cookie),
      call("GET", "/members", hiringManager.cookie),
      call("GET", "/members"),
    ]);

    expect([ownerRes.status, hrmRes.status, recRes.status, hmRes.status, anonRes.status]).toEqual([
      200, 200, 200, 403, 401,
    ]);
    expect(ownerRes.body).toHaveLength(4);
    expect(ownerRes.body.map((m) => m.id)).toEqual([
      ownerMembershipId,
      hrManagerMembershipId,
      recruiterMembershipId,
      hiringManagerMembershipId,
    ]);
    expect(ownerRes.body[0]).toMatchObject({
      id: ownerMembershipId,
      userId: owner.userId,
      email: owner.email,
      fullName: "Name owner",
      role: "OWNER",
    });
    expect(JSON.stringify(ownerRes.body)).not.toMatch(/password/i);
  });

  it("only OWNER has members.manage for PATCH and DELETE; other roles get 403 and anonymous gets 401", async () => {
    const patchStatuses = await Promise.all([
      call("PATCH", `/members/${recruiterMembershipId}`, hrManager.cookie, { role: "HIRING_MANAGER" }),
      call("PATCH", `/members/${recruiterMembershipId}`, recruiter.cookie, { role: "HIRING_MANAGER" }),
      call("PATCH", `/members/${recruiterMembershipId}`, hiringManager.cookie, { role: "HIRING_MANAGER" }),
      call("PATCH", `/members/${recruiterMembershipId}`, undefined, { role: "HIRING_MANAGER" }),
    ]);
    expect(patchStatuses.map((r) => r.status)).toEqual([403, 403, 403, 401]);

    const deleteStatuses = await Promise.all([
      call("DELETE", `/members/${recruiterMembershipId}`, hrManager.cookie),
      call("DELETE", `/members/${recruiterMembershipId}`, recruiter.cookie),
      call("DELETE", `/members/${recruiterMembershipId}`, hiringManager.cookie),
      call("DELETE", `/members/${recruiterMembershipId}`),
    ]);
    expect(deleteStatuses.map((r) => r.status)).toEqual([403, 403, 403, 401]);
  });

  it("OWNER can update member roles across all permitted roles", async () => {
    const toHm = await call<MemberSummary>("PATCH", `/members/${recruiterMembershipId}`, owner.cookie, {
      role: "HIRING_MANAGER",
    });
    expect(toHm.status).toBe(200);
    expect(toHm.body).toMatchObject({ id: recruiterMembershipId, userId: recruiter.userId, role: "HIRING_MANAGER" });

    // Immediate RBAC effect: the demoted member now loses members.read (403).
    expect((await call("GET", "/members", recruiter.cookie)).status).toBe(403);

    // Restore back to RECRUITER and verify access returns immediately.
    const backToRec = await call<MemberSummary>("PATCH", `/members/${recruiterMembershipId}`, owner.cookie, {
      role: "RECRUITER",
    });
    expect(backToRec.status).toBe(200);
    expect(backToRec.body.role).toBe("RECRUITER");
    expect((await call("GET", "/members", recruiter.cookie)).status).toBe(200);
  });
});

describe("3. invalid and unauthorized role assignments", () => {
  it("rejects invalid role names and malformed member UUIDs with 400", async () => {
    expect((await call("PATCH", `/members/${recruiterMembershipId}`, owner.cookie, { role: "ADMIN" })).status).toBe(400);
    expect((await call("PATCH", `/members/${recruiterMembershipId}`, owner.cookie, {})).status).toBe(400);
    expect((await call("PATCH", "/members/not-a-uuid", owner.cookie, { role: "RECRUITER" })).status).toBe(400);
    expect((await call("DELETE", "/members/not-a-uuid", owner.cookie)).status).toBe(400);
  });

  it("enforces canAssignRole hierarchy in MembersService defense-in-depth checks", async () => {
    const service = app.get(MembersService);
    const peerHrm = await register("peer-hrm");
    const peerHrmMembershipId = await joinAs(peerHrm, orgA, "HR_MANAGER");
    const hrmContext = {
      sessionId: "01890000-0000-7000-8000-000000000099",
      userId: hrManager.userId,
      organizationId: orgA,
      role: "HR_MANAGER" as const,
    };

    try {
      // HR_MANAGER cannot assign OWNER or HR_MANAGER.
      await expect(service.updateRole(hrmContext, recruiterMembershipId, { role: "OWNER" })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        service.updateRole(hrmContext, recruiterMembershipId, { role: "HR_MANAGER" }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // HR_MANAGER cannot modify or remove an OWNER or peer HR_MANAGER membership.
      await expect(service.updateRole(hrmContext, ownerMembershipId, { role: "RECRUITER" })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(service.remove(hrmContext, ownerMembershipId)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.updateRole(hrmContext, peerHrmMembershipId, { role: "RECRUITER" })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(service.remove(hrmContext, peerHrmMembershipId)).rejects.toBeInstanceOf(ForbiddenException);

      const peerRow = await withTenantContext(db, { organizationId: orgA }, (tx) =>
        tx.membership.findUnique({ where: { id: peerHrmMembershipId }, select: { role: true } }),
      );
      expect(peerRow?.role).toBe("HR_MANAGER");
    } finally {
      await withTenantContext(db, { organizationId: orgA }, (tx) =>
        tx.membership.delete({ where: { id: peerHrmMembershipId } }),
      );
    }
  });
});

describe("4 and 5. cross-tenant isolation and client-supplied organizationId stripping", () => {
  it("returns identical 404 responses for foreign-tenant and nonexistent member IDs without mutating foreign data", async () => {
    const patchForeign = await call("PATCH", `/members/${outsiderMembershipId}`, owner.cookie, { role: "RECRUITER" });
    const patchMissing = await call("PATCH", `/members/${MISSING_UUID}`, owner.cookie, { role: "RECRUITER" });
    expect([patchForeign.status, patchMissing.status]).toEqual([404, 404]);
    expect(patchForeign.body).toEqual(patchMissing.body);

    const delForeign = await call("DELETE", `/members/${outsiderMembershipId}`, owner.cookie);
    const delMissing = await call("DELETE", `/members/${MISSING_UUID}`, owner.cookie);
    expect([delForeign.status, delMissing.status]).toEqual([404, 404]);
    expect(delForeign.body).toEqual(delMissing.body);

    // Outsider's membership in their own organization is untouched.
    const outsiderStillOwner = await withTenantContext(db, { organizationId: outsider.ownOrg }, (tx) =>
      tx.membership.findUnique({ where: { id: outsiderMembershipId } }),
    );
    expect(outsiderStillOwner?.role).toBe("OWNER");
  });

  it("ignores client-supplied organizationId in body or query parameters", async () => {
    const outsiderList = await call<MemberListResponse>(
      "GET",
      `/members?organizationId=${orgA}`,
      outsider.cookie,
    );
    expect(outsiderList.status).toBe(200);
    expect(outsiderList.body.map((m) => m.id)).toEqual([outsiderMembershipId]);

    // Outsider smuggling orgA in body + query while targeting orgA's recruiter still gets 404.
    const hijack = await call(
      "PATCH",
      `/members/${recruiterMembershipId}?organizationId=${orgA}`,
      outsider.cookie,
      { role: "HIRING_MANAGER", organizationId: orgA },
    );
    expect(hijack.status).toBe(404);

    // Owner smuggling outsider.ownOrg in body updates only within orgA and never moves the row.
    const updated = await call<MemberSummary>("PATCH", `/members/${recruiterMembershipId}`, owner.cookie, {
      role: "HR_MANAGER",
      organizationId: outsider.ownOrg,
    });
    expect(updated.status).toBe(200);
    const inOrgA = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.membership.findUnique({ where: { id: recruiterMembershipId } }),
    );
    expect(inOrgA?.organizationId).toBe(orgA);
    expect(inOrgA?.role).toBe("HR_MANAGER");

    // Restore to RECRUITER.
    await call("PATCH", `/members/${recruiterMembershipId}`, owner.cookie, { role: "RECRUITER" });
  });
});

describe("6. single last-owner protection", () => {
  it("refuses to demote or remove the sole OWNER of an organization (409)", async () => {
    for (const targetRole of ["HR_MANAGER", "RECRUITER", "HIRING_MANAGER"] as const) {
      const demote = await call("PATCH", `/members/${ownerMembershipId}`, owner.cookie, { role: targetRole });
      expect(demote.status).toBe(409);
    }

    const removeSoleOwner = await call("DELETE", `/members/${ownerMembershipId}`, owner.cookie);
    expect(removeSoleOwner.status).toBe(409);

    const stillOwner = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.membership.findUnique({ where: { id: ownerMembershipId } }),
    );
    expect(stillOwner?.role).toBe("OWNER");
  });
});

describe("7 and 8. member removal, session invalidation, multi-org preservation, and audit events", () => {
  it("removes a member, invalidates their active session for that org, preserves their other orgs, and writes audit logs", async () => {
    const temp = await register("temp-member");
    const tempOwnOrg = temp.ownOrg;

    // Second session for temp that stays pointed at tempOwnOrg.
    const secondLogin = await call<MeResponse>("POST", "/auth/login", undefined, {
      email: temp.email,
      password: temp.password,
    });
    expect(secondLogin.status).toBe(200);
    const tempOtherOrgCookie = secondLogin.cookie!;

    // Join orgA on temp.cookie (switches temp.cookie's activeOrganizationId to orgA).
    const tempOrgAMembershipId = await joinAs(temp, orgA, "RECRUITER");
    expect((await call("GET", "/members", temp.cookie)).status).toBe(200);

    // Promote temp to HR_MANAGER first to verify member.role_change audit event.
    const promoted = await call<MemberSummary>("PATCH", `/members/${tempOrgAMembershipId}`, owner.cookie, {
      role: "HR_MANAGER",
    });
    expect(promoted.status).toBe(200);
    expect(promoted.body.role).toBe("HR_MANAGER");

    // Remove temp from orgA.
    const removed = await call("DELETE", `/members/${tempOrgAMembershipId}`, owner.cookie);
    expect(removed.status).toBe(204);

    // Database session row for temp.cookie had activeOrganizationId cleared immediately.
    const activeInOrgA = await db.session.count({
      where: { userId: temp.userId, activeOrganizationId: orgA },
    });
    expect(activeInOrgA).toBe(0);

    // Removed member can no longer access orgA's tenant endpoints or switch back into orgA.
    expect((await call("GET", "/members", temp.cookie)).status).toBe(403);
    expect((await call("GET", "/invitations", temp.cookie)).status).toBe(403);
    expect((await call("POST", "/auth/switch-organization", temp.cookie, { organizationId: orgA })).status).toBe(404);

    // User-scoped endpoints still work and temp retains access to tempOwnOrg on both sessions.
    const meAfter = await call<MeResponse>("GET", "/auth/me", temp.cookie);
    expect(meAfter.status).toBe(200);
    expect(meAfter.body.activeOrganization).toBeNull();
    expect(meAfter.body.memberships.map((m) => m.organizationId)).toEqual([tempOwnOrg]);

    expect((await call("GET", "/members", tempOtherOrgCookie)).status).toBe(200);

    const switchedBack = await call<MeResponse>("POST", "/auth/switch-organization", temp.cookie, {
      organizationId: tempOwnOrg,
    });
    expect(switchedBack.status).toBe(200);
    expect((await call("GET", "/members", temp.cookie)).status).toBe(200);

    // Verify audit events for both role change and removal.
    const audits = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.auditLog.findMany({
        where: { resourceId: tempOrgAMembershipId },
        orderBy: { createdAt: "asc" },
      }),
    );
    expect(audits.map((a) => a.action)).toEqual(["member.role_change", "member.remove"]);
    expect(audits[0]).toMatchObject({
      organizationId: orgA,
      actorUserId: owner.userId,
      resourceType: "membership",
      resourceId: tempOrgAMembershipId,
      result: "success",
      metadata: {
        targetUserId: temp.userId,
        previousRole: "RECRUITER",
        newRole: "HR_MANAGER",
      },
    });
    expect(audits[1]).toMatchObject({
      organizationId: orgA,
      actorUserId: owner.userId,
      resourceType: "membership",
      resourceId: tempOrgAMembershipId,
      result: "success",
      metadata: {
        targetUserId: temp.userId,
        previousRole: "HR_MANAGER",
        selfRemoval: false,
      },
    });
    expect(JSON.stringify(audits)).not.toMatch(/pass|token|secret|cookie/i);
  });
});

describe("9 and 10. concurrent owner demotion and removal serialization", () => {
  it("3 concurrent self-demotions of 3 co-owners: 2 succeed (200), 1 fails (409), and exactly 1 OWNER remains in DB", async () => {
    const o1 = await register("race-demote-1");
    const raceOrg = o1.ownOrg;
    const o2 = await register("race-demote-2");
    const o3 = await register("race-demote-3");

    const o1Row = await withTenantContext(db, { organizationId: raceOrg }, (tx) =>
      tx.membership.findFirstOrThrow({ where: { organizationId: raceOrg, userId: o1.userId }, select: { id: true } }),
    );
    const m1 = o1Row.id;
    const m2 = await joinAs(o2, raceOrg, "OWNER");
    const m3 = await joinAs(o3, raceOrg, "OWNER");

    const replies = await Promise.all([
      call("PATCH", `/members/${m1}`, o1.cookie, { role: "HR_MANAGER" }),
      call("PATCH", `/members/${m2}`, o2.cookie, { role: "RECRUITER" }),
      call("PATCH", `/members/${m3}`, o3.cookie, { role: "HIRING_MANAGER" }),
    ]);

    expect(replies.map((r) => r.status).sort()).toEqual([200, 200, 409]);

    const finalMembers = await withTenantContext(db, { organizationId: raceOrg }, (tx) =>
      tx.membership.findMany({ where: { organizationId: raceOrg } }),
    );
    expect(finalMembers).toHaveLength(3);
    expect(finalMembers.filter((m) => m.role === "OWNER")).toHaveLength(1);

    const roleChangeAudits = await withTenantContext(db, { organizationId: raceOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "member.role_change" } }),
    );
    expect(roleChangeAudits).toBe(2);
  });

  it("mixed concurrent owner removals and demotions across 5 co-owners never leave zero OWNERs", async () => {
    const founder = await register("race-mix-1");
    const raceOrg = founder.ownOrg;
    const founderRow = await withTenantContext(db, { organizationId: raceOrg }, (tx) =>
      tx.membership.findFirstOrThrow({
        where: { organizationId: raceOrg, userId: founder.userId },
        select: { id: true },
      }),
    );

    const extras = await Promise.all(
      Array.from({ length: 4 }, (_, idx) => register(`race-mix-${idx + 2}`)),
    );
    const extraMembershipIds: string[] = [];
    for (const actor of extras) {
      extraMembershipIds.push(await joinAs(actor, raceOrg, "OWNER"));
    }

    const coOwners = [
      { actor: founder, membershipId: founderRow.id },
      ...extras.map((actor, i) => ({ actor, membershipId: extraMembershipIds[i]! })),
    ];

    // Fire 10 overlapping owner-eliminating operations (both DELETE and PATCH demote for every owner).
    const operations = coOwners.flatMap(({ actor, membershipId }, index) => [
      call("DELETE", `/members/${membershipId}`, coOwners[(index + 1) % coOwners.length]!.actor.cookie),
      call("PATCH", `/members/${membershipId}`, actor.cookie, { role: "RECRUITER" }),
    ]);
    const results = await Promise.all(operations);

    // Every response is a clean domain outcome (200, 204, 403 if actor was already removed/demoted, 404 if target was already deleted, or 409 last-owner conflict) — never 500!
    expect(results.every((r) => [200, 204, 403, 404, 409].includes(r.status))).toBe(true);
    expect(results.some((r) => r.status === 409)).toBe(true);

    const remainingOwners = await withTenantContext(db, { organizationId: raceOrg }, (tx) =>
      tx.membership.findMany({ where: { organizationId: raceOrg, role: "OWNER" } }),
    );
    expect(remainingOwners.length).toBeGreaterThanOrEqual(1);
    expect(remainingOwners).toHaveLength(1);
  });
});
