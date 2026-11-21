import { describe, expect, it } from "vitest";
import { isTenantJobPayload, parseTenantJobPayload } from "./queues.js";

const orgId = "0190f6a2-7c1e-7b3a-9f00-000000000001";
const resId = "0190f6a2-7c1e-7b3a-9f00-000000000002";

// Full rule set is tested in packages/contracts/src/jobs.test.ts; this checks the worker uses that contract.
describe("worker payload contract", () => {
  it("accepts only organizationId and resourceId", () => {
    expect(isTenantJobPayload({ organizationId: orgId, resourceId: resId })).toBe(true);
    expect(isTenantJobPayload({ organizationId: orgId, resourceId: resId, email: "a@example.test" })).toBe(false);
  });

  it("parse throws on an invalid payload", () => {
    expect(() => parseTenantJobPayload({ organizationId: "org-1", resourceId: resId })).toThrow();
  });
});
