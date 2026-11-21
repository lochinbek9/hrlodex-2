/**
 * B1.5b invitation acceptance over HTTP, against the compiled API and a disposable PostgreSQL + Redis.
 * Covers: new account, existing account (login first), wrong email, reuse, 10 concurrent accepts,
 * expired / revoked tokens, token-only context writes, cross-tenant isolation.
 */
import "reflect-metadata";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  apiEnvSchema,
  type CreateInvitationResponse,
  type InvitationPreview,
  type InvitationSummary,
  type MeResponse,
  type MembershipRoleName,
} from "@hrlodex/contracts";
import { createPrismaClient, type PrismaClient, withInvitationTokenContext, withTenantContext } from "@hrlodex/db";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { configureApp } from "../dist/app.setup.js";

const HR_ORIGIN = "http://localhost:3001";
const run = `a${Date.now().toString(36)}`;

let app: INestApplication;
let base: string;
let db: PrismaClient;
let redis: Redis;

interface Reply<T = unknown> {
  status: number;
  body: T;
  cookie: string | undefined;
}

async function call<T = unknown>(method: string, path: string, cookie?: string, body?: unknown): Promise<Reply<T>> {
  const headers: Record<string, string> = { origin: HR_ORIGIN };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = `hrlodex_hr_session=${cookie}`;
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : undefined) as T,
    cookie: response.headers.get("set-cookie")?.match(/hrlodex_hr_session=([^;]*)/)?.[1] || undefined,
  };
}

const sha = (token: string) => createHash("sha256").update(token).digest("hex");

interface Actor {
  email: string;
  password: string;
  cookie: string;
  userId: string;
  orgId: string;
}

async function register(label: string): Promise<Actor> {
  const email = `${label}-${run}@example.test`;
  const password = `passphrase ${label} ${run}`;
  const reply = await call<MeResponse>("POST", "/auth/register", undefined, { email, password, fullName: label, organizationName: `${label} org ${run}` });
  expect(reply.status).toBe(201);
  return { email, password, cookie: reply.cookie!, userId: reply.body.user.id, orgId: reply.body.activeOrganization!.organizationId };
}

/** Creates an invitation as `owner` and returns its id and the one-time token from the link fragment. */
async function invite(owner: Actor, email: string, role: MembershipRoleName = "RECRUITER") {
  const reply = await call<CreateInvitationResponse>("POST", "/invitations", owner.cookie, { email, role });
  expect(reply.status).toBe(201);
  const token = new URLSearchParams(new URL(reply.body.inviteUrl).hash.slice(1)).get("token")!;
  return { id: reply.body.invitation.id, token };
}

async function invitationRow(orgId: string, id: string) {
  return withTenantContext(db, { organizationId: orgId }, (tx) => tx.invitation.findUniqueOrThrow({ where: { id } }));
}

let owner: Actor;
let outsider: Actor;
let invalidBody: unknown;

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
  outsider = await register("outsider");
  invalidBody = (await call("POST", "/invitations/accept", undefined, { token: "A".repeat(43) })).body;
});

async function clearLimits(): Promise<void> {
  const keys = await redis.keys("rl:*");
  if (keys.length > 0) await redis.del(...keys);
}

beforeEach(clearLimits);

afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
  redis?.disconnect();
});

describe("1. new account through an invitation", () => {
  it("previews as 'new', then creates the account with the invited email and joins with the invited role", async () => {
    const email = `new-${run}@example.test`;
    const { id, token } = await invite(owner, email, "HR_MANAGER");

    const preview = await call<InvitationPreview>("POST", "/invitations/preview", undefined, { token });
    expect(preview.status).toBe(200);
    expect(preview.body).toEqual({ organizationName: `owner org ${run}`, email, role: "HR_MANAGER", account: "new" });

    const missing = await call("POST", "/invitations/accept", undefined, { token });
    expect(missing.status).toBe(400);
    expect((await invitationRow(owner.orgId, id)).acceptedAt).toBeNull();

    const accepted = await call<MeResponse>("POST", "/invitations/accept", undefined, { token, fullName: "New Person", password: `new passphrase ${run}` });
    expect(accepted.status).toBe(200);
    expect(accepted.cookie).toBeDefined();
    expect(accepted.body.user.email).toBe(email);
    expect(accepted.body.activeOrganization).toMatchObject({ organizationId: owner.orgId, role: "HR_MANAGER" });

    const me = await call<MeResponse>("GET", "/auth/me", accepted.cookie);
    expect(me.body.memberships.map((m) => m.organizationId)).toEqual([owner.orgId]);
    const login = await call("POST", "/auth/login", undefined, { email, password: `new passphrase ${run}` });
    expect(login.status).toBe(200);
    expect((await invitationRow(owner.orgId, id)).acceptedAt).not.toBeNull();
  });

  it("ignores an email in the request: the account always gets the invited email", async () => {
    const email = `fixed-${run}@example.test`;
    const { token } = await invite(owner, email);
    const accepted = await call<MeResponse>("POST", "/invitations/accept", undefined, {
      token,
      fullName: "Someone",
      password: `fixed passphrase ${run}`,
      email: `attacker-${run}@example.test`,
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.user.email).toBe(email);
  });
});

describe("2. existing account must log in first", () => {
  it("answers 401 login_required without a session, then joins after login and switches to the new organization", async () => {
    const existing = await register("existing");
    const { id, token } = await invite(owner, existing.email);

    expect((await call<InvitationPreview>("POST", "/invitations/preview", undefined, { token })).body.account).toBe("existing");
    const anonymous = await call<{ code: string }>("POST", "/invitations/accept", undefined, { token, fullName: "x", password: "takeover passphrase" });
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.code).toBe("login_required");
    expect((await invitationRow(owner.orgId, id)).acceptedAt).toBeNull();
    // The invitation never changed the existing account's password.
    expect((await call("POST", "/auth/login", undefined, { email: existing.email, password: "takeover passphrase" })).status).toBe(401);

    const login = await call<MeResponse>("POST", "/auth/login", undefined, { email: existing.email, password: existing.password });
    expect((await call<InvitationPreview>("POST", "/invitations/preview", login.cookie, { token })).body.account).toBe("signed_in");
    const accepted = await call<MeResponse>("POST", "/invitations/accept", login.cookie, { token });
    expect(accepted.status).toBe(200);
    expect(accepted.cookie).toBeUndefined();
    expect(accepted.body.activeOrganization).toMatchObject({ organizationId: owner.orgId, role: "RECRUITER" });
    expect(accepted.body.memberships.map((m) => m.organizationId).sort()).toEqual([existing.orgId, owner.orgId].sort());
  });
});

describe("3. signed in with a different email", () => {
  it("previews as signed_in_other and refuses acceptance with 403, leaving the invitation usable", async () => {
    const { id, token } = await invite(owner, `someone-else-${run}@example.test`);
    expect((await call<InvitationPreview>("POST", "/invitations/preview", outsider.cookie, { token })).body.account).toBe("signed_in_other");
    expect((await call("POST", "/invitations/accept", outsider.cookie, { token })).status).toBe(403);
    expect((await invitationRow(owner.orgId, id)).acceptedAt).toBeNull();
    const me = await call<MeResponse>("GET", "/auth/me", outsider.cookie);
    expect(me.body.memberships.map((m) => m.organizationId)).not.toContain(owner.orgId);
  });
});

describe("4 and 6. reused, expired, revoked and unknown tokens", () => {
  it("a used token answers exactly like an unknown one", async () => {
    const { token } = await invite(owner, `reuse-${run}@example.test`);
    expect((await call("POST", "/invitations/accept", undefined, { token, fullName: "R", password: `reuse passphrase ${run}` })).status).toBe(200);
    const again = await call("POST", "/invitations/accept", undefined, { token, fullName: "R2", password: `reuse passphrase 2 ${run}` });
    expect(again.status).toBe(400);
    expect(again.body).toEqual(invalidBody);
    const preview = await call("POST", "/invitations/preview", undefined, { token });
    expect(preview.status).toBe(400);
    expect(preview.body).toEqual(invalidBody);
  });

  it("expired and revoked tokens answer exactly like an unknown one, for preview and accept", async () => {
    const expired = await invite(owner, `expired-${run}@example.test`);
    const revoked = await invite(owner, `revoked-${run}@example.test`);
    await withTenantContext(db, { organizationId: owner.orgId }, async (tx) => {
      await tx.invitation.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await tx.invitation.update({ where: { id: revoked.id }, data: { revokedAt: new Date() } });
    });
    for (const { token } of [expired, revoked]) {
      for (const path of ["/invitations/preview", "/invitations/accept"]) {
        const reply = await call(path === "/invitations/accept" ? "POST" : "POST", path, undefined, { token, fullName: "X", password: `some passphrase ${run}` });
        expect({ path, status: reply.status, body: reply.body }).toEqual({ path, status: 400, body: invalidBody });
      }
    }
    expect((await invitationRow(owner.orgId, expired.id)).acceptedAt).toBeNull();
    expect((await invitationRow(owner.orgId, revoked.id)).acceptedAt).toBeNull();
  });

  it("a revoked invitation no longer blocks a new invitation for the same email", async () => {
    const email = `reinvite-${run}@example.test`;
    const first = await invite(owner, email);
    await withTenantContext(db, { organizationId: owner.orgId }, (tx) => tx.invitation.update({ where: { id: first.id }, data: { revokedAt: new Date() } }));
    const list = await call<InvitationSummary[]>("GET", "/invitations", owner.cookie);
    expect(list.body.some((i) => i.id === first.id)).toBe(false);
    expect((await call("POST", "/invitations", owner.cookie, { email, role: "RECRUITER" })).status).toBe(201);
  });
});

describe("5. concurrency", () => {
  it("10 concurrent accepts of one token: exactly one succeeds, one account and one membership exist", async () => {
    const email = `race-${run}@example.test`;
    const { id, token } = await invite(owner, email);
    const replies = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        call("POST", "/invitations/accept", undefined, { token, fullName: `Racer ${i}`, password: `race passphrase ${i} ${run}` }),
      ),
    );
    // Losers wait on the winner's row lock, then the conditional UPDATE matches nothing: 400, before any account is created.
    const statuses = replies.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 400, 400, 400, 400, 400, 400, 400, 400, 400]);
    expect(replies.filter((r) => r.status === 400).every((r) => JSON.stringify(r.body) === JSON.stringify(invalidBody))).toBe(true);
    const users = await db.user.findMany({ where: { email }, select: { id: true } });
    expect(users).toHaveLength(1);
    const memberships = await withTenantContext(db, { organizationId: owner.orgId }, (tx) => tx.membership.count({ where: { userId: users[0]!.id } }));
    expect(memberships).toBe(1);
    const audits = await withTenantContext(db, { organizationId: owner.orgId }, (tx) =>
      tx.auditLog.count({ where: { action: "invitation.accept", resourceId: id } }),
    );
    expect(audits).toBe(1);
  });
});

describe("7. the token context alone grants no write", () => {
  it("with only the token context nothing can be changed or created, and no other invitation is visible", async () => {
    const { id, token } = await invite(owner, `tokenonly-${run}@example.test`);
    await invite(owner, `sibling-${run}@example.test`);
    const result = await withInvitationTokenContext(db, sha(token), async (tx) => ({
      visible: (await tx.invitation.findMany({ select: { id: true } })).map((r) => r.id),
      accepted: (await tx.invitation.updateMany({ data: { acceptedAt: new Date() } })).count,
      deleted: (await tx.invitation.deleteMany({})).count,
    }));
    expect(result).toEqual({ visible: [id], accepted: 0, deleted: 0 });
    await expect(
      withInvitationTokenContext(db, sha(token), (tx) => tx.membership.create({ data: { organizationId: owner.orgId, userId: outsider.userId, role: "OWNER" } })),
    ).rejects.toThrow(/row-level security/);
    await expect(
      withInvitationTokenContext(db, sha(token), (tx) => tx.auditLog.create({ data: { organizationId: owner.orgId, action: "forged", resourceType: "x", result: "ok" } })),
    ).rejects.toThrow(/row-level security/);
    expect((await invitationRow(owner.orgId, id)).acceptedAt).toBeNull();
  });

  it("refuses a context value that is not a SHA-256 digest", async () => {
    await expect(withInvitationTokenContext(db, "' OR true --", (tx) => tx.invitation.count())).rejects.toThrow(/SHA-256/);
  });
});

describe("9. cross-tenant isolation", () => {
  it("accepting an invitation of organization A creates a membership in A only, audited in A only", async () => {
    const email = `cross-${run}@example.test`;
    const { id, token } = await invite(owner, email);
    const accepted = await call<MeResponse>("POST", "/invitations/accept", undefined, { token, fullName: "Cross", password: `cross passphrase ${run}` });
    expect(accepted.status).toBe(200);
    expect(accepted.body.memberships.map((m) => m.organizationId)).toEqual([owner.orgId]);

    const inB = await withTenantContext(db, { organizationId: outsider.orgId }, async (tx) => ({
      memberships: await tx.membership.count({ where: { userId: accepted.body.user.id } }),
      audits: await tx.auditLog.count({ where: { action: "invitation.accept" } }),
      invitation: await tx.invitation.findUnique({ where: { id } }),
    }));
    expect(inB).toEqual({ memberships: 0, audits: 0, invitation: null });
  });

  it("another organization never sees A's invitations, and a B member cannot switch into A", async () => {
    const list = await call<InvitationSummary[]>("GET", "/invitations", outsider.cookie);
    const aIds = new Set(
      (await withTenantContext(db, { organizationId: owner.orgId }, (tx) => tx.invitation.findMany({ select: { id: true } }))).map((r) => r.id),
    );
    expect(list.body.filter((i) => aIds.has(i.id))).toEqual([]);
    expect((await call("POST", "/auth/switch-organization", outsider.cookie, { organizationId: owner.orgId })).status).toBe(404);
  });

  it("the preview shows only the invited organization and email, nothing about others", async () => {
    const { token } = await invite(owner, `preview-${run}@example.test`);
    const preview = await call<Record<string, unknown>>("POST", "/invitations/preview", undefined, { token });
    expect(Object.keys(preview.body).sort()).toEqual(["account", "email", "organizationName", "role"]);
    expect(JSON.stringify(preview.body)).not.toContain(owner.orgId);
  });

  it("public endpoints still refuse a foreign Origin", async () => {
    const response = await fetch(`${base}/invitations/accept`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ token: "A".repeat(43) }),
    });
    expect(response.status).toBe(403);
  });
});
