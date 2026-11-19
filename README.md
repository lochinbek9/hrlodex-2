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

## Security rules already in place (B0)

- Runtime DB role `hrlodex_app` is not superuser, not table owner and has `NOBYPASSRLS`; migrations use `hrlodex_migrator`.
- Every tenant table has `organization_id`; required tenant relations use composite keys `(id, organization_id)`.
- Worker job payloads may contain only `organizationId` and `resourceId`.
- Candidate Portal cannot import HR Workspace code (ESLint rule).
- RLS policies, auth and RBAC are implemented in B1.
