import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "./generated/prisma/client.js";

/**
 * New UUIDv7 (same format as the database default `uuid(7)`). Used when an id must be known
 * before the row exists, e.g. a new organization whose id becomes the transaction's tenant context.
 */
export function uuidv7(): string {
  const bytes = randomBytes(16);
  let ms = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Prisma client bound to one interactive transaction. */
export type TenantTx = Prisma.TransactionClient;

export interface TenantContext {
  /** Organization whose rows become visible (RLS `app.org_id`). Null: no tenant rows at all. */
  organizationId: string | null;
  /** Acting HR user (RLS `app.user_id`): lets the user read their own memberships across organizations. */
  userId?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkId(name: string, value: string | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (!UUID.test(value)) {
    throw new Error(`Invalid tenant context: ${name} is not a UUID`);
  }
  return value;
}

/**
 * Runs `fn` in one transaction with the tenant context set. This is the only way the
 * runtime role can see tenant rows: RLS policies read `app.org_id` / `app.user_id`, and
 * `set_config(..., true)` keeps them local to this transaction, so a pooled connection
 * never leaks one request's context into the next.
 */
export async function withTenantContext<T>(
  prisma: PrismaClient,
  context: TenantContext,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  const organizationId = checkId("organizationId", context.organizationId);
  const userId = checkId("userId", context.userId);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.org_id', ${organizationId}, true), set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  });
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * Runs `fn` in one transaction where only the invitation token context is set
 * (RLS policy invitation_by_token). The organization and user contexts are forced empty, so the
 * token can never widen an organization's reads, and the token alone grants no write: every
 * write policy requires app.org_id. Use it only to look up one invitation by its token hash.
 */
export async function withInvitationTokenContext<T>(
  prisma: PrismaClient,
  tokenHash: string,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  if (!SHA256_HEX.test(tokenHash)) {
    throw new Error("Invalid invitation token context: not a SHA-256 hex digest");
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.invitation_token_hash', ${tokenHash}, true), set_config('app.org_id', '', true), set_config('app.user_id', '', true)`;
    return fn(tx);
  });
}

/**
 * Runs `fn` in one transaction where only the candidate interview invitation token context is set
 * (RLS policy interview_invitation_by_token). Organization and user contexts are forced empty, so
 * the token grants a SELECT of at most that one row and never grants writes.
 */
export async function withInterviewTokenContext<T>(
  prisma: PrismaClient,
  tokenHash: string,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  if (!SHA256_HEX.test(tokenHash)) {
    throw new Error("Invalid interview token context: not a SHA-256 hex digest");
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.interview_token_hash', ${tokenHash}, true), set_config('app.org_id', '', true), set_config('app.user_id', '', true)`;
    return fn(tx);
  });
}
