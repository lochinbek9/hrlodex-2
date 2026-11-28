/**
 * RLS integration tests. Run against a disposable database with all migrations applied,
 * connected as the runtime role (hrlodex_app). Never point this at a database with real data.
 *
 *   TEST_DATABASE_URL=postgresql://hrlodex_app:...@host:port/hrlodex pnpm --filter @hrlodex/db test:int
 */
import { createHash } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, createPrismaClient } from "../src/index.js";
import { uuidv7, withInterviewTokenContext, withTenantContext } from "../src/tenant.js";

const GLOBAL_TABLES = ["users", "candidate_accounts", "sessions", "organizations", "_prisma_migrations"];

const url = process.env.TEST_DATABASE_URL;
let prisma: PrismaClient;

interface Tenant {
  orgId: string;
  userId: string;
  jobId: string;
  candidateId: string;
  applicationId: string;
}

async function createTenant(label: string): Promise<Tenant> {
  const orgId = uuidv7();
  const userId = uuidv7();
  const jobId = uuidv7();
  const stageId = uuidv7();
  const candidateId = uuidv7();
  const applicationId = uuidv7();
  await withTenantContext(prisma, { organizationId: orgId, userId }, async (tx) => {
    await tx.user.create({ data: { id: userId, email: `${label}-${userId}@example.test`, fullName: label } });
    await tx.organization.create({ data: { id: orgId, name: `RLS test ${label}` } });
    await tx.membership.create({ data: { organizationId: orgId, userId, role: "OWNER" } });
    await tx.job.create({ data: { id: jobId, organizationId: orgId, title: label, description: "rls test", createdById: userId } });
    await tx.pipelineStage.create({ data: { id: stageId, organizationId: orgId, jobId, name: "Yangi", position: 1 } });
    await tx.candidate.create({ data: { id: candidateId, organizationId: orgId, fullName: label, email: `cand-${label}-${userId}@example.test` } });
    await tx.application.create({ data: { id: applicationId, organizationId: orgId, candidateId, jobId, stageId } });
    await tx.auditLog.create({ data: { organizationId: orgId, actorUserId: userId, action: "test", resourceType: "job", result: "ok" } });
  });
  return { orgId, userId, jobId, candidateId, applicationId };
}

let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  if (!url) {
    throw new Error("TEST_DATABASE_URL is required for integration tests (disposable database, app role)");
  }
  prisma = createPrismaClient(url);
  const [{ role }] = await prisma.$queryRaw<{ role: string }[]>`SELECT current_user AS role`;
  expect(role).toBe("hrlodex_app");
  a = await createTenant("a");
  b = await createTenant("b");
});

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("RLS catalog", () => {
  it("every non-global table has ENABLE + FORCE row level security and a policy", async () => {
    const rows = await prisma.$queryRaw<{ table: string; enabled: boolean; forced: boolean; policies: number }[]>`
      SELECT c.relname AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies
      FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`;
    const tenantTables = rows.filter((row) => !GLOBAL_TABLES.includes(row.table));
    expect(tenantTables.length).toBeGreaterThanOrEqual(25);
    const unprotected = tenantTables.filter((row) => !row.enabled || !row.forced || row.policies === 0);
    expect(unprotected.map((row) => row.table)).toEqual([]);
  });

  it("the runtime role is not superuser, has no BYPASSRLS and owns no table", async () => {
    const [self] = await prisma.$queryRaw<{ superuser: boolean; bypass: boolean; owned: number }[]>`
      SELECT rolsuper AS superuser, rolbypassrls AS bypass,
             (SELECT count(*)::int FROM pg_tables WHERE tableowner = current_user) AS owned
      FROM pg_roles WHERE rolname = current_user`;
    expect(self).toEqual({ superuser: false, bypass: false, owned: 0 });
  });
});

async function tenantTables(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ table: string }[]>`
    SELECT relname AS table FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relrowsecurity ORDER BY 1`;
  return rows.map((row) => row.table);
}

describe("RLS policies, every tenant table", () => {
  it("each policy restricts by app_current_org_id() for both reading and writing", async () => {
    const policies = await prisma.$queryRaw<{ table: string; name: string; cmd: string; qual: string | null; check: string | null }[]>`
      SELECT tablename AS table, policyname AS name, cmd, qual, with_check AS check FROM pg_policies WHERE schemaname = 'public'`;
    const orgPredicate = "(organization_id = app_current_org_id())";
    for (const table of await tenantTables()) {
      const own = policies.filter((p) => p.table === table);
      if (table === "audit_logs") {
        expect(own.map((p) => [p.cmd, p.qual ?? p.check]).sort()).toEqual([
          ["INSERT", orgPredicate],
          ["SELECT", orgPredicate],
        ]);
        continue;
      }
      const tenant = own.find((p) => p.name === "tenant_isolation");
      expect({ table, cmd: tenant?.cmd, qual: tenant?.qual, check: tenant?.check }).toEqual({
        table,
        cmd: "ALL",
        qual: orgPredicate,
        check: orgPredicate,
      });
      const extra = own.filter((p) => p.name !== "tenant_isolation").map((p) => `${p.name}:${p.cmd}:${p.qual}`);
      expect({ table, extra }).toEqual({
        table,
        extra:
          table === "memberships"
            ? ["membership_self_read:SELECT:(user_id = app_current_user_id())"]
            : table === "invitations"
              ? ["invitation_by_token:SELECT:((app_current_org_id() IS NULL) AND (token_hash = app_current_invitation_token_hash()))"]
              : table === "interview_invitations"
                ? [
                    "interview_invitation_by_token:SELECT:((app_current_org_id() IS NULL) AND (token_hash = app_current_interview_token_hash()))",
                  ]
                : [],
      });
    }
  });

  it("in organization A's context no table accepts, changes or deletes organization B's rows", async () => {
    for (const table of await tenantTables()) {
      // Table names come from the catalog, ids are generated UUIDs.
      await expect(
        withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
          tx.$executeRawUnsafe(`INSERT INTO "${table}" (organization_id) VALUES ('${b.orgId}')`),
        ),
        `${table}: foreign insert`,
      ).rejects.toThrow(/row-level security/);

      const changed = await withTenantContext(prisma, { organizationId: a.orgId }, async (tx) => {
        const write = async (sql: string): Promise<number | "denied"> => {
          await tx.$executeRawUnsafe("SAVEPOINT probe");
          try {
            return await tx.$executeRawUnsafe(sql);
          } catch (error) {
            if (!/permission denied/.test(String(error))) throw error;
            return "denied";
          } finally {
            await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT probe");
          }
        };
        return {
          table,
          updated: await write(`UPDATE "${table}" SET organization_id = organization_id WHERE organization_id = '${b.orgId}'`),
          deleted: await write(`DELETE FROM "${table}" WHERE organization_id = '${b.orgId}'`),
        };
      });
      const expected = table === "audit_logs" ? "denied" : 0;
      expect(changed).toEqual({ table, updated: expected, deleted: expected });
    }
  });

  it("concurrent transactions of two organizations on one pool never see each other's rows", async () => {
    const pool = new PrismaClient({ adapter: new PrismaPg({ connectionString: url!, max: 2 }) });
    try {
      const rounds = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? a : b));
      const seen = await Promise.all(
        rounds.map((tenant) =>
          withTenantContext(pool, { organizationId: tenant.orgId }, async (tx) => ({
            expected: tenant.orgId,
            got: [...new Set((await tx.job.findMany({ select: { organizationId: true } })).map((j) => j.organizationId))],
          })),
        ),
      );
      for (const round of seen) {
        expect(round.got).toEqual([round.expected]);
      }
    } finally {
      await pool.$disconnect();
    }
  });

  it("has no tenant-to-tenant foreign key without organization_id", async () => {
    // Referential checks bypass RLS, so such a key could point at another organization's row.
    // Fixed in migration b1_invitations_fk_hardening (B1.7b); any new plain key fails here.
    const rows = await prisma.$queryRaw<{ fk: string }[]>`
      SELECT src.relname || '.' || (SELECT string_agg(att.attname, ',') FROM unnest(k.conkey) n
             JOIN pg_attribute att ON att.attrelid = k.conrelid AND att.attnum = n) || ' -> ' || tgt.relname AS fk
      FROM pg_constraint k
      JOIN pg_class src ON src.oid = k.conrelid AND src.relrowsecurity
      JOIN pg_class tgt ON tgt.oid = k.confrelid AND tgt.relrowsecurity
      WHERE k.contype = 'f' AND NOT EXISTS (
        SELECT 1 FROM unnest(k.conkey) n JOIN pg_attribute att ON att.attrelid = k.conrelid AND att.attnum = n
        WHERE att.attname = 'organization_id')
      ORDER BY 1`;
    expect(rows.map((row) => row.fk)).toEqual([]);
  });

  it("a consent cannot reference another organization's application (composite FK)", async () => {
    await expect(
      withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
        tx.consent.create({
          data: {
            organizationId: a.orgId,
            candidateId: a.candidateId,
            type: "AI_PROCESSING_CONSENT",
            scope: "CV",
            applicationId: b.applicationId,
            textVersion: "v1",
            locale: "uz-Latn",
          },
        }),
      ),
    ).rejects.toThrow(/foreign key/i);
    // The same consent for its own organization's application is accepted.
    const own = await withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
      tx.consent.create({
        data: { organizationId: a.orgId, candidateId: a.candidateId, type: "AI_PROCESSING_CONSENT", scope: "CV", applicationId: a.applicationId, textVersion: "v1", locale: "uz-Latn" },
      }),
    );
    expect(own.organizationId).toBe(a.orgId);
  });

  it("a scorecard criterion cannot reference another organization's job requirement (B2.1 composite FK)", async () => {
    const reqAId = uuidv7();
    const reqBId = uuidv7();
    const scorecardAId = uuidv7();

    await withTenantContext(prisma, { organizationId: a.orgId }, async (tx) => {
      await tx.jobRequirement.create({
        data: { id: reqAId, organizationId: a.orgId, jobId: a.jobId, text: "Req A", kind: "MANDATORY", weight: 2, position: 1 },
      });
      await tx.scorecard.create({
        data: { id: scorecardAId, organizationId: a.orgId, jobId: a.jobId, name: "Asosiy mezonlar", description: "B2.1 test", version: 1 },
      });
    });

    await withTenantContext(prisma, { organizationId: b.orgId }, (tx) =>
      tx.jobRequirement.create({
        data: { id: reqBId, organizationId: b.orgId, jobId: b.jobId, text: "Req B", kind: "MANDATORY", weight: 2, position: 1 },
      }),
    );

    await expect(
      withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
        tx.scorecardCriterion.create({
          data: {
            organizationId: a.orgId,
            scorecardId: scorecardAId,
            jobRequirementId: reqBId,
            name: "Cross-tenant criterion",
            weight: 2,
            position: 1,
          },
        }),
      ),
    ).rejects.toThrow(/foreign key/i);

    const ownCriterion = await withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
      tx.scorecardCriterion.create({
        data: {
          organizationId: a.orgId,
          scorecardId: scorecardAId,
          jobRequirementId: reqAId,
          name: "Same-tenant criterion",
          description: "Matches Req A",
          weight: 2,
          position: 1,
        },
      }),
    );
    expect(ownCriterion.organizationId).toBe(a.orgId);
    expect(ownCriterion.jobRequirementId).toBe(reqAId);
  });
});

describe("tenant isolation", () => {
  it("without a context no tenant row is visible in any tenant table", async () => {
    const tables = await prisma.$queryRaw<{ table: string }[]>`
      SELECT relname AS table FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relrowsecurity`;
    for (const { table } of tables) {
      // Table names come from the catalog, not from input.
      const [row] = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${table}"`);
      expect({ table, n: row?.n }).toEqual({ table, n: 0 });
    }
  });

  it("an organization sees its own rows and not another organization's", async () => {
    const result = await withTenantContext(prisma, { organizationId: a.orgId }, async (tx) => ({
      own: await tx.job.findUnique({ where: { id: a.jobId } }),
      foreign: await tx.job.findUnique({ where: { id: b.jobId } }),
      orgIds: [...new Set((await tx.job.findMany()).map((job) => job.organizationId))],
    }));
    expect(result.own?.id).toBe(a.jobId);
    expect(result.foreign).toBeNull();
    expect(result.orgIds).toEqual([a.orgId]);
  });

  it("cannot insert a row for another organization", async () => {
    await expect(
      withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
        tx.job.create({ data: { organizationId: b.orgId, title: "x", description: "x", createdById: a.userId } }),
      ),
    ).rejects.toThrow();
  });

  it("cannot update or delete another organization's rows", async () => {
    const counts = await withTenantContext(prisma, { organizationId: a.orgId }, async (tx) => ({
      updated: (await tx.job.updateMany({ where: { id: b.jobId }, data: { title: "hijacked" } })).count,
      deleted: (await tx.job.deleteMany({ where: { id: b.jobId } })).count,
    }));
    expect(counts).toEqual({ updated: 0, deleted: 0 });
    const stillThere = await withTenantContext(prisma, { organizationId: b.orgId }, (tx) => tx.job.findUnique({ where: { id: b.jobId } }));
    expect(stillThere?.title).toBe("b");
  });

  it("cannot move an own row into another organization", async () => {
    await expect(
      withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
        tx.job.update({ where: { id: a.jobId }, data: { organizationId: b.orgId } }),
      ),
    ).rejects.toThrow();
  });

  it("the context is transaction-local and does not leak to the next query on a pooled connection", async () => {
    // One pooled connection, so the follow-up query is guaranteed to reuse the transaction's connection.
    const single = new PrismaClient({ adapter: new PrismaPg({ connectionString: url!, max: 1 }) });
    try {
      await withTenantContext(single, { organizationId: a.orgId }, (tx) => tx.job.count());
      const [after] = await single.$queryRaw<{ n: number; ctx: string | null }[]>`
        SELECT (SELECT count(*)::int FROM jobs) AS n, nullif(current_setting('app.org_id', true), '') AS ctx`;
      expect(after).toEqual({ n: 0, ctx: null });
    } finally {
      await single.$disconnect();
    }
  });

  it("rejects a context that is not a UUID", async () => {
    await expect(withTenantContext(prisma, { organizationId: "' OR true --" }, (tx) => tx.job.count())).rejects.toThrow(
      /not a UUID/,
    );
  });
});

describe("memberships", () => {
  it("a user context alone lists only that user's memberships", async () => {
    const rows = await withTenantContext(prisma, { organizationId: null, userId: a.userId }, (tx) => tx.membership.findMany());
    expect(rows.map((row) => row.organizationId)).toEqual([a.orgId]);
  });

  it("a user context alone cannot create memberships", async () => {
    await expect(
      withTenantContext(prisma, { organizationId: null, userId: a.userId }, (tx) =>
        tx.membership.create({ data: { organizationId: b.orgId, userId: a.userId, role: "OWNER" } }),
      ),
    ).rejects.toThrow();
  });
});

describe("audit log and migration history", () => {
  it("audit log is append-only for the runtime role", async () => {
    await expect(
      withTenantContext(prisma, { organizationId: a.orgId }, (tx) => tx.auditLog.updateMany({ data: { result: "changed" } })),
    ).rejects.toThrow(/permission denied/);
    await expect(
      withTenantContext(prisma, { organizationId: a.orgId }, (tx) => tx.auditLog.deleteMany({})),
    ).rejects.toThrow(/permission denied/);
  });

  it("audit log rows of another organization are neither readable nor insertable", async () => {
    const visible = await withTenantContext(prisma, { organizationId: a.orgId }, (tx) => tx.auditLog.findMany());
    expect(visible.every((row) => row.organizationId === a.orgId)).toBe(true);
    await expect(
      withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
        tx.auditLog.create({ data: { organizationId: b.orgId, action: "forged", resourceType: "job", result: "ok" } }),
      ),
    ).rejects.toThrow();
  });

  it("the runtime role cannot read or modify migration history", async () => {
    await expect(prisma.$queryRaw`SELECT count(*) FROM _prisma_migrations`).rejects.toThrow(/permission denied/);
  });
});

describe("invitation token read (b1_invitations_fk_hardening, B1.5b groundwork)", () => {
  const sha = (token: string) => createHash("sha256").update(token).digest("hex");
  const tokens = { a1: `a1-${uuidv7()}`, a2: `a2-${uuidv7()}`, b1: `b1-${uuidv7()}` };
  const ids: Record<keyof typeof tokens, string> = { a1: uuidv7(), a2: uuidv7(), b1: uuidv7() };

  /** One transaction with only the token context (and optionally an org context). */
  function withToken<T>(token: string, organizationId: string | null, fn: (tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0]) => Promise<T>) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.invitation_token_hash', ${sha(token)}, true), set_config('app.org_id', ${organizationId ?? ""}, true)`;
      return fn(tx);
    });
  }

  beforeAll(async () => {
    const make = (key: keyof typeof tokens, tenant: Tenant) =>
      withTenantContext(prisma, { organizationId: tenant.orgId }, (tx) =>
        tx.invitation.create({
          data: {
            id: ids[key],
            organizationId: tenant.orgId,
            email: `${key}-${ids[key]}@example.test`,
            role: "RECRUITER",
            tokenHash: sha(tokens[key]),
            expiresAt: new Date(Date.now() + 86_400_000),
            invitedById: tenant.userId,
          },
        }),
      );
    await make("a1", a);
    await make("a2", a);
    await make("b1", b);
  });

  it("a token context alone reads exactly its own invitation", async () => {
    const rows = await withToken(tokens.a1, null, (tx) => tx.invitation.findMany({ select: { id: true } }));
    expect(rows.map((r) => r.id)).toEqual([ids.a1]);
    const other = await withToken(tokens.b1, null, (tx) => tx.invitation.findMany({ select: { id: true } }));
    expect(other.map((r) => r.id)).toEqual([ids.b1]);
  });

  it("an unknown or empty token reads nothing", async () => {
    expect(await withToken(`guess-${uuidv7()}`, null, (tx) => tx.invitation.count())).toBe(0);
    const empty = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.invitation_token_hash', '', true)`;
      return tx.invitation.count();
    });
    expect(empty).toBe(0);
  });

  it("a token context alone cannot update, delete or insert anything", async () => {
    const changed = await withToken(tokens.a1, null, async (tx) => ({
      accepted: (await tx.invitation.updateMany({ where: { id: ids.a1 }, data: { acceptedAt: new Date() } })).count,
      revoked: (await tx.invitation.updateMany({ data: { revokedAt: new Date() } })).count,
      deleted: (await tx.invitation.deleteMany({})).count,
    }));
    expect(changed).toEqual({ accepted: 0, revoked: 0, deleted: 0 });
    await expect(
      withToken(tokens.a1, null, (tx) => tx.membership.create({ data: { organizationId: a.orgId, userId: b.userId, role: "OWNER" } })),
    ).rejects.toThrow(/row-level security/);
    await expect(
      withToken(tokens.a1, null, (tx) =>
        tx.invitation.create({
          data: { organizationId: a.orgId, email: "x@example.test", role: "OWNER", tokenHash: sha(uuidv7()), expiresAt: new Date(), invitedById: a.userId },
        }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("an organization context plus another organization's token does not widen reads", async () => {
    const rows = await withToken(tokens.b1, a.orgId, (tx) => tx.invitation.findMany({ select: { id: true } }));
    expect(rows.map((r) => r.id).sort()).toEqual([ids.a1, ids.a2].sort());
    const changed = await withToken(tokens.b1, a.orgId, (tx) => tx.invitation.updateMany({ where: { id: ids.b1 }, data: { revokedAt: new Date() } }));
    expect(changed.count).toBe(0);
  });

  it("10 concurrent acceptances of one invitation: exactly one succeeds", async () => {
    const invitationId = uuidv7();
    await withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
      tx.invitation.create({
        data: { id: invitationId, organizationId: a.orgId, email: `race-${invitationId}@example.test`, role: "RECRUITER", tokenHash: sha(invitationId), expiresAt: new Date(Date.now() + 86_400_000), invitedById: a.userId },
      }),
    );
    const users = Array.from({ length: 10 }, () => uuidv7());
    await prisma.user.createMany({ data: users.map((id) => ({ id, email: `race-${id}@example.test`, fullName: "race" })) });
    const pool = new PrismaClient({ adapter: new PrismaPg({ connectionString: url!, max: 10 }) });
    try {
      const results = await Promise.all(
        users.map((userId) =>
          withTenantContext(pool, { organizationId: a.orgId, userId }, async (tx) => {
            const claimed = await tx.invitation.updateMany({
              where: { id: invitationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
              data: { acceptedAt: new Date() },
            });
            if (claimed.count === 1) {
              await tx.membership.create({ data: { organizationId: a.orgId, userId, role: "RECRUITER" } });
            }
            await new Promise((resolve) => setTimeout(resolve, 150)); // keep transactions overlapping
            return claimed.count;
          }),
        ),
      );
      expect(results.filter((n) => n === 1)).toHaveLength(1);
      const joined = await withTenantContext(prisma, { organizationId: a.orgId }, (tx) => tx.membership.count({ where: { userId: { in: users } } }));
      expect(joined).toBe(1);
    } finally {
      await pool.$disconnect();
    }
  });
});

describe("candidate interview questions and token-gated interview invitations (B2.2)", () => {
  const sha = (token: string) => createHash("sha256").update(token).digest("hex");

  it("interview_questions enforces composite tenant FKs on scorecard and criterion", async () => {
    const scorecardA = uuidv7();
    const scorecardB = uuidv7();
    const criterionB = uuidv7();

    await withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
      tx.scorecard.create({
        data: { id: scorecardA, organizationId: a.orgId, jobId: a.jobId, name: "Q Scorecard A", version: 99 },
      }),
    );

    await withTenantContext(prisma, { organizationId: b.orgId }, async (tx) => {
      await tx.scorecard.create({
        data: { id: scorecardB, organizationId: b.orgId, jobId: b.jobId, name: "Q Scorecard B", version: 99 },
      });
      await tx.scorecardCriterion.create({
        data: { id: criterionB, organizationId: b.orgId, scorecardId: scorecardB, name: "Crit B", weight: 2, position: 1 },
      });
    });

    // Cannot attach org B's scorecard or criterion inside org A's context.
    await expect(
      withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
        tx.interviewQuestion.create({
          data: {
            organizationId: a.orgId,
            scorecardId: scorecardB,
            promptText: "Cross-org scorecard question",
            position: 1,
          },
        }),
      ),
    ).rejects.toThrow(/foreign key/i);

    await expect(
      withTenantContext(prisma, { organizationId: a.orgId }, (tx) =>
        tx.interviewQuestion.create({
          data: {
            organizationId: a.orgId,
            scorecardId: scorecardA,
            criterionId: criterionB,
            promptText: "Cross-org criterion question",
            position: 1,
          },
        }),
      ),
    ).rejects.toThrow(/foreign key/i);
  });

  it("withInterviewTokenContext reads only the matching interview invitation, permits zero writes, and serializes 10 concurrent claims", async () => {
    const scA = uuidv7();
    const scB = uuidv7();
    const intA = uuidv7();
    const intB = uuidv7();
    const invA = uuidv7();
    const invB = uuidv7();
    const tokenA = `cand-a-${uuidv7()}`;
    const tokenB = `cand-b-${uuidv7()}`;

    await withTenantContext(prisma, { organizationId: a.orgId }, async (tx) => {
      await tx.scorecard.create({ data: { id: scA, organizationId: a.orgId, jobId: a.jobId, name: "SC A", version: 100 } });
      await tx.interview.create({
        data: { id: intA, organizationId: a.orgId, applicationId: a.applicationId, scorecardId: scA, status: "INVITED", createdById: a.userId },
      });
      await tx.interviewInvitation.create({
        data: {
          id: invA,
          organizationId: a.orgId,
          interviewId: intA,
          email: `cand-a-${invA}@example.test`,
          tokenHash: sha(tokenA),
          expiresAt: new Date(Date.now() + 86_400_000),
          invitedById: a.userId,
        },
      });
    });

    await withTenantContext(prisma, { organizationId: b.orgId }, async (tx) => {
      await tx.scorecard.create({ data: { id: scB, organizationId: b.orgId, jobId: b.jobId, name: "SC B", version: 100 } });
      await tx.interview.create({
        data: { id: intB, organizationId: b.orgId, applicationId: b.applicationId, scorecardId: scB, status: "INVITED", createdById: b.userId },
      });
      await tx.interviewInvitation.create({
        data: {
          id: invB,
          organizationId: b.orgId,
          interviewId: intB,
          email: `cand-b-${invB}@example.test`,
          tokenHash: sha(tokenB),
          expiresAt: new Date(Date.now() + 86_400_000),
          invitedById: b.userId,
        },
      });
    });

    // Token A reads only invA; unknown token reads 0.
    const foundA = await withInterviewTokenContext(prisma, sha(tokenA), (tx) =>
      tx.interviewInvitation.findMany({ select: { id: true } }),
    );
    expect(foundA.map((r) => r.id)).toEqual([invA]);

    const foundUnknown = await withInterviewTokenContext(prisma, sha(`unknown-${uuidv7()}`), (tx) =>
      tx.interviewInvitation.count(),
    );
    expect(foundUnknown).toBe(0);

    // Token context alone cannot update or delete anything.
    const mutated = await withInterviewTokenContext(prisma, sha(tokenA), async (tx) => ({
      claimed: (await tx.interviewInvitation.updateMany({ where: { id: invA }, data: { claimedAt: new Date() } })).count,
      deleted: (await tx.interviewInvitation.deleteMany({})).count,
    }));
    expect(mutated).toEqual({ claimed: 0, deleted: 0 });

    // Organization A context + Organization B token hash never widens reads to invB.
    const mixed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.interview_token_hash', ${sha(tokenB)}, true), set_config('app.org_id', ${a.orgId}, true)`;
      return tx.interviewInvitation.findMany({ select: { id: true } });
    });
    expect(mixed.some((r) => r.id === invB)).toBe(false);

    // 10 concurrent claims of invA: at most 1 succeeds.
    const pool = new PrismaClient({ adapter: new PrismaPg({ connectionString: url!, max: 10 }) });
    try {
      const outcomes = await Promise.all(
        Array.from({ length: 10 }, () =>
          withTenantContext(pool, { organizationId: a.orgId }, async (tx) => {
            const res = await tx.interviewInvitation.updateMany({
              where: { id: invA, organizationId: a.orgId, claimedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
              data: { claimedAt: new Date() },
            });
            await new Promise((resolve) => setTimeout(resolve, 100));
            return res.count;
          }),
        ),
      );
      expect(outcomes.filter((n) => n === 1)).toHaveLength(1);
    } finally {
      await pool.$disconnect();
    }
  });
});
