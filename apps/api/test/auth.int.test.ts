/**
 * HTTP integration tests for auth and organizations. They start the compiled API (dist/, built
 * by tsc with decorator metadata) against a disposable PostgreSQL + Redis. Never run against real data.
 *
 *   TEST_DATABASE_URL=postgresql://hrlodex_app:...  TEST_REDIS_URL=redis://...  pnpm --filter @hrlodex/api test:int
 */
import "reflect-metadata";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { apiEnvSchema, type MeResponse } from "@hrlodex/contracts";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { configureApp } from "../dist/app.setup.js";

const HR_ORIGIN = "http://localhost:3001";
const run = Date.now().toString(36);

let app: INestApplication;
let base: string;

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
});

afterAll(async () => {
  await app?.close();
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
