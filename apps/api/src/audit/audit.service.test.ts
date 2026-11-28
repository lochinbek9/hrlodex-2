import type { TenantTx } from "@hrlodex/db";
import { describe, expect, it } from "vitest";
import { AuditService, sanitizeAuditMetadata } from "./audit.service.js";

describe("sanitizeAuditMetadata", () => {
  it("accepts small flat metadata", () => {
    expect(sanitizeAuditMetadata({ role: "RECRUITER", count: 1, ok: true, none: null })).toEqual({
      role: "RECRUITER",
      count: 1,
      ok: true,
      none: null,
    });
  });

  it.each([
    "password",
    "passwordHash",
    "token",
    "inviteToken",
    "secret",
    "cookie",
    "authorization",
    "sessionId",
    "email",
    "inviteeEmail",
  ])("refuses the credential- or PII-like key %s", (key) => {
    expect(() => sanitizeAuditMetadata({ [key]: "x" })).toThrow(/not allowed/);
  });

  it("refuses nested values, long strings and too many keys", () => {
    expect(() => sanitizeAuditMetadata({ nested: { a: 1 } } as never)).toThrow(/primitive/);
    expect(() => sanitizeAuditMetadata({ note: "x".repeat(201) })).toThrow(/too long/);
    expect(() => sanitizeAuditMetadata(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, i])))).toThrow(
      /too many/,
    );
  });
});

describe("AuditService", () => {
  it("writes through the caller's transaction and refuses unsafe metadata before writing", async () => {
    const rows: unknown[] = [];
    const tx = { auditLog: { create: async (args: { data: unknown }) => rows.push(args.data) } } as unknown as TenantTx;
    const service = new AuditService();
    await service.record(tx, {
      organizationId: "o",
      actorUserId: "u",
      action: "org.create",
      resourceType: "organization",
      resourceId: "o",
      result: "success",
    });
    expect(rows).toHaveLength(1);
    await service.record(tx, {
      organizationId: "o",
      actorUserId: null,
      actorCandidateAccountId: "cand-1",
      action: "interview.consent",
      resourceType: "consent",
      resourceId: "int-1",
      result: "success",
      metadata: { locale: "uz-Latn" },
    });
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      actorUserId: null,
      actorCandidateAccountId: "cand-1",
      action: "interview.consent",
    });
    await expect(
      service.record(tx, {
        organizationId: "o",
        actorUserId: "u",
        action: "invitation.create",
        resourceType: "invitation",
        result: "success",
        metadata: { token: "abc" },
      }),
    ).rejects.toThrow();
    expect(rows).toHaveLength(2);
  });
});
