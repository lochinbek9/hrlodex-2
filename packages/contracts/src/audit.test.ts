import { describe, expect, it } from "vitest";
import {
  auditLogListResponseSchema,
  decodeAuditCursor,
  encodeAuditCursor,
  listAuditLogsQuerySchema,
} from "./audit.js";

const sampleId = "01890000-0000-7000-8000-000000000042";
const sampleTime = "2026-11-27T18:30:00.123Z";

describe("audit contracts and cursor codec", () => {
  it("round-trips valid composite cursors and rejects tampered or org-injected cursors", () => {
    const cursor = encodeAuditCursor({ createdAt: sampleTime, id: sampleId });
    expect(decodeAuditCursor(cursor)).toEqual({ createdAt: sampleTime, id: sampleId });

    const withOrg = Buffer.from(
      JSON.stringify({
        createdAt: sampleTime,
        id: sampleId,
        organizationId: "01890000-0000-7000-8000-000000000099",
      }),
      "utf8",
    ).toString("base64url");
    expect(decodeAuditCursor(withOrg)).toBeNull();

    const badId = Buffer.from(JSON.stringify({ createdAt: sampleTime, id: "not-a-uuid" }), "utf8").toString(
      "base64url",
    );
    expect(decodeAuditCursor(badId)).toBeNull();
    expect(decodeAuditCursor("not-valid-base64url!")).toBeNull();
    expect(decodeAuditCursor("")).toBeNull();
  });

  it("applies default limit=25, strips client organizationId, and validates filters", () => {
    const cursor = encodeAuditCursor({ createdAt: sampleTime, id: sampleId });
    const defaults = listAuditLogsQuerySchema.parse({
      organizationId: "01890000-0000-7000-8000-000000000099",
    });
    expect(defaults).toEqual({ limit: 25 });
    expect(defaults).not.toHaveProperty("organizationId");

    const filtered = listAuditLogsQuerySchema.parse({
      limit: "50",
      cursor,
      action: "member.role_change",
      resourceType: "membership",
      result: "success",
      from: "2026-11-27T00:00:00.000Z",
      to: "2026-11-27T23:59:59+05:00",
    });
    expect(filtered.limit).toBe(50);
    expect(filtered.action).toBe("member.role_change");
    expect(filtered.resourceType).toBe("membership");
    expect(filtered.result).toBe("success");

    const jobAuditFilter = listAuditLogsQuerySchema.parse({
      action: "scorecard.upsert",
      resourceType: "scorecard",
    });
    expect(jobAuditFilter.action).toBe("scorecard.upsert");
    expect(jobAuditFilter.resourceType).toBe("scorecard");
  });

  it("rejects out-of-range limits, invalid enums, bad timestamps, inverted ranges, and bad cursors", () => {
    for (const bad of [
      { limit: "0" },
      { limit: "101" },
      { limit: "-5" },
      { limit: "1.5" },
      { limit: "" },
      { limit: "abc" },
      { cursor: "invalid-cursor" },
      { action: "unknown.action" },
      { resourceType: "secret" },
      { result: "ok" },
      { from: "not-a-date" },
      { to: "2026-99-99" },
      { from: "2026-11-28T00:00:00.000Z", to: "2026-11-27T00:00:00.000Z" },
    ]) {
      expect(listAuditLogsQuerySchema.safeParse(bad).success).toBe(false);
    }
  });

  it("enforces data minimization on audit log list responses", () => {
    expect(auditLogListResponseSchema.parse({ items: [], nextCursor: null })).toEqual({
      items: [],
      nextCursor: null,
    });

    const item = {
      id: sampleId,
      action: "invitation.revoke" as const,
      resourceType: "invitation" as const,
      resourceId: "01890000-0000-7000-8000-000000000077",
      result: "success" as const,
      metadata: { role: "RECRUITER" },
      createdAt: sampleTime,
    };
    expect(auditLogListResponseSchema.parse({ items: [item], nextCursor: "abc" }).items).toHaveLength(1);
    expect(
      auditLogListResponseSchema.safeParse({
        items: [{ ...item, organizationId: sampleId }],
        nextCursor: null,
      }).success,
    ).toBe(false);
  });
});
