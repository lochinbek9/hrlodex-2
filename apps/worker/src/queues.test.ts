import { describe, expect, it } from "vitest";
import { isTenantJobPayload } from "./queues.js";

const orgId = "0190f6a2-7c1e-7b3a-9f00-000000000001";
const resId = "0190f6a2-7c1e-7b3a-9f00-000000000002";

describe("isTenantJobPayload", () => {
  it("accepts a payload with only organizationId and resourceId", () => {
    expect(isTenantJobPayload({ organizationId: orgId, resourceId: resId })).toBe(true);
  });

  it("rejects a payload without organizationId", () => {
    expect(isTenantJobPayload({ resourceId: resId })).toBe(false);
  });

  it("rejects extra fields so personal data cannot travel through Redis", () => {
    expect(isTenantJobPayload({ organizationId: orgId, resourceId: resId, email: "a@example.test" })).toBe(false);
  });

  it("rejects non-uuid ids", () => {
    expect(isTenantJobPayload({ organizationId: "org-1", resourceId: resId })).toBe(false);
  });
});
