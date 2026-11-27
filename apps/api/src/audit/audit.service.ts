import { Injectable } from "@nestjs/common";
import type { TenantTx } from "@hrlodex/db";

export type AuditAction =
  | "auth.register"
  | "auth.login"
  | "auth.logout"
  | "org.create"
  | "org.switch"
  | "invitation.create"
  | "invitation.accept"
  | "invitation.revoke"
  | "member.role_change"
  | "member.remove";

export type AuditResourceType = "user" | "session" | "organization" | "invitation" | "membership";
export type AuditResult = "success" | "denied" | "failure";
export type AuditMetadata = Record<string, string | number | boolean | null>;

export interface AuditEvent {
  organizationId: string;
  actorUserId: string | null;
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

/**
 * Append-only audit log (RLS: insert and read within the organization; no UPDATE/DELETE grant).
 * Takes the caller's tenant transaction, so the audit row commits or rolls back with the action.
 */
@Injectable()
export class AuditService {
  async record(tx: TenantTx, event: AuditEvent): Promise<void> {
    await tx.auditLog.create({
      data: {
        organizationId: event.organizationId,
        actorUserId: event.actorUserId,
        action: event.action,
        resourceType: event.resourceType,
        resourceId: event.resourceId ?? null,
        result: event.result,
        metadata: sanitizeAuditMetadata(event.metadata),
      },
    });
  }
}
