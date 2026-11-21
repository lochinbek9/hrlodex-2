/** Queue names. Feature queues (cv, matching, transcription, report) are added in B4 and B5. */
export const SYSTEM_QUEUE = "system";

/**
 * Tenant job payload contract (schema and rules: packages/contracts/src/jobs.ts).
 * Every processor except SYSTEM_QUEUE must start with parseTenantJobPayload(job.data);
 * payload-guard.test.ts fails the build otherwise.
 */
export { isTenantJobPayload, parseTenantJobPayload, type TenantJobPayload } from "@hrlodex/contracts";
