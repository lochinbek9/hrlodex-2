/**
 * RBAC (B1.4), invitation creation (B1.5a) and audit log (B1.6a) over HTTP, against the compiled
 * API and a disposable PostgreSQL + Redis. Members with other roles are added directly through the
 * runtime role inside a tenant context, because invitation acceptance (B1.5b) does not exist yet.
 */
import "reflect-metadata";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { ModulesContainer, NestFactory } from "@nestjs/core";
import { apiEnvSchema, type CreateInvitationResponse, type InvitationSummary, type MeResponse, type MembershipRoleName } from "@hrlodex/contracts";
import { createPrismaClient, type PrismaClient, withTenantContext } from "@hrlodex/db";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { configureApp } from "../dist/app.setup.js";

const HR_ORIGIN = "http://localhost:3001";
const run = `r${Date.now().toString(36)}`;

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
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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
  return { email, cookie: reply.cookie!, userId: reply.body.user.id, ownOrg: reply.body.activeOrganization!.organizationId };
}

/** Adds `actor` to `organizationId` with `role` and switches the actor's session there. */
async function joinAs(actor: Actor, organizationId: string, role: MembershipRoleName): Promise<void> {
  await withTenantContext(db, { organizationId }, (tx) => tx.membership.create({ data: { organizationId, userId: actor.userId, role } }));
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

  owner = await register("owner");
  orgA = owner.ownOrg;
  hrManager = await register("hrm");
  recruiter = await register("rec");
  hiringManager = await register("hm");
  outsider = await register("outsider");
  await joinAs(hrManager, orgA, "HR_MANAGER");
  await joinAs(recruiter, orgA, "RECRUITER");
  await joinAs(hiringManager, orgA, "HIRING_MANAGER");
});

afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
});

describe("access policy coverage (B1.4b)", () => {
  it("every route has exactly one access policy: @Public, @UserScoped or @RequirePermission", () => {
    const routes: { route: string; policies: string[] }[] = [];
    for (const module of app.get(ModulesContainer).values()) {
      for (const wrapper of module.controllers.values()) {
        const controller = wrapper.metatype as { prototype: Record<string, unknown>; name: string } | undefined;
        if (!controller?.prototype) continue;
        for (const name of Object.getOwnPropertyNames(controller.prototype)) {
          const handler = controller.prototype[name];
          if (name === "constructor" || typeof handler !== "function" || Reflect.getMetadata("path", handler) === undefined) continue;
          const policies = ["hrlodex:isPublic", "hrlodex:userScoped", "hrlodex:candidateInterview", "hrlodex:permission"].filter(
            (key) => Reflect.getMetadata(key, handler) !== undefined || Reflect.getMetadata(key, controller) !== undefined,
          );
          routes.push({ route: `${controller.name}.${name}`, policies });
        }
      }
    }
    expect(routes.length).toBeGreaterThanOrEqual(10);
    expect(routes.filter((r) => r.policies.length !== 1)).toEqual([]);
  });

  it("no endpoint admits assigned-scope roles until job assignments exist (B2 migration)", () => {
    const assignedScope: string[] = [];
    for (const module of app.get(ModulesContainer).values()) {
      for (const wrapper of module.controllers.values()) {
        const controller = wrapper.metatype as { prototype: Record<string, unknown>; name: string } | undefined;
        if (!controller?.prototype) continue;
        for (const name of Object.getOwnPropertyNames(controller.prototype)) {
          const handler = controller.prototype[name];
          if (typeof handler !== "function") continue;
          const required = (Reflect.getMetadata("hrlodex:permission", handler) ?? Reflect.getMetadata("hrlodex:permission", controller)) as
            | { assignedScope?: boolean }
            | undefined;
          if (required?.assignedScope) assignedScope.push(`${controller.name}.${name}`);
        }
      }
    }
    // Without a job_assignments table there is nothing to filter by; a HIRING_MANAGER must get 403 everywhere.
    expect(assignedScope).toEqual([]);
  });

  it("a HIRING_MANAGER is refused on every current permission endpoint", async () => {
    expect((await call("GET", "/invitations", hiringManager.cookie)).status).toBe(403);
    expect((await call("POST", "/invitations", hiringManager.cookie, { email: `hm-${run}@example.test`, role: "HIRING_MANAGER" })).status).toBe(403);
  });
});

describe("invitations: permissions per role (B1.4 + B1.5a)", () => {
  it("OWNER and HR_MANAGER may invite; RECRUITER and HIRING_MANAGER get 403", async () => {
    const results = {
      owner: (await call("POST", "/invitations", owner.cookie, { email: `inv1-${run}@example.test`, role: "RECRUITER" })).status,
      hrManager: (await call("POST", "/invitations", hrManager.cookie, { email: `inv2-${run}@example.test`, role: "HIRING_MANAGER" })).status,
      recruiter: (await call("POST", "/invitations", recruiter.cookie, { email: `inv3-${run}@example.test`, role: "HIRING_MANAGER" })).status,
      hiringManager: (await call("POST", "/invitations", hiringManager.cookie, { email: `inv4-${run}@example.test`, role: "HIRING_MANAGER" })).status,
      anonymous: (await call("POST", "/invitations", undefined, { email: `inv5-${run}@example.test`, role: "HIRING_MANAGER" })).status,
    };
    expect(results).toEqual({ owner: 201, hrManager: 201, recruiter: 403, hiringManager: 403, anonymous: 401 });
  });

  it("listing follows the same permission", async () => {
    const statuses = await Promise.all([owner, hrManager, recruiter, hiringManager].map(async (a) => (await call("GET", "/invitations", a.cookie)).status));
    expect(statuses).toEqual([200, 200, 403, 403]);
  });

  it("an HR_MANAGER cannot invite an OWNER or another HR_MANAGER", async () => {
    expect((await call("POST", "/invitations", hrManager.cookie, { email: `up1-${run}@example.test`, role: "OWNER" })).status).toBe(403);
    expect((await call("POST", "/invitations", hrManager.cookie, { email: `up2-${run}@example.test`, role: "HR_MANAGER" })).status).toBe(403);
  });

  it("a session without an active organization gets 403", async () => {
    const lonely = await register("lonely");
    await withTenantContext(db, { organizationId: lonely.ownOrg }, (tx) => tx.membership.deleteMany({ where: { userId: lonely.userId } }));
    const reply = await call<{ message: string }>("POST", "/invitations", lonely.cookie, { email: `x-${run}@example.test`, role: "RECRUITER" });
    expect(reply.status).toBe(403);
    expect(reply.body.message).toBe("No active organization");
    // User-scoped endpoints still work.
    expect((await call("GET", "/auth/me", lonely.cookie)).status).toBe(200);
  });
});

describe("invitations: one-time token (B1.5a)", () => {
  it("returns the token once in the URL fragment and stores only its SHA-256", async () => {
    const email = `token-${run}@example.test`;
    const reply = await call<CreateInvitationResponse>("POST", "/invitations", owner.cookie, { email, role: "RECRUITER" });
    expect(reply.status).toBe(201);
    const url = new URL(reply.body.inviteUrl);
    expect(url.origin).toBe(HR_ORIGIN);
    expect(url.search).toBe("");
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const stored = await withTenantContext(db, { organizationId: orgA }, (tx) => tx.invitation.findUniqueOrThrow({ where: { id: reply.body.invitation.id } }));
    expect(stored.tokenHash).toBe(createHash("sha256").update(token!).digest("hex"));
    expect(stored.invitedById).toBe(owner.userId);
    const days = (stored.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    const list = await call<InvitationSummary[]>("GET", "/invitations", owner.cookie);
    expect(list.body.find((i) => i.id === reply.body.invitation.id)).toMatchObject({ email, role: "RECRUITER" });
    expect(JSON.stringify(list.body)).not.toContain(token!);
    expect(JSON.stringify(list.body)).not.toMatch(/tokenHash/);
  });

  it("refuses a second pending invitation and an existing member (409)", async () => {
    const email = `dup-${run}@example.test`;
    expect((await call("POST", "/invitations", owner.cookie, { email, role: "RECRUITER" })).status).toBe(201);
    expect((await call("POST", "/invitations", owner.cookie, { email: email.toUpperCase(), role: "RECRUITER" })).status).toBe(409);
    expect((await call("POST", "/invitations", owner.cookie, { email: recruiter.email, role: "RECRUITER" })).status).toBe(409);
  });

  it("validates email and role", async () => {
    expect((await call("POST", "/invitations", owner.cookie, { email: "nope", role: "RECRUITER" })).status).toBe(400);
    expect((await call("POST", "/invitations", owner.cookie, { email: `r-${run}@example.test`, role: "ADMIN" })).status).toBe(400);
  });
});

describe("invitations: cross-tenant", () => {
  it("another organization's member sees none of A's invitations", async () => {
    const list = await call<InvitationSummary[]>("GET", "/invitations", outsider.cookie);
    expect(list.status).toBe(200);
    const aInvites = await withTenantContext(db, { organizationId: orgA }, (tx) => tx.invitation.findMany({ select: { id: true } }));
    const aIds = new Set(aInvites.map((i) => i.id));
    expect(aIds.size).toBeGreaterThan(0);
    expect(list.body.filter((i) => aIds.has(i.id))).toEqual([]);
  });

  it("an organizationId smuggled into the body is ignored: the invitation lands in the caller's organization", async () => {
    const reply = await call<CreateInvitationResponse>("POST", "/invitations", outsider.cookie, {
      email: `smuggle-${run}@example.test`,
      role: "RECRUITER",
      organizationId: orgA,
    });
    expect(reply.status).toBe(201);
    const inA = await withTenantContext(db, { organizationId: orgA }, (tx) => tx.invitation.findUnique({ where: { id: reply.body.invitation.id } }));
    const inOwn = await withTenantContext(db, { organizationId: outsider.ownOrg }, (tx) =>
      tx.invitation.findUnique({ where: { id: reply.body.invitation.id } }),
    );
    expect(inA).toBeNull();
    expect(inOwn?.organizationId).toBe(outsider.ownOrg);
  });

  it("a former member loses access immediately", async () => {
    const former = await register("former");
    await joinAs(former, orgA, "HR_MANAGER");
    expect((await call("GET", "/invitations", former.cookie)).status).toBe(200);
    await withTenantContext(db, { organizationId: orgA }, (tx) => tx.membership.deleteMany({ where: { organizationId: orgA, userId: former.userId } }));
    expect((await call("GET", "/invitations", former.cookie)).status).toBe(403);
  });
});

describe("audit log (B1.6a)", () => {
  async function auditOf(organizationId: string) {
    return withTenantContext(db, { organizationId }, (tx) =>
      tx.auditLog.findMany({ orderBy: { createdAt: "asc" }, select: { action: true, actorUserId: true, resourceId: true, result: true, metadata: true } }),
    );
  }

  it("records register, member switches and invitations in the organization", async () => {
    const rows = await auditOf(orgA);
    const actions = rows.map((r) => r.action);
    expect(actions).toContain("auth.register");
    expect(actions.filter((a) => a === "org.switch").length).toBeGreaterThanOrEqual(3);
    expect(actions.filter((a) => a === "invitation.create").length).toBeGreaterThanOrEqual(3);
    expect(rows.every((r) => r.result === "success")).toBe(true);
    expect(rows.find((r) => r.action === "auth.register")?.actorUserId).toBe(owner.userId);
  });

  it("records login and logout with the session as resource", async () => {
    const login = await call<MeResponse>("POST", "/auth/login", undefined, { email: owner.email, password: `passphrase owner ${run}` });
    expect(login.status).toBe(200);
    expect((await call("POST", "/auth/logout", login.cookie)).status).toBe(204);
    const actions = (await auditOf(orgA)).map((r) => r.action);
    expect(actions).toContain("auth.login");
    expect(actions).toContain("auth.logout");
  });

  it("never stores tokens or invitee emails", async () => {
    const serialized = JSON.stringify(await auditOf(orgA));
    expect(serialized).not.toMatch(/token/i);
    expect(serialized).not.toContain(`inv1-${run}@example.test`);
    expect(serialized).not.toContain(`token-${run}@example.test`);
  });

  it("an organization's audit log contains only its own events", async () => {
    const outsiderRows = await auditOf(outsider.ownOrg);
    expect(outsiderRows.length).toBeGreaterThan(0);
    expect(outsiderRows.every((r) => r.actorUserId === outsider.userId)).toBe(true);
    const aRows = await auditOf(orgA);
    expect(aRows.some((r) => r.actorUserId === outsider.userId)).toBe(false);
  });
});
