/**
 * HTTP integration tests for auth and organizations. They start the compiled API (dist/, built
 * by tsc with decorator metadata) against a disposable PostgreSQL + Redis. Never run against real data.
 *
 *   TEST_DATABASE_URL=postgresql://hrlodex_app:...  TEST_REDIS_URL=redis://...  pnpm --filter @hrlodex/api test:int
 */
import "reflect-metadata";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { apiEnvSchema, type MeResponse } from "@hrlodex/contracts";
import { createPrismaClient, type PrismaClient, withTenantContext } from "@hrlodex/db";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { configureApp } from "../dist/app.setup.js";
import { AuditService } from "../dist/audit/audit.service.js";

const HR_ORIGIN = "http://localhost:3001";
const run = Date.now().toString(36);
const sha = (token: string) => createHash("sha256").update(token).digest("hex");

let app: INestApplication;
let base: string;
let db: PrismaClient;

interface Reply<T = unknown> {
  status: number;
  body: T;
  cookie: string | undefined;
  setCookie: string | null;
}

async function call<T = unknown>(method: string, path: string, options: { body?: unknown; cookie?: string; origin?: string | null } = {}): Promise<Reply<T>> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = `hrlodex_hr_session=${options.cookie}`;
  if (options.origin !== null) headers.origin = options.origin ?? HR_ORIGIN;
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
    cookie: setCookie?.match(/hrlodex_hr_session=([^;]*)/)?.[1] || undefined,
  };
}

function account(label: string) {
  return {
    email: `${label}-${run}@example.test`,
    password: `passphrase for ${label} ${run}`,
    fullName: `Test ${label}`,
    organizationName: `Org ${label} ${run}`,
  };
}

const alice = account("alice");
const bob = account("bob");
let aliceCookie: string;
let bobCookie: string;
let aliceOrg: string;
let bobOrg: string;
let aliceUserId: string;
let bobUserId: string;

beforeAll(async () => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const redisUrl = process.env.TEST_REDIS_URL;
  if (!databaseUrl || !redisUrl) {
    throw new Error("TEST_DATABASE_URL and TEST_REDIS_URL are required (disposable database and Redis)");
  }
  // Rate-limit counters from earlier runs would make results depend on history.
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

  const a = await call<MeResponse>("POST", "/auth/register", { body: alice });
  const b = await call<MeResponse>("POST", "/auth/register", { body: bob });
  expect([a.status, b.status]).toEqual([201, 201]);
  aliceCookie = a.cookie!;
  bobCookie = b.cookie!;
  aliceOrg = a.body.activeOrganization!.organizationId;
  bobOrg = b.body.activeOrganization!.organizationId;
  aliceUserId = a.body.user.id;
  bobUserId = b.body.user.id;
});

afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
});

describe("public surface", () => {
  it("health stays public and does not advertise the framework", async () => {
    const response = await fetch(`${base}/health`);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-powered-by")).toBeNull();
  });

  it("everything else requires a session (deny by default)", async () => {
    expect((await call("GET", "/auth/me")).status).toBe(401);
    expect((await call("GET", "/orgs")).status).toBe(401);
    expect((await call("POST", "/orgs", { body: { name: "x" } })).status).toBe(401);
    expect((await call("GET", "/auth/me", { cookie: "A".repeat(43) })).status).toBe(401);
  });
});

describe("register", () => {
  it("creates the user, an organization and the OWNER membership, with a safe session cookie", async () => {
    const me = await call<MeResponse>("GET", "/auth/me", { cookie: aliceCookie });
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(alice.email);
    expect(me.body.activeOrganization).toMatchObject({ organizationName: alice.organizationName, role: "OWNER" });
    expect(me.body.memberships).toHaveLength(1);
    expect(JSON.stringify(me.body)).not.toMatch(/password/i);
  });

  it("sets HttpOnly and SameSite=Lax on the cookie", async () => {
    const response = await call("POST", "/auth/register", { body: account("cookie") });
    expect(response.setCookie).toMatch(/HttpOnly/);
    expect(response.setCookie).toMatch(/SameSite=Lax/);
  });

  it("rejects a duplicate email (case-insensitive) with 409", async () => {
    const response = await call("POST", "/auth/register", { body: { ...alice, email: alice.email.toUpperCase() } });
    expect(response.status).toBe(409);
  });

  it("rejects a weak password without echoing it", async () => {
    const response = await call("POST", "/auth/register", { body: { ...account("weak"), password: "short1" } });
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).not.toContain("short1");
  });
});

describe("login and logout", () => {
  it("rejects a wrong password and an unknown email with the same answer", async () => {
    const wrong = await call("POST", "/auth/login", { body: { email: bob.email, password: "wrong password here" } });
    const unknown = await call("POST", "/auth/login", { body: { email: `nobody-${run}@example.test`, password: "whatever123" } });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("issues a new session on login and revokes it on logout", async () => {
    const login = await call<MeResponse>("POST", "/auth/login", { body: { email: alice.email, password: alice.password } });
    expect(login.status).toBe(200);
    expect(login.cookie).toBeDefined();
    expect(login.cookie).not.toBe(aliceCookie);
    expect(login.body.activeOrganization?.organizationId).toBe(aliceOrg);

    expect((await call("POST", "/auth/logout", { cookie: login.cookie })).status).toBe(204);
    expect((await call("GET", "/auth/me", { cookie: login.cookie })).status).toBe(401);
    // Other sessions of the same user are unaffected.
    expect((await call("GET", "/auth/me", { cookie: aliceCookie })).status).toBe(200);
  });

  it("locks an email after 5 attempts in the window (429)", async () => {
    const victim = account("locked");
    await call("POST", "/auth/register", { body: victim });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await call("POST", "/auth/login", { body: { email: victim.email, password: "wrong password!" } })).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    const correct = await call("POST", "/auth/login", { body: { email: victim.email, password: victim.password } });
    expect(correct.status).toBe(429);
  });
});

describe("CSRF origin check", () => {
  it("refuses state-changing requests from a foreign origin", async () => {
    const response = await call("POST", "/orgs", { cookie: aliceCookie, body: { name: "evil" }, origin: "https://evil.example" });
    expect(response.status).toBe(403);
  });

  it("refuses requests the browser marks as cross-site even without Origin", async () => {
    const response = await fetch(`${base}/auth/logout`, {
      method: "POST",
      headers: { cookie: `hrlodex_hr_session=${aliceCookie}`, "sec-fetch-site": "cross-site" },
    });
    expect(response.status).toBe(403);
    expect((await call("GET", "/auth/me", { cookie: aliceCookie })).status).toBe(200);
  });
});

describe("organizations and tenant isolation", () => {
  it("lists only the user's own organizations", async () => {
    const list = await call<{ organizationId: string }[]>("GET", "/orgs", { cookie: aliceCookie });
    expect(list.status).toBe(200);
    const ids = list.body.map((m) => m.organizationId);
    expect(ids).toContain(aliceOrg);
    expect(ids).not.toContain(bobOrg);
  });

  it("cannot switch into another user's organization: 404, same as a missing one", async () => {
    const foreign = await call("POST", "/auth/switch-organization", { cookie: aliceCookie, body: { organizationId: bobOrg } });
    const missing = await call("POST", "/auth/switch-organization", {
      cookie: aliceCookie,
      body: { organizationId: "01890000-0000-7000-8000-000000000000" },
    });
    expect([foreign.status, missing.status]).toEqual([404, 404]);
    expect(foreign.body).toEqual(missing.body);
    const me = await call<MeResponse>("GET", "/auth/me", { cookie: aliceCookie });
    expect(me.body.activeOrganization?.organizationId).toBe(aliceOrg);
  });

  it("ignores organization ids smuggled into the request body", async () => {
    const created = await call<MeResponse>("POST", "/orgs", {
      cookie: bobCookie,
      body: { name: `Bob second ${run}`, organizationId: aliceOrg },
    });
    expect(created.status).toBe(201);
    expect(created.body.activeOrganization?.organizationId).not.toBe(aliceOrg);
    expect(created.body.memberships.map((m) => m.organizationId)).not.toContain(aliceOrg);
  });

  it("creates a second organization and switches between own organizations", async () => {
    const created = await call<MeResponse>("POST", "/orgs", { cookie: aliceCookie, body: { name: `Alice second ${run}` } });
    expect(created.status).toBe(201);
    const second = created.body.activeOrganization!;
    expect(second).toMatchObject({ role: "OWNER" });
    expect(second.organizationId).not.toBe(aliceOrg);
    expect(created.body.memberships).toHaveLength(2);

    const back = await call<MeResponse>("POST", "/auth/switch-organization", { cookie: aliceCookie, body: { organizationId: aliceOrg } });
    expect(back.status).toBe(200);
    expect(back.body.activeOrganization?.organizationId).toBe(aliceOrg);
  });

  it("validates the organization id format", async () => {
    const response = await call("POST", "/auth/switch-organization", { cookie: aliceCookie, body: { organizationId: "1 OR 1=1" } });
    expect(response.status).toBe(400);
  });
});

describe("B1.6a auth & organization audit integrity", () => {
  it("records org.create atomically through POST /orgs", async () => {
    const created = await call<MeResponse>("POST", "/orgs", {
      cookie: aliceCookie,
      body: { name: `Alice audited org ${run}` },
    });
    expect(created.status).toBe(201);
    const createdOrgId = created.body.activeOrganization!.organizationId;

    const logs = await withTenantContext(db, { organizationId: createdOrgId }, (tx) =>
      tx.auditLog.findMany({ where: { action: "org.create", resourceId: createdOrgId } }),
    );
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      organizationId: createdOrgId,
      actorUserId: aliceUserId,
      action: "org.create",
      resourceType: "organization",
      resourceId: createdOrgId,
      result: "success",
    });

    // Switch back to aliceOrg for subsequent tests.
    expect((await call("POST", "/auth/switch-organization", { cookie: aliceCookie, body: { organizationId: aliceOrg } })).status).toBe(200);
  });

  it("skips duplicate org.switch audit events on no-op switches while still enforcing membership checks", async () => {
    const beforeCount = await withTenantContext(db, { organizationId: aliceOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "org.switch", resourceId: aliceOrg } }),
    );

    const noop = await call<MeResponse>("POST", "/auth/switch-organization", {
      cookie: aliceCookie,
      body: { organizationId: aliceOrg },
    });
    expect(noop.status).toBe(200);
    expect(noop.body.activeOrganization?.organizationId).toBe(aliceOrg);

    const afterCount = await withTenantContext(db, { organizationId: aliceOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "org.switch", resourceId: aliceOrg } }),
    );
    expect(afterCount).toBe(beforeCount);
  });

  it("rolls back session activeOrganizationId update if org.switch audit insertion fails", async () => {
    const extra = await call<MeResponse>("POST", "/orgs", {
      cookie: aliceCookie,
      body: { name: `Alice switch-atomic ${run}` },
    });
    expect(extra.status).toBe(201);
    const extraOrgId = extra.body.activeOrganization!.organizationId;

    const beforeSwitchAudits = await withTenantContext(db, { organizationId: aliceOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "org.switch", resourceId: aliceOrg } }),
    );

    const auditService = app.get(AuditService);
    const spy = vi.spyOn(auditService, "record").mockRejectedValueOnce(new Error("Simulated switch audit failure"));
    try {
      const failed = await call("POST", "/auth/switch-organization", {
        cookie: aliceCookie,
        body: { organizationId: aliceOrg },
      });
      expect(failed.status).toBe(500);
    } finally {
      spy.mockRestore();
    }

    // Session remained in extraOrgId and no org.switch audit row was committed.
    const sessionRow = await db.session.findUniqueOrThrow({ where: { tokenHash: sha(aliceCookie) } });
    expect(sessionRow.activeOrganizationId).toBe(extraOrgId);
    const meStillExtra = await call<MeResponse>("GET", "/auth/me", { cookie: aliceCookie });
    expect(meStillExtra.body.activeOrganization?.organizationId).toBe(extraOrgId);

    const afterFailedAudits = await withTenantContext(db, { organizationId: aliceOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "org.switch", resourceId: aliceOrg } }),
    );
    expect(afterFailedAudits).toBe(beforeSwitchAudits);

    // Subsequent switch succeeds atomically.
    const recovered = await call<MeResponse>("POST", "/auth/switch-organization", {
      cookie: aliceCookie,
      body: { organizationId: aliceOrg },
    });
    expect(recovered.status).toBe(200);
    expect(recovered.body.activeOrganization?.organizationId).toBe(aliceOrg);
    const afterRecoveredAudits = await withTenantContext(db, { organizationId: aliceOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "org.switch", resourceId: aliceOrg } }),
    );
    expect(afterRecoveredAudits).toBe(beforeSwitchAudits + 1);
  });

  it("rolls back login session creation when auth.login audit insertion fails, and preserves org-less login", async () => {
    const beforeSessions = await db.session.count({ where: { userId: bobUserId } });
    const beforeLoginAudits = await withTenantContext(db, { organizationId: bobOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "auth.login" } }),
    );

    const auditService = app.get(AuditService);
    const spy = vi.spyOn(auditService, "record").mockRejectedValueOnce(new Error("Simulated login audit failure"));
    try {
      const failed = await call("POST", "/auth/login", { body: { email: bob.email, password: bob.password } });
      expect(failed.status).toBe(500);
      expect(failed.setCookie).toBeNull();
    } finally {
      spy.mockRestore();
    }

    // No untracked active session remained in PostgreSQL.
    expect(await db.session.count({ where: { userId: bobUserId } })).toBe(beforeSessions);
    const afterFailedAudits = await withTenantContext(db, { organizationId: bobOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "auth.login" } }),
    );
    expect(afterFailedAudits).toBe(beforeLoginAudits);

    // Retry succeeds atomically with both session and audit row committed.
    const okLogin = await call<MeResponse>("POST", "/auth/login", { body: { email: bob.email, password: bob.password } });
    expect(okLogin.status).toBe(200);
    const newSession = await db.session.findUniqueOrThrow({ where: { tokenHash: sha(okLogin.cookie!) } });
    const loginAudit = await withTenantContext(db, { organizationId: bobOrg }, (tx) =>
      tx.auditLog.findFirst({ where: { action: "auth.login", resourceId: newSession.id } }),
    );
    expect(loginAudit).not.toBeNull();

    // User with no memberships can still log in and log out safely without bypassing RLS.
    const orgless = account("orgless");
    const reg = await call<MeResponse>("POST", "/auth/register", { body: orgless });
    expect(reg.status).toBe(201);
    const orglessOrgId = reg.body.activeOrganization!.organizationId;
    await withTenantContext(db, { organizationId: orglessOrgId }, (tx) =>
      tx.membership.deleteMany({ where: { userId: reg.body.user.id } }),
    );
    const orglessLogin = await call<MeResponse>("POST", "/auth/login", {
      body: { email: orgless.email, password: orgless.password },
    });
    expect(orglessLogin.status).toBe(200);
    expect(orglessLogin.body.activeOrganization).toBeNull();
    expect((await call("POST", "/auth/logout", { cookie: orglessLogin.cookie })).status).toBe(204);
  });

  it("produces at most one auth.logout audit row under concurrent logout requests", async () => {
    const login = await call<MeResponse>("POST", "/auth/login", { body: { email: alice.email, password: alice.password } });
    expect(login.status).toBe(200);
    const sessionRow = await db.session.findUniqueOrThrow({ where: { tokenHash: sha(login.cookie!) } });

    const replies = await Promise.all(
      Array.from({ length: 5 }, () => call("POST", "/auth/logout", { cookie: login.cookie })),
    );
    expect(replies.map((r) => r.status)).toEqual([204, 204, 204, 204, 204]);

    const updated = await db.session.findUniqueOrThrow({ where: { id: sessionRow.id } });
    expect(updated.revokedAt).not.toBeNull();

    const logoutAudits = await withTenantContext(db, { organizationId: aliceOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "auth.logout", resourceId: sessionRow.id } }),
    );
    expect(logoutAudits).toBe(1);
  });

  it("rolls back session revocation if auth.logout audit insertion fails so retry records the audit event", async () => {
    const login = await call<MeResponse>("POST", "/auth/login", { body: { email: alice.email, password: alice.password } });
    expect(login.status).toBe(200);
    const sessionRow = await db.session.findUniqueOrThrow({ where: { tokenHash: sha(login.cookie!) } });

    const auditService = app.get(AuditService);
    const spy = vi.spyOn(auditService, "record").mockRejectedValueOnce(new Error("Simulated logout audit failure"));
    try {
      const failed = await call("POST", "/auth/logout", { cookie: login.cookie });
      expect(failed.status).toBe(500);
    } finally {
      spy.mockRestore();
    }

    // Revocation rolled back: session is still unrevoked, and retry revokes + writes auth.logout atomically.
    expect((await db.session.findUniqueOrThrow({ where: { id: sessionRow.id } })).revokedAt).toBeNull();
    expect((await call("GET", "/auth/me", { cookie: login.cookie })).status).toBe(200);

    const retried = await call("POST", "/auth/logout", { cookie: login.cookie });
    expect(retried.status).toBe(204);
    expect((await db.session.findUniqueOrThrow({ where: { id: sessionRow.id } })).revokedAt).not.toBeNull();

    const logoutAudits = await withTenantContext(db, { organizationId: aliceOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "auth.logout", resourceId: sessionRow.id } }),
    );
    expect(logoutAudits).toBe(1);
  });

  it("does not write misleading auth.logout tenant audit events for expired or invalid-org sessions", async () => {
    const expiredLogin = await call<MeResponse>("POST", "/auth/login", {
      body: { email: alice.email, password: alice.password },
    });
    expect(expiredLogin.status).toBe(200);
    const expiredSession = await db.session.findUniqueOrThrow({ where: { tokenHash: sha(expiredLogin.cookie!) } });
    await db.session.update({
      where: { id: expiredSession.id },
      data: { expiresAt: new Date(Date.now() - 5_000) },
    });

    const expiredLogout = await call("POST", "/auth/logout", { cookie: expiredLogin.cookie });
    expect(expiredLogout.status).toBe(204);
    expect(expiredLogout.setCookie).toMatch(/Max-Age=0/);
    expect((await db.session.findUniqueOrThrow({ where: { id: expiredSession.id } })).revokedAt).not.toBeNull();

    const expiredAudits = await withTenantContext(db, { organizationId: aliceOrg }, (tx) =>
      tx.auditLog.count({ where: { action: "auth.logout", resourceId: expiredSession.id } }),
    );
    expect(expiredAudits).toBe(0);

    // Stale activeOrganizationId where membership was removed: revokes session without writing tenant audit event.
    const staleUser = account("stale-logout");
    const staleReg = await call<MeResponse>("POST", "/auth/register", { body: staleUser });
    expect(staleReg.status).toBe(201);
    const staleOrgId = staleReg.body.activeOrganization!.organizationId;
    const staleSession = await db.session.findUniqueOrThrow({ where: { tokenHash: sha(staleReg.cookie!) } });
    await withTenantContext(db, { organizationId: staleOrgId }, (tx) =>
      tx.membership.deleteMany({ where: { userId: staleReg.body.user.id } }),
    );

    expect((await call("POST", "/auth/logout", { cookie: staleReg.cookie })).status).toBe(204);
    expect((await db.session.findUniqueOrThrow({ where: { id: staleSession.id } })).revokedAt).not.toBeNull();
    const staleAudits = await withTenantContext(db, { organizationId: staleOrgId }, (tx) =>
      tx.auditLog.count({ where: { action: "auth.logout", resourceId: staleSession.id } }),
    );
    expect(staleAudits).toBe(0);
  });
});
