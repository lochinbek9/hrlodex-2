import { z } from "zod";

export const auditActions = [
  "auth.register",
  "auth.login",
  "auth.logout",
  "org.create",
  "org.switch",
  "invitation.create",
  "invitation.accept",
  "invitation.revoke",
  "member.role_change",
  "member.remove",
  "job.create",
  "job.update",
  "scorecard.upsert",
  "questions.upsert",
  "candidate.create",
  "application.create",
  "interview.create",
  "interview.invite",
  "interview.access",
  "interview.consent",
  "consent.withdraw",
  "interview.start",
  "interview.cancel",
  "interview.expire",
] as const;
export type AuditAction = (typeof auditActions)[number];

export const auditResourceTypes = [
  "user",
  "session",
  "organization",
  "invitation",
  "membership",
  "job",
  "scorecard",
  "candidate",
  "application",
  "interview",
  "interview_invitation",
  "consent",
] as const;
export type AuditResourceType = (typeof auditResourceTypes)[number];

export const auditResults = ["success", "denied", "failure"] as const;
export type AuditResult = (typeof auditResults)[number];

export const auditMetadataValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const auditMetadataSchema = z.record(z.string(), auditMetadataValueSchema);
export type AuditMetadata = z.infer<typeof auditMetadataSchema>;

export const auditCursorPayloadSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});
export type AuditCursorPayload = z.infer<typeof auditCursorPayloadSchema>;

function toBase64Url(utf8: string): string {
  const bytes = new TextEncoder().encode(utf8);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): string | null {
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(encoded) || encoded.length % 4 === 1) {
    return null;
  }
  const padLength = (4 - (encoded.length % 4)) % 4;
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLength);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Encodes a deterministic `(createdAt, id)` keyset position into an opaque URL-safe cursor. */
export function encodeAuditCursor(payload: AuditCursorPayload): string {
  const normalized = {
    createdAt: new Date(payload.createdAt).toISOString(),
    id: payload.id.toLowerCase(),
  };
  return toBase64Url(JSON.stringify(normalized));
}

/** Validates and decodes an opaque audit cursor; returns null on any malformed or non-canonical input. */
export function decodeAuditCursor(cursor: string): AuditCursorPayload | null {
  const json = fromBase64Url(cursor);
  if (json === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(json);
    const validated = auditCursorPayloadSchema.safeParse(parsed);
    if (!validated.success || Number.isNaN(Date.parse(validated.data.createdAt))) {
      return null;
    }
    if (encodeAuditCursor(validated.data) !== cursor) {
      return null;
    }
    return validated.data;
  } catch {
    return null;
  }
}

export const auditCursorSchema = z.string().refine((value) => decodeAuditCursor(value) !== null, {
  message: "invalid cursor",
});

export const auditLimitSchema = z
  .union([z.number().int(), z.string().regex(/^\d+$/, "must be a positive integer").transform(Number)])
  .pipe(z.number().int().min(1).max(100))
  .default(25);

export const auditTimestampFilterSchema = z.iso.datetime({ offset: true });

/**
 * Query parameters for GET /api/v1/audit-logs. Unknown keys (such as a client-supplied
 * `organizationId`) are stripped so tenant scope always comes from the authenticated session.
 */
export const listAuditLogsQuerySchema = z
  .object({
    limit: auditLimitSchema,
    cursor: auditCursorSchema.optional(),
    action: z.enum(auditActions).optional(),
    resourceType: z.enum(auditResourceTypes).optional(),
    result: z.enum(auditResults).optional(),
    from: auditTimestampFilterSchema.optional(),
    to: auditTimestampFilterSchema.optional(),
  })
  .refine(
    (query) =>
      query.from === undefined ||
      query.to === undefined ||
      new Date(query.from).getTime() <= new Date(query.to).getTime(),
    { path: ["from"], message: "from must not be after to" },
  );
export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;

export const auditLogItemSchema = z.strictObject({
  id: z.uuid(),
  action: z.enum(auditActions),
  resourceType: z.enum(auditResourceTypes),
  resourceId: z.uuid().nullable(),
  result: z.enum(auditResults),
  metadata: auditMetadataSchema.nullable(),
  createdAt: z.iso.datetime(),
});
export type AuditLogItem = z.infer<typeof auditLogItemSchema>;

export const auditLogListResponseSchema = z.strictObject({
  items: z.array(auditLogItemSchema),
  nextCursor: z.string().nullable(),
});
export type AuditLogListResponse = z.infer<typeof auditLogListResponseSchema>;
