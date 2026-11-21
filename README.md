# HRlodex 2.0

Greenfield monorepo. Plan: `HRLODEX_2_IMPLEMENTATION_PLAN.md` (kept outside this repository for now).
Demo uses **synthetic data only**.

## Structure

| Path | What |
|---|---|
| `apps/hr-web` | HR Workspace (Next.js, port 3001) |
| `apps/candidate-web` | Candidate Portal (Next.js, port 3002) |
| `apps/api` | NestJS API, `/api/v1` (port 4000) |
| `apps/worker` | NestJS + BullMQ background worker |
| `packages/db` | Prisma 7 schema, client, seed |
| `packages/contracts` | Shared types, env validation |
| `packages/ui` | shadcn/ui-style components and design tokens |
| `packages/config` | TypeScript and ESLint config |
| `infra/docker` | Local PostgreSQL, Redis, S3-compatible storage |

## Requirements

- Node.js 22.12+ (`.nvmrc`)
- pnpm via corepack: `corepack enable` (or prefix commands with `corepack pnpm`)
- Docker Desktop running (for local infrastructure)

## First run

```bash
cp .env.example .env
pnpm install
pnpm infra:up          # postgres, redis, storage
pnpm db:generate
pnpm build
```

If a port is already used by another project (for example Redis on 6379), change `REDIS_PORT` and `REDIS_URL` (or `POSTGRES_PORT`, `S3_PORT`) in your local `.env` only.

Database migrations are **not** applied automatically. They are created and run only after explicit approval:

```bash
pnpm --filter @hrlodex/db migrate:dev   # creates/applies migrations as hrlodex_migrator
pnpm --filter @hrlodex/db seed          # synthetic demo data
```

## Develop

```bash
pnpm --filter @hrlodex/api dev
pnpm --filter @hrlodex/worker dev
pnpm --filter @hrlodex/hr-web dev
pnpm --filter @hrlodex/candidate-web dev
```

Health check: `GET http://localhost:4000/api/v1/health` returns 200 when PostgreSQL and Redis are reachable, 503 otherwise.

## Checks (same as CI)

```bash
pnpm run ci   # prisma generate, build, typecheck, lint, test (`pnpm ci` is a pnpm built-in)
```

## Integration tests (RLS, auth, cross-tenant)

They need a **disposable** PostgreSQL and Redis with all migrations applied (CI starts its own).
Never point them at a database with real data: they create test users and organizations.

```bash
TEST_DATABASE_URL=postgresql://hrlodex_app:dev_app_password@localhost:5432/hrlodex \
TEST_REDIS_URL=redis://localhost:6379 \
pnpm build && pnpm run test:int
```

## Security rules in place

- Runtime DB role `hrlodex_app` is not superuser, not table owner and has `NOBYPASSRLS`; migrations use `hrlodex_migrator`. The runtime role has no access to `_prisma_migrations`.
- Every tenant table has `organization_id`, composite keys `(id, organization_id)` and `ENABLE` + `FORCE ROW LEVEL SECURITY`. Rows are visible only inside `withTenantContext` (`packages/db/src/tenant.ts`), which sets `app.org_id` for one transaction. No context means no rows.
- `audit_logs` is append-only for the runtime role.
- HR sessions: random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production); only its SHA-256 is stored. Passwords use argon2id. Login is rate-limited per email and IP.
- Every endpoint carries exactly one access policy: `@Public()`, `@UserScoped()` (session only) or `@RequirePermission(...)` (session, active organization and a role permission from `packages/contracts/src/rbac.ts`). An endpoint without a policy answers 403, and an integration test fails. State-changing requests from a foreign `Origin` are refused.
- Invitations: one-time 256-bit token returned once in the invite link (URL fragment); only its SHA-256 is stored. The invite page reads the token and removes it from the address bar at once (`history.replaceState`), keeping it only in memory.
- Accepting reads the invitation with the token context only (RLS `invitation_by_token`, no organization context, no write rights, no `SECURITY DEFINER`). Unknown, expired, accepted and revoked tokens give the same 400. An existing account must log in first; a session with another email gets 403. The claim (`accepted_at`), new account, membership and audit row commit in one transaction, and a conditional update lets exactly one of concurrent requests win.
- Audit log rows are written in the same transaction as the action; metadata with credential-like keys is refused.
- The active organization comes from the session and is re-checked against the membership on every request; another organization's id answers 404.
- Worker job payloads must contain only `organizationId` and `resourceId` (`isTenantJobPayload`). Not enforced yet: wire it in with the first real job.
- Candidate Portal cannot import HR Workspace code (ESLint rule).

## Open security requirements (tracked, not implemented)

- **Security event log for failed logins.** Failed logins, logins without an organization and rate-limit hits are not in the audit log, because audit rows require an organization. Before any non-demo use add a separate, organization-independent security event log: event type, time, hashed email, IP, user agent and outcome; never the password. Retention and access rules to be decided with the Product Owner (legal questions stay open).
- **B1.7b: tenant-crossing foreign keys** — fixed by migration `b1_invitations_fk_hardening` (composite `(id, organization_id)` keys); `packages/db/test/rls.int.test.ts` fails if a plain tenant-to-tenant key appears again.
- **`prisma migrate dev` cannot replay migrations in a shadow database**: `b1_auth_rls` revokes privileges on `_prisma_migrations`, which does not exist there (error P3006). Until that is fixed, new migrations are written by hand and applied with `migrate deploy`.
- **Migration failure messages**: migrations run inside an explicit `BEGIN … COMMIT`. When one fails, Prisma reports `current transaction is aborted` and stores no log; the real cause (for example the cross-organization preflight) is in the PostgreSQL server log.
- **B1.5b: invitation acceptance** is implemented (`POST /invitations/preview`, `POST /invitations/accept`, page `/invite`). Revoking an invitation from the UI or API is not implemented yet (the `revoked_at` column exists and is honoured).
- **RBAC matrix v2** (`packages/contracts/src/rbac.ts`) was approved by the Product Owner on 2026-11-19. HIRING_MANAGER rights are scoped to assigned jobs; that needs a job-assignment table (B2 migration). Until then no endpoint admits assigned-scope roles (`@RequirePermission(..., { assignedScope: true })` is not used anywhere, enforced by a test).

## E2E tests (HR Workspace)

Playwright runs against a **disposable** stack (hr-web and API started with test settings), never against real data:

```bash
PLAYWRIGHT_BROWSERS_PATH=/path/to/disposable/browsers pnpm --filter @hrlodex/hr-web exec playwright install chromium
E2E_BASE_URL=http://localhost:3101 PLAYWRIGHT_BROWSERS_PATH=/path/to/disposable/browsers pnpm --filter @hrlodex/hr-web test:e2e
```
