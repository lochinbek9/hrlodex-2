/**
 * B1.5d invitation revocation over HTTP, against the compiled API and a disposable PostgreSQL + Redis.
 * Covers: authorized revocation + re-invite, RBAC + role hierarchy (`canAssignRole`), cross-tenant 404
 * and smuggled `organizationId` resistance, nonexistent / malformed IDs, accepted / already-revoked /
 * expired invitation conflicts (409), audit event creation + absence of sensitive data, transaction
 * rollback atomicity when audit writing fails, concurrent accept/revoke and revoke/revoke races, and RLS.
 */
import "reflect-metadata";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  apiEnvSchema,
  type CreateInvitationResponse,
  type InvitationSummary,
  type MeResponse,
  type MembershipRoleName,
} from "@hrlodex/contracts";
import { createPrismaClient, type PrismaClient, withTenantContext } from "@hrlodex/db";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { configureApp } from "../dist/app.setup.js";
import { AuditService } from "../dist/audit/audit.service.js";

const HR_ORIGIN = "http://localhost:3001";
const MISSING_UUID = "01890000-0000-7000-8000-000000000000";
const run = `ir${Date.now().toString(36)}`;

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
  origin: string = HR_ORIGIN,
): Promise<Reply<T>> {
  const headers: Record<string, string> = { origin };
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

async function joinAs(actor: Actor, organizationId: string, role: MembershipRoleName): Promise<void> {
  await withTenantContext(db, { organizationId }, (tx) =>
    tx.membership.create({ data: { organizationId, userId: actor.userId, role } }),
  );
  const switched = await call("POST", "/auth/switch-organization", actor.cookie, { organizationId });
  expect(switched.status).toBe(200);
}

async function invite(actor: Actor, email: string, role: MembershipRoleName = "RECRUITER") {
  const reply = await call<CreateInvitationResponse>("POST", "/invitations", actor.cookie, { email, role });
  expect(reply.status).toBe(201);
  const token = new URLSearchParams(new URL(reply.body.inviteUrl).hash.slice(1)).get("token")!;
  return { id: reply.body.invitation.id, email: reply.body.invitation.email, role: reply.body.invitation.role, token };
}

async function invitationRow(organizationId: string, id: string) {
  return withTenantContext(db, { organizationId }, (tx) => tx.invitation.findUniqueOrThrow({ where: { id } }));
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
let invalidTokenBody: unknown;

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
  await joinAs(hrManager, orgA, "HR_MANAGER");
  await joinAs(recruiter, orgA, "RECRUITER");
  await joinAs(hiringManager, orgA, "HIRING_MANAGER");

  invalidTokenBody = (await call("POST", "/invitations/accept", undefined, { token: "A".repeat(43) })).body;
});

beforeEach(clearLimits);

afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
  redis?.disconnect();
});

describe("1. authorized revocation of a pending invitation", () => {
  it("OWNER revokes a pending invitation (204): hides it from list, invalidates preview/accept, and allows re-inviting", async () => {
    const email = `revoke-ok-${run}@example.test`;
    const created = await invite(owner, email, "HR_MANAGER");

    const beforeList = await call<InvitationSummary[]>("GET", "/invitations", owner.cookie);
    expect(beforeList.body.some((i) => i.id === created.id)).toBe(true);

    const res = await call("DELETE", `/invitations/${created.id}`, owner.cookie);
    expect(res.status).toBe(204);
    expect(res.body).toBeUndefined();

    const stored = await invitationRow(orgA, created.id);
    expect(stored.revokedAt).not.toBeNull();
    expect(stored.acceptedAt).toBeNull();

    const afterList = await call<InvitationSummary[]>("GET", "/invitations", owner.cookie);
    expect(afterList.body.some((i) => i.id === created.id)).toBe(false);

    // Revoked token answers the exact same 400 oracle-free body as an unknown token.
    const preview = await call("POST", "/invitations/preview", undefined, { token: created.token });
    const accept = await call("POST", "/invitations/accept", undefined, {
      token: created.token,
      fullName: "Late",
      password: `late passphrase ${run}`,
    });
    expect(preview).toMatchObject({ status: 400, body: invalidTokenBody });
    expect(accept).toMatchObject({ status: 400, body: invalidTokenBody });

    // A new invitation for the same email is now permitted again.
    const reinvite = await call<CreateInvitationResponse>("POST", "/invitations", owner.cookie, {
      email,
      role: "RECRUITER",
    });
    expect(reinvite.status).toBe(201);
  });

  it("HR_MANAGER can revoke pending RECRUITER and HIRING_MANAGER invitations", async () => {
    const recInvite = await invite(owner, `hrm-rev-rec-${run}@example.test`, "RECRUITER");
    const hmInvite = await invite(hrManager, `hrm-rev-hm-${run}@example.test`, "HIRING_MANAGER");

    expect((await call("DELETE", `/invitations/${recInvite.id}`, hrManager.cookie)).status).toBe(204);
    expect((await call("DELETE", `/invitations/${hmInvite.id}`, hrManager.cookie)).status).toBe(204);

    expect((await invitationRow(orgA, recInvite.id)).revokedAt).not.toBeNull();
    expect((await invitationRow(orgA, hmInvite.id)).revokedAt).not.toBeNull();
  });
});

describe("2. unauthorized roles, role hierarchy, active-org requirement, and CSRF", () => {
  it("refuses RECRUITER (403), HIRING_MANAGER (403), anonymous (401), no-active-org (403), and foreign Origin (403)", async () => {
    const target = await invite(owner, `unauth-${run}@example.test`, "HIRING_MANAGER");

    const lonely = await register("lonely");
    await withTenantContext(db, { organizationId: lonely.ownOrg }, (tx) =>
      tx.membership.deleteMany({ where: { userId: lonely.userId } }),
    );

    const [recRes, hmRes, anonRes, noOrgRes, csrfRes] = await Promise.all([
      call("DELETE", `/invitations/${target.id}`, recruiter.cookie),
      call("DELETE", `/invitations/${target.id}`, hiringManager.cookie),
      call("DELETE", `/invitations/${target.id}`),
      call("DELETE", `/invitations/${target.id}`, lonely.cookie),
      call("DELETE", `/invitations/${target.id}`, owner.cookie, undefined, "https://evil.example"),
    ]);

    expect([recRes.status, hmRes.status, anonRes.status, noOrgRes.status, csrfRes.status]).toEqual([
      403, 403, 401, 403, 403,
    ]);
    expect((await invitationRow(orgA, target.id)).revokedAt).toBeNull();
  });

  it("prevents HR_MANAGER from revoking OWNER or HR_MANAGER invitations (403)", async () => {
    const ownerInvite = await invite(owner, `hier-owner-${run}@example.test`, "OWNER");
    const hrmInvite = await invite(owner, `hier-hrm-${run}@example.test`, "HR_MANAGER");

    expect((await call("DELETE", `/invitations/${ownerInvite.id}`, hrManager.cookie)).status).toBe(403);
    expect((await call("DELETE", `/invitations/${hrmInvite.id}`, hrManager.cookie)).status).toBe(403);

    expect((await invitationRow(orgA, ownerInvite.id)).revokedAt).toBeNull();
    expect((await invitationRow(orgA, hrmInvite.id)).revokedAt).toBeNull();

    // OWNER can still revoke both.
    expect((await call("DELETE", `/invitations/${ownerInvite.id}`, owner.cookie)).status).toBe(204);
    expect((await call("DELETE", `/invitations/${hrmInvite.id}`, owner.cookie)).status).toBe(204);
  });
});

describe("3 and 4. cross-tenant isolation, nonexistent IDs, and malformed params", () => {
  it("returns identical 404 for cross-tenant and nonexistent invitation IDs, even if HR_MANAGER or smuggled organizationId is used", async () => {
    const foreignOwnerInvite = await invite(outsider, `foreign-owner-${run}@example.test`, "OWNER");
    const foreignRecInvite = await invite(outsider, `foreign-rec-${run}@example.test`, "RECRUITER");

    // OWNER and HR_MANAGER in orgA both get 404 (never 403) on outsider's invitations, leaking neither existence nor role.
    const ownerCross = await call("DELETE", `/invitations/${foreignRecInvite.id}`, owner.cookie);
    const hrmCrossOwnerRole = await call("DELETE", `/invitations/${foreignOwnerInvite.id}`, hrManager.cookie);
    const smuggledQueryAndBody = await call(
      "DELETE",
      `/invitations/${foreignRecInvite.id}?organizationId=${outsider.ownOrg}`,
      owner.cookie,
      { organizationId: outsider.ownOrg },
    );
    const missing = await call("DELETE", `/invitations/${MISSING_UUID}`, owner.cookie);

    expect([ownerCross.status, hrmCrossOwnerRole.status, smuggledQueryAndBody.status, missing.status]).toEqual([
      404, 404, 404, 404,
    ]);
    expect(ownerCross.body).toEqual(missing.body);
    expect(hrmCrossOwnerRole.body).toEqual(missing.body);
    expect(smuggledQueryAndBody.body).toEqual(missing.body);

    // Foreign tenant's invitations remain untouched and pending.
    expect((await invitationRow(outsider.ownOrg, foreignOwnerInvite.id)).revokedAt).toBeNull();
    expect((await invitationRow(outsider.ownOrg, foreignRecInvite.id)).revokedAt).toBeNull();

    // Malformed UUID returns 400 validation error.
    expect((await call("DELETE", "/invitations/not-a-uuid", owner.cookie)).status).toBe(400);
  });

  it("enforces database-level RLS so orgA context can never update orgB invitations", async () => {
    const foreignInvite = await invite(outsider, `rls-guard-${run}@example.test`, "RECRUITER");
    const updatedInWrongTenant = await withTenantContext(db, { organizationId: orgA, userId: owner.userId }, (tx) =>
      tx.invitation.updateMany({
        where: { id: foreignInvite.id },
        data: { revokedAt: new Date() },
      }),
    );
    expect(updatedInWrongTenant.count).toBe(0);
    expect((await invitationRow(outsider.ownOrg, foreignInvite.id)).revokedAt).toBeNull();
  });
});

describe("5, 6, and 7. accepted, already-revoked, and expired invitation states", () => {
  it("rejects revoking an already accepted invitation with 409 without disturbing membership or writing an audit event", async () => {
    const email = `already-accepted-${run}@example.test`;
    const created = await invite(owner, email, "RECRUITER");

    const accepted = await call<MeResponse>("POST", "/invitations/accept", undefined, {
      token: created.token,
      fullName: "Accepted Member",
      password: `accepted passphrase ${run}`,
    });
    expect(accepted.status).toBe(200);

    const revokeAccepted = await call("DELETE", `/invitations/${created.id}`, owner.cookie);
    expect(revokeAccepted.status).toBe(409);

    const row = await invitationRow(orgA, created.id);
    expect(row.acceptedAt).not.toBeNull();
    expect(row.revokedAt).toBeNull();

    // Accepted member still holds active access in orgA.
    expect((await call("GET", "/members", accepted.cookie)).status).toBe(200);

    const revokeAudits = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.auditLog.count({ where: { action: "invitation.revoke", resourceId: created.id } }),
    );
    expect(revokeAudits).toBe(0);
  });

  it("rejects revoking an already revoked invitation with 409, preserving original revokedAt and single audit row", async () => {
    const created = await invite(owner, `already-revoked-${run}@example.test`, "RECRUITER");

    expect((await call("DELETE", `/invitations/${created.id}`, owner.cookie)).status).toBe(204);
    const firstRevokedAt = (await invitationRow(orgA, created.id)).revokedAt;
    expect(firstRevokedAt).not.toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 15));
    const secondAttempt = await call("DELETE", `/invitations/${created.id}`, owner.cookie);
    expect(secondAttempt.status).toBe(409);

    const afterSecond = await invitationRow(orgA, created.id);
    expect(afterSecond.revokedAt?.toISOString()).toBe(firstRevokedAt!.toISOString());

    const revokeAudits = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.auditLog.count({ where: { action: "invitation.revoke", resourceId: created.id } }),
    );
    expect(revokeAudits).toBe(1);
  });

  it("rejects revoking an expired invitation with 409 without setting revokedAt or writing an audit event", async () => {
    const created = await invite(owner, `expired-${run}@example.test`, "RECRUITER");
    await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.invitation.update({
        where: { id: created.id },
        data: { expiresAt: new Date(Date.now() - 5_000) },
      }),
    );

    const res = await call("DELETE", `/invitations/${created.id}`, owner.cookie);
    expect(res.status).toBe(409);

    const row = await invitationRow(orgA, created.id);
    expect(row.revokedAt).toBeNull();

    const revokeAudits = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.auditLog.count({ where: { action: "invitation.revoke", resourceId: created.id } }),
    );
    expect(revokeAudits).toBe(0);
  });
});

describe("8 and 9. audit event metadata safety and transaction atomicity", () => {
  it("records invitation.revoke in the active organization without tokens, hashes, or invitee emails", async () => {
    const email = `audit-check-${run}@example.test`;
    const created = await invite(hrManager, email, "HIRING_MANAGER");

    expect((await call("DELETE", `/invitations/${created.id}`, hrManager.cookie)).status).toBe(204);

    const logs = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.auditLog.findMany({
        where: { resourceId: created.id },
        orderBy: { createdAt: "asc" },
      }),
    );
    expect(logs.map((l) => l.action)).toEqual(["invitation.create", "invitation.revoke"]);
    expect(logs[1]).toMatchObject({
      organizationId: orgA,
      actorUserId: hrManager.userId,
      action: "invitation.revoke",
      resourceType: "invitation",
      resourceId: created.id,
      result: "success",
      metadata: { role: "HIRING_MANAGER" },
    });

    const serialized = JSON.stringify(logs);
    expect(serialized).not.toContain(email);
    expect(serialized).not.toContain(created.token);
    expect(serialized).not.toMatch(/pass|token|secret|hash|cookie/i);

    // Other tenants never see orgA's invitation.revoke audit logs.
    const inOutsiderOrg = await withTenantContext(db, { organizationId: outsider.ownOrg }, (tx) =>
      tx.auditLog.count({ where: { resourceId: created.id } }),
    );
    expect(inOutsiderOrg).toBe(0);
  });

  it("rolls back revokedAt if audit writing fails, keeping the invitation pending and usable", async () => {
    const email = `atomic-fail-${run}@example.test`;
    const created = await invite(owner, email, "RECRUITER");

    const auditService = app.get(AuditService);
    const spy = vi.spyOn(auditService, "record").mockRejectedValueOnce(new Error("Simulated audit write failure"));
    try {
      const failed = await call("DELETE", `/invitations/${created.id}`, owner.cookie);
      expect(failed.status).toBe(500);
    } finally {
      spy.mockRestore();
    }

    // Transaction rolled back: revokedAt is still null, and the invitation is still listed and usable.
    const row = await invitationRow(orgA, created.id);
    expect(row.revokedAt).toBeNull();
    expect(row.acceptedAt).toBeNull();

    const list = await call<InvitationSummary[]>("GET", "/invitations", owner.cookie);
    expect(list.body.some((i) => i.id === created.id)).toBe(true);

    // Subsequent revocation now succeeds cleanly once audit writing works.
    expect((await call("DELETE", `/invitations/${created.id}`, owner.cookie)).status).toBe(204);
    expect((await invitationRow(orgA, created.id)).revokedAt).not.toBeNull();
  });
});

describe("10. concurrent accept/revoke and revoke/revoke serialization", () => {
  it("concurrent accept and revoke across 8 invitations never produce inconsistent state or duplicate memberships", async () => {
    const trials = await Promise.all(
      Array.from({ length: 8 }, (_, idx) => invite(owner, `race-ar-${idx}-${run}@example.test`, "RECRUITER")),
    );

    const outcomes = await Promise.all(
      trials.map(async (item, idx) => {
        const [acceptRes, revokeRes] = await Promise.all([
          call<MeResponse>("POST", "/invitations/accept", undefined, {
            token: item.token,
            fullName: `Candidate ${idx}`,
            password: `race candidate passphrase ${idx} ${run}`,
          }),
          call("DELETE", `/invitations/${item.id}`, owner.cookie),
        ]);
        return { item, acceptRes, revokeRes };
      }),
    );

    for (const { item, acceptRes, revokeRes } of outcomes) {
      const row = await invitationRow(orgA, item.id);
      const user = await db.user.findUnique({ where: { email: item.email }, select: { id: true } });
      const [acceptAudits, revokeAudits] = await withTenantContext(db, { organizationId: orgA }, (tx) =>
        Promise.all([
          tx.auditLog.count({ where: { action: "invitation.accept", resourceId: item.id } }),
          tx.auditLog.count({ where: { action: "invitation.revoke", resourceId: item.id } }),
        ]),
      );

      // Strict XOR outcome: either accept won (200 + 409) or revoke won (400 + 204), never both and never 500.
      if (acceptRes.status === 200) {
        expect(revokeRes.status).toBe(409);
        expect(row.acceptedAt).not.toBeNull();
        expect(row.revokedAt).toBeNull();
        expect(user).not.toBeNull();
        const memberships = await withTenantContext(db, { organizationId: orgA }, (tx) =>
          tx.membership.count({ where: { organizationId: orgA, userId: user!.id } }),
        );
        expect(memberships).toBe(1);
        expect([acceptAudits, revokeAudits]).toEqual([1, 0]);
      } else {
        expect(acceptRes.status).toBe(400);
        expect(acceptRes.body).toEqual(invalidTokenBody);
        expect(revokeRes.status).toBe(204);
        expect(row.revokedAt).not.toBeNull();
        expect(row.acceptedAt).toBeNull();
        expect(user).toBeNull();
        expect([acceptAudits, revokeAudits]).toEqual([0, 1]);
      }
    }
  });

  it("5 concurrent accepts + 5 concurrent revokes on a single invitation resolve to exactly 1 winner and consistent DB state", async () => {
    const email = `race-ten-${run}@example.test`;
    const target = await invite(owner, email, "RECRUITER");

    const [acceptReplies, revokeReplies] = await Promise.all([
      Promise.all(
        Array.from({ length: 5 }, (_, idx) =>
          call<MeResponse>("POST", "/invitations/accept", undefined, {
            token: target.token,
            fullName: `Multi ${idx}`,
            password: `multi passphrase ${idx} ${run}`,
          }),
        ),
      ),
      Promise.all(Array.from({ length: 5 }, () => call("DELETE", `/invitations/${target.id}`, owner.cookie))),
    ]);

    const acceptWins = acceptReplies.filter((r) => r.status === 200).length;
    const acceptLosses = acceptReplies.filter((r) => r.status === 400).length;
    const revokeWins = revokeReplies.filter((r) => r.status === 204).length;
    const revokeLosses = revokeReplies.filter((r) => r.status === 409).length;

    expect(acceptWins + acceptLosses).toBe(5);
    expect(revokeWins + revokeLosses).toBe(5);
    expect(acceptWins + revokeWins).toBe(1);

    const row = await invitationRow(orgA, target.id);
    const users = await db.user.findMany({ where: { email }, select: { id: true } });
    const [acceptAudits, revokeAudits] = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      Promise.all([
        tx.auditLog.count({ where: { action: "invitation.accept", resourceId: target.id } }),
        tx.auditLog.count({ where: { action: "invitation.revoke", resourceId: target.id } }),
      ]),
    );

    if (acceptWins === 1) {
      expect(row.acceptedAt).not.toBeNull();
      expect(row.revokedAt).toBeNull();
      expect(users).toHaveLength(1);
      const memberships = await withTenantContext(db, { organizationId: orgA }, (tx) =>
        tx.membership.count({ where: { organizationId: orgA, userId: users[0]!.id } }),
      );
      expect(memberships).toBe(1);
      expect([acceptAudits, revokeAudits]).toEqual([1, 0]);
    } else {
      expect(row.revokedAt).not.toBeNull();
      expect(row.acceptedAt).toBeNull();
      expect(users).toHaveLength(0);
      expect([acceptAudits, revokeAudits]).toEqual([0, 1]);
    }
  });
});
