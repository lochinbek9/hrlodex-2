/** Queue names. Feature queues (cv, matching, transcription, report) are added in B4 and B5. */
export const SYSTEM_QUEUE = "system";

/**
 * Every tenant job payload carries organizationId and only ids — never personal data (plan 3.5.3).
 * The worker re-checks that the resource belongs to organizationId before doing any work.
 */
export interface TenantJobPayload {
  organizationId: string;
  resourceId: string;
}

export function isTenantJobPayload(value: unknown): value is TenantJobPayload {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return (
    typeof v.organizationId === "string" &&
    uuid.test(v.organizationId) &&
    typeof v.resourceId === "string" &&
    uuid.test(v.resourceId) &&
    Object.keys(v).every((key) => key === "organizationId" || key === "resourceId")
  );
}
