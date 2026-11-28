/**
 * B1.6b audit log read API (`GET /api/v1/audit-logs`) over HTTP, against the compiled API and a
 * disposable PostgreSQL + Redis. Covers: OWNER access + response minimization, RBAC denial across
 * HR_MANAGER / RECRUITER / HIRING_MANAGER / no-org / anonymous, cross-tenant isolation, smuggled
 * `organizationId` stripping, full multi-page cursor pagination (`createdAt DESC, id DESC`),
 * identical-timestamp tie-breaking by `id DESC`, action / resourceType / result / from / to filters,
 * invalid cursor and query validation, empty responses (`nextCursor: null`), RLS enforcement, and
 * read-only non-mutation guarantees.
 */
import "reflect-metadata";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  apiEnvSchema,
  auditLogListResponseSchema,
  encodeAuditCursor,
  type AuditLogItem,
  type AuditLogListResponse,
  type CreateInvitationResponse,
  type MeResponse,
  type MembershipRoleName,
} from "@hrlodex/contracts";
import { createPrismaClient, type PrismaClient, uuidv7, withTenantContext } from "@hrlodex/db";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../dist/app.module.js";
import { configureApp } from "../dist/app.setup.js";

const HR_ORIGIN = "http://localhost:3001";
const run = `al${Date.now().toString(36)}`;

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

/** Walks every page from GET /audit-logs with the given query params until nextCursor is null. */
async function collectAllPages(cookie: string, params: Record<string, string> = {}): Promise<AuditLogItem[]> {
  const collected: AuditLogItem[] = [];
  let cursor: string | null = null;
  let guard = 0;
  do {
    guard += 1;
    if (guard > 50) {
      throw new Error("Pagination loop guard exceeded");
    }
    const search = new URLSearchParams(params);
    if (cursor !== null) {
      search.set("cursor", cursor);
    }
    const qs = search.toString();
    const res = await call<AuditLogListResponse>("GET", `/audit-logs${qs ? `?${qs}` : ""}`, cookie);
    expect(res.status).toBe(200);
    expect(auditLogListResponseSchema.safeParse(res.body).success).toBe(true);
    collected.push(...res.body.items);
    cursor = res.body.nextCursor;
  } while (cursor !== null);
  return collected;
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
  const recruiterMembershipId = await joinAs(recruiter, orgA, "RECRUITER");
  await joinAs(hiringManager, orgA, "HIRING_MANAGER");

  // Generate diverse real audit events in orgA (invitations + role changes) and in outsider.ownOrg.
  const inv = await call<CreateInvitationResponse>("POST", "/invitations", owner.cookie, {
    email: `invitee-${run}@example.test`,
    role: "RECRUITER",
  });
  expect(inv.status).toBe(201);
  expect((await call("DELETE", `/invitations/${inv.body.invitation.id}`, owner.cookie)).status).toBe(204);

  expect((await call("PATCH", `/members/${recruiterMembershipId}`, owner.cookie, { role: "HIRING_MANAGER" })).status).toBe(
    200,
  );
  expect((await call("PATCH", `/members/${recruiterMembershipId}`, owner.cookie, { role: "RECRUITER" })).status).toBe(200);

  // Outsider generates events in outsider.ownOrg so cross-tenant isolation has real foreign data.
  expect(
    (
      await call("POST", "/invitations", outsider.cookie, {
        email: `foreign-inv-${run}@example.test`,
        role: "HIRING_MANAGER",
      })
    ).status,
  ).toBe(201);
});

beforeEach(clearLimits);

afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
  redis?.disconnect();
});

describe("1 and 2. RBAC authorization and response minimization", () => {
  it("allows OWNER to read audit logs with minimized fields and denies HR_MANAGER, RECRUITER, HIRING_MANAGER, no-org, and anonymous", async () => {
    const lonely = await register("lonely");
    await withTenantContext(db, { organizationId: lonely.ownOrg }, (tx) =>
      tx.membership.deleteMany({ where: { userId: lonely.userId } }),
    );

    const [ownerRes, hrmRes, recRes, hmRes, noOrgRes, anonRes] = await Promise.all([
      call<AuditLogListResponse>("GET", "/audit-logs", owner.cookie),
      call("GET", "/audit-logs", hrManager.cookie),
      call("GET", "/audit-logs", recruiter.cookie),
      call("GET", "/audit-logs", hiringManager.cookie),
      call("GET", "/audit-logs", lonely.cookie),
      call("GET", "/audit-logs"),
    ]);

    expect([ownerRes.status, hrmRes.status, recRes.status, hmRes.status, noOrgRes.status, anonRes.status]).toEqual([
      200, 403, 403, 403, 403, 401,
    ]);

    expect(ownerRes.body.items.length).toBeGreaterThanOrEqual(8);
    for (const item of ownerRes.body.items) {
      expect(Object.keys(item).sort()).toEqual([
        "action",
        "createdAt",
        "id",
        "metadata",
        "resourceId",
        "resourceType",
        "result",
      ]);
    }
    const serialized = JSON.stringify(ownerRes.body);
    expect(serialized).not.toContain(`"organizationId"`);
    expect(serialized).not.toContain(`"actorUserId"`);
    expect(serialized).not.toContain(`"actorCandidateAccountId"`);
    expect(serialized).not.toContain(`invitee-${run}@example.test`);
    expect(serialized).not.toMatch(/pass|token|secret|hash|cookie/i);
  });
});

describe("3, 4, and 10. tenant isolation, smuggled organizationId, and RLS enforcement", () => {
  it("returns only the caller's active organization events and ignores client-supplied organizationId or foreign cursor positions", async () => {
    const orgADbIds = new Set(
      (await withTenantContext(db, { organizationId: orgA }, (tx) => tx.auditLog.findMany({ select: { id: true } }))).map(
        (r) => r.id,
      ),
    );
    const outsiderDbRows = await withTenantContext(db, { organizationId: outsider.ownOrg }, (tx) =>
      tx.auditLog.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    );
    const outsiderDbIds = new Set(outsiderDbRows.map((r) => r.id));
    expect(orgADbIds.size).toBeGreaterThan(0);
    expect(outsiderDbIds.size).toBeGreaterThan(0);

    // Without tenant context, runtime DB role sees zero audit_logs rows (FORCE RLS).
    expect(await db.auditLog.findMany()).toEqual([]);

    // Outsider smuggling orgA in query parameters still receives only outsider.ownOrg events.
    const smuggled = await call<AuditLogListResponse>(
      "GET",
      `/audit-logs?organizationId=${orgA}&orgId=${orgA}`,
      outsider.cookie,
    );
    expect(smuggled.status).toBe(200);
    expect(smuggled.body.items.length).toBe(outsiderDbIds.size);
    expect(smuggled.body.items.every((item) => outsiderDbIds.has(item.id))).toBe(true);
    expect(smuggled.body.items.some((item) => orgADbIds.has(item.id))).toBe(false);

    // Passing a valid cursor built from an outsider row's (createdAt, id) to orgA still returns only orgA rows.
    const foreignRow = outsiderDbRows[0]!;
    const foreignPosCursor = encodeAuditCursor({
      createdAt: foreignRow.createdAt.toISOString(),
      id: foreignRow.id,
    });
    const withForeignCursor = await call<AuditLogListResponse>(
      "GET",
      `/audit-logs?cursor=${foreignPosCursor}`,
      owner.cookie,
    );
    expect(withForeignCursor.status).toBe(200);
    expect(withForeignCursor.body.items.every((item) => orgADbIds.has(item.id))).toBe(true);
    expect(withForeignCursor.body.items.some((item) => outsiderDbIds.has(item.id))).toBe(false);
  });
});

describe("5 and 6. deterministic cursor pagination and identical-timestamp tie-breaking", () => {
  it("paginates through all events with limit=3 without duplicates or omissions, matching createdAt DESC, id DESC", async () => {
    const expected = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.auditLog.findMany({
        where: { organizationId: orgA },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true },
      }),
    );
    expect(expected.length).toBeGreaterThan(6);

    const paged = await collectAllPages(owner.cookie, { limit: "3" });
    expect(paged.map((item) => item.id)).toEqual(expected.map((row) => row.id));
  });

  it("paginates multiple events sharing an identical millisecond createdAt deterministically using id DESC", async () => {
    const tieOwner = await register("tie-owner");
    const tieOrg = tieOwner.ownOrg;
    const sharedTimestamp = new Date("2026-11-27T12:00:00.500Z");

    // Deliberately create unsorted UUIDs that all share the exact same createdAt millisecond.
    const tiedIds = [
      "01890000-0000-7000-8000-000000000003",
      "01890000-0000-7000-8000-000000000001",
      "01890000-0000-7000-8000-000000000006",
      "01890000-0000-7000-8000-000000000002",
      "01890000-0000-7000-8000-000000000005",
      "01890000-0000-7000-8000-000000000004",
    ];

    await withTenantContext(db, { organizationId: tieOrg, userId: tieOwner.userId }, async (tx) => {
      for (const id of tiedIds) {
        await tx.auditLog.create({
          data: {
            id,
            organizationId: tieOrg,
            actorUserId: tieOwner.userId,
            action: "invitation.create",
            resourceType: "invitation",
            resourceId: uuidv7(),
            result: "success",
            metadata: { role: "RECRUITER" },
            createdAt: sharedTimestamp,
          },
        });
      }
    });

    const paged = await collectAllPages(tieOwner.cookie, {
      limit: "2",
      from: sharedTimestamp.toISOString(),
      to: sharedTimestamp.toISOString(),
    });

    expect(paged).toHaveLength(6);
    expect(paged.map((item) => item.id)).toEqual([...tiedIds].sort().reverse());
  });
});

describe("7 and 9. filters (action, resourceType, result, from, to) and empty responses", () => {
  it("filters accurately by action, resourceType, result, and ISO-8601 date bounds, and returns nextCursor: null when empty", async () => {
    const filterOwner = await register("filter-owner");
    const filterOrg = filterOwner.ownOrg;

    const t1 = new Date("2026-11-20T10:00:00.000Z");
    const t2 = new Date("2026-11-21T10:00:00.000Z");
    const t3 = new Date("2026-11-22T10:00:00.000Z");
    const id1 = uuidv7();
    const id2 = uuidv7();
    const id3 = uuidv7();

    await withTenantContext(db, { organizationId: filterOrg, userId: filterOwner.userId }, async (tx) => {
      await tx.auditLog.create({
        data: {
          id: id1,
          organizationId: filterOrg,
          actorUserId: filterOwner.userId,
          action: "invitation.create",
          resourceType: "invitation",
          resourceId: uuidv7(),
          result: "success",
          metadata: { role: "RECRUITER" },
          createdAt: t1,
        },
      });
      await tx.auditLog.create({
        data: {
          id: id2,
          organizationId: filterOrg,
          actorUserId: filterOwner.userId,
          action: "member.role_change",
          resourceType: "membership",
          resourceId: uuidv7(),
          result: "denied",
          metadata: { previousRole: "RECRUITER", newRole: "OWNER" },
          createdAt: t2,
        },
      });
      await tx.auditLog.create({
        data: {
          id: id3,
          organizationId: filterOrg,
          actorUserId: filterOwner.userId,
          action: "invitation.revoke",
          resourceType: "invitation",
          resourceId: uuidv7(),
          result: "failure",
          metadata: { role: "RECRUITER" },
          createdAt: t3,
        },
      });
    });

    // Exact action filter
    const byAction = await call<AuditLogListResponse>("GET", "/audit-logs?action=invitation.revoke", filterOwner.cookie);
    expect(byAction.status).toBe(200);
    expect(byAction.body.items.map((i) => i.id)).toEqual([id3]);
    expect(byAction.body.nextCursor).toBeNull();

    // Exact resourceType filter
    const byType = await call<AuditLogListResponse>("GET", "/audit-logs?resourceType=invitation", filterOwner.cookie);
    expect(byType.status).toBe(200);
    expect(byType.body.items.map((i) => i.id)).toEqual([id3, id1]);

    // Exact result filter
    const byResult = await call<AuditLogListResponse>("GET", "/audit-logs?result=denied", filterOwner.cookie);
    expect(byResult.status).toBe(200);
    expect(byResult.body.items.map((i) => i.id)).toEqual([id2]);

    // Date range filter (from + to with timezone offset) combined with pagination
    const byRange = await collectAllPages(filterOwner.cookie, {
      limit: "1",
      from: "2026-11-20T00:00:00.000Z",
      to: "2026-11-21T23:59:59+00:00",
    });
    expect(byRange.map((i) => i.id)).toEqual([id2, id1]);

    // Empty result returns { items: [], nextCursor: null }
    const empty = await call<AuditLogListResponse>(
      "GET",
      "/audit-logs?from=2099-01-01T00:00:00.000Z",
      filterOwner.cookie,
    );
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ items: [], nextCursor: null });
  });
});

describe("8 and 11. validation error handling and non-mutating read guarantee", () => {
  it("rejects invalid cursors and malformed query parameters with 400 Validation failed", async () => {
    const forgedOrgCursor = Buffer.from(
      JSON.stringify({
        createdAt: "2026-11-27T12:00:00.000Z",
        id: "01890000-0000-7000-8000-000000000001",
        organizationId: outsider.ownOrg,
      }),
      "utf8",
    ).toString("base64url");

    for (const qs of [
      "limit=0",
      "limit=101",
      "limit=-1",
      "limit=abc",
      "limit=",
      "cursor=not-a-valid-cursor",
      `cursor=${forgedOrgCursor}`,
      "action=nonexistent.action",
      "resourceType=nonexistent_resource",
      "result=ok",
      "from=not-iso",
      "to=not-iso",
      "from=2026-11-28T00:00:00.000Z&to=2026-11-27T00:00:00.000Z",
    ]) {
      const res = await call<{ statusCode: number; message: string; issues: { path: string }[] }>(
        "GET",
        `/audit-logs?${qs}`,
        owner.cookie,
      );
      expect({ qs, status: res.status, message: res.body.message }).toEqual({
        qs,
        status: 400,
        message: "Validation failed",
      });
      expect(res.body.issues.length).toBeGreaterThan(0);
    }
  });

  it("never mutates or creates audit_logs rows when reading", async () => {
    const beforeSnapshot = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.auditLog.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    );

    const res = await collectAllPages(owner.cookie, { limit: "4" });
    expect(res).toHaveLength(beforeSnapshot.length);

    const afterSnapshot = await withTenantContext(db, { organizationId: orgA }, (tx) =>
      tx.auditLog.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    );
    expect(afterSnapshot).toEqual(beforeSnapshot);
  });
});
