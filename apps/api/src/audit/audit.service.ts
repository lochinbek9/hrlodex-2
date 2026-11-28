import { BadRequestException, Inject, Injectable, Optional } from "@nestjs/common";
import {
  type AuditAction,
  type AuditLogItem,
  type AuditLogListResponse,
  type AuditMetadata,
  type AuditResourceType,
  type AuditResult,
  type ListAuditLogsQuery,
  decodeAuditCursor,
  encodeAuditCursor,
} from "@hrlodex/contracts";
import { type Prisma, type PrismaClient, type TenantTx, withTenantContext } from "@hrlodex/db";
import type { AuthContext } from "../common/http.js";
import { PRISMA } from "../database/database.module.js";

export type { AuditAction, AuditMetadata, AuditResourceType, AuditResult };

type OrgAuth = AuthContext & { organizationId: string };

export interface AuditEvent {
  organizationId: string;
  actorUserId: string | null;
  actorCandidateAccountId?: string | null;
  action: AuditAction;
  resourceType: AuditResourceType;
  resourceId?: string | null;
  result: AuditResult;
  metadata?: AuditMetadata;
}

// Credentials and email PII never belong in the audit log, whatever the caller passes.
const FORBIDDEN_KEY = /pass|token|secret|hash|cookie|authorization|session|email/i;
const MAX_KEYS = 10;
const MAX_STRING = 200;

/** Validates metadata: flat, small, no credential-like keys. Throws instead of silently dropping. */
export function sanitizeAuditMetadata(metadata: AuditMetadata | undefined): AuditMetadata | undefined {
  if (metadata === undefined) {
    return undefined;
  }
  const entries = Object.entries(metadata);
  if (entries.length > MAX_KEYS) {
    throw new Error("Audit metadata has too many keys");
  }
  for (const [key, value] of entries) {
    if (FORBIDDEN_KEY.test(key)) {
      throw new Error(`Audit metadata key not allowed: ${key}`);
    }
    if (value !== null && !["string", "number", "boolean"].includes(typeof value)) {
      throw new Error(`Audit metadata value must be a primitive: ${key}`);
    }
    if (typeof value === "string" && value.length > MAX_STRING) {
      throw new Error(`Audit metadata value too long: ${key}`);
    }
  }
  return metadata;
}

/** Defense-in-depth read-side metadata filter so secrets or PII never leave the read endpoint. */
function readMetadata(raw: unknown): AuditMetadata | null {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const clean: AuditMetadata = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_KEY.test(key)) {
      continue;
    }
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      clean[key] = typeof value === "string" ? value.slice(0, MAX_STRING) : value;
    }
  }
  return clean;
}

const AUDIT_READ_SELECT = {
  id: true,
  action: true,
  resourceType: true,
  resourceId: true,
  result: true,
  metadata: true,
  createdAt: true,
} as const;

/**
 * Append-only audit log (RLS: insert and read within the organization; no UPDATE/DELETE grant).
 * Writes take the caller's tenant transaction so the audit row commits or rolls back with the action;
 * reads open a read-only query inside `withTenantContext` for the session's active organization.
 */
@Injectable()
export class AuditService {
  constructor(@Optional() @Inject(PRISMA) private readonly prisma?: PrismaClient) {}

  async record(tx: TenantTx, event: AuditEvent): Promise<void> {
    await tx.auditLog.create({
      data: {
        organizationId: event.organizationId,
        actorUserId: event.actorUserId,
        actorCandidateAccountId: event.actorCandidateAccountId ?? null,
        action: event.action,
        resourceType: event.resourceType,
        resourceId: event.resourceId ?? null,
        result: event.result,
        metadata: sanitizeAuditMetadata(event.metadata),
      },
    });
  }

  async list(auth: OrgAuth, query: ListAuditLogsQuery): Promise<AuditLogListResponse> {
    if (!this.prisma) {
      throw new Error("AuditService requires PrismaClient to read audit logs");
    }

    const decodedCursor = query.cursor !== undefined ? decodeAuditCursor(query.cursor) : null;
    if (query.cursor !== undefined && decodedCursor === null) {
      throw new BadRequestException({
        statusCode: 400,
        message: "Validation failed",
        issues: [{ path: "cursor", message: "invalid cursor" }],
      });
    }

    const { organizationId } = auth;
    const andClauses: Prisma.AuditLogWhereInput[] = [];
    if (query.from !== undefined || query.to !== undefined) {
      andClauses.push({
        createdAt: {
          ...(query.from !== undefined ? { gte: new Date(query.from) } : {}),
          ...(query.to !== undefined ? { lte: new Date(query.to) } : {}),
        },
      });
    }
    if (decodedCursor !== null) {
      const cursorDate = new Date(decodedCursor.createdAt);
      andClauses.push({
        OR: [{ createdAt: { lt: cursorDate } }, { createdAt: cursorDate, id: { lt: decodedCursor.id } }],
      });
    }

    const where: Prisma.AuditLogWhereInput = {
      organizationId,
      ...(query.action !== undefined ? { action: query.action } : {}),
      ...(query.resourceType !== undefined ? { resourceType: query.resourceType } : {}),
      ...(query.result !== undefined ? { result: query.result } : {}),
      ...(andClauses.length > 0 ? { AND: andClauses } : {}),
    };

    const rows = await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, (tx) =>
      tx.auditLog.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: query.limit + 1,
        select: AUDIT_READ_SELECT,
      }),
    );

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const items: AuditLogItem[] = pageRows.map((row) => ({
      id: row.id,
      action: row.action as AuditAction,
      resourceType: row.resourceType as AuditResourceType,
      resourceId: row.resourceId,
      result: row.result as AuditResult,
      metadata: readMetadata(row.metadata),
      createdAt: row.createdAt.toISOString(),
    }));

    const last = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && last !== undefined ? encodeAuditCursor({ createdAt: last.createdAt.toISOString(), id: last.id }) : null;

    return { items, nextCursor };
  }
}
