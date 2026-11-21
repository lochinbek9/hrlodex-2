import { z } from "zod";

/**
 * The only payload shape a tenant job may carry through Redis/BullMQ (plan 3.5.3).
 *
 * Requirements (enforced by apps/worker/src/payload-guard.test.ts):
 * 1. Strict object: exactly `organizationId` and `resourceId`, both UUIDs. Any other key
 *    (names, emails, CV text, file keys, prompts) is rejected, so no personal data sits in Redis.
 * 2. Producer: validate with `parseTenantJobPayload` before `queue.add`. `organizationId` comes
 *    from the authenticated session (AuthContext), never from the request body.
 * 3. Consumer: every processor except the system queue calls `parseTenantJobPayload(job.data)`
 *    first, then runs all reads and writes inside `withTenantContext(prisma, { organizationId })`
 *    and re-loads the resource by `resourceId` there. A missing resource (wrong or foreign
 *    organization) fails the job without retry; it is never looked up without the context.
 * 4. Job ids / idempotency keys include the organization id, e.g. `${type}:${organizationId}:${resourceId}`.
 */
export const tenantJobPayloadSchema = z.strictObject({
  organizationId: z.uuid(),
  resourceId: z.uuid(),
});
export type TenantJobPayload = z.infer<typeof tenantJobPayloadSchema>;

/** Thrown for an invalid payload. The message lists the problems but never the values. */
export class InvalidJobPayloadError extends Error {
  override readonly name = "InvalidJobPayloadError";
}

export function parseTenantJobPayload(value: unknown): TenantJobPayload {
  const result = tenantJobPayloadSchema.safeParse(value);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.code}`)
      .join("; ");
    throw new InvalidJobPayloadError(`Invalid tenant job payload: ${problems}`);
  }
  return result.data;
}

export function isTenantJobPayload(value: unknown): value is TenantJobPayload {
  return tenantJobPayloadSchema.safeParse(value).success;
}
