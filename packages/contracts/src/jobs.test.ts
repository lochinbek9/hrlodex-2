import { describe, expect, it } from "vitest";
import { InvalidJobPayloadError, isTenantJobPayload, parseTenantJobPayload } from "./jobs.js";

const organizationId = "0190f6a2-7c1e-7b3a-9f00-000000000001";
const resourceId = "0190f6a2-7c1e-7b3a-9f00-000000000002";

describe("tenant job payload", () => {
  it("accepts exactly organizationId and resourceId", () => {
    expect(parseTenantJobPayload({ organizationId, resourceId })).toEqual({ organizationId, resourceId });
    expect(isTenantJobPayload({ organizationId, resourceId })).toBe(true);
  });

  it.each([
    ["missing organizationId", { resourceId }],
    ["missing resourceId", { organizationId }],
    ["non-uuid id", { organizationId: "org-1", resourceId }],
    ["sql in id", { organizationId: "' OR 1=1 --", resourceId }],
    ["extra personal data", { organizationId, resourceId, email: "a@example.test" }],
    ["nested data", { organizationId, resourceId, meta: { cvText: "..." } }],
    ["array", [organizationId, resourceId]],
    ["null", null],
    ["string", `${organizationId}:${resourceId}`],
  ])("rejects %s", (_label, payload) => {
    expect(isTenantJobPayload(payload)).toBe(false);
    expect(() => parseTenantJobPayload(payload)).toThrow(InvalidJobPayloadError);
  });

  it("never echoes payload values in the error", () => {
    const error = (() => {
      try {
        parseTenantJobPayload({ organizationId, resourceId, email: "secret.person@example.test" });
      } catch (e) {
        return e as Error;
      }
      return undefined;
    })();
    expect(error?.message).toBeDefined();
    expect(error?.message).not.toContain("secret.person");
    expect(error?.message).not.toContain(organizationId);
  });
});
