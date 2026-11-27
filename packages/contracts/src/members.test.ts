import { describe, expect, it } from "vitest";
import {
  memberIdParamsSchema,
  memberListResponseSchema,
  memberSummarySchema,
  updateMemberRoleRequestSchema,
} from "./members.js";

const sampleMember = {
  id: "01890000-0000-7000-8000-000000000001",
  userId: "01890000-0000-7000-8000-000000000002",
  email: "member@example.test",
  fullName: "Dilshod Karimov",
  role: "RECRUITER" as const,
  createdAt: "2026-11-27T12:00:00.000Z",
};

describe("members contracts", () => {
  it("validates member route params as UUID", () => {
    expect(memberIdParamsSchema.parse({ id: sampleMember.id })).toEqual({ id: sampleMember.id });
    expect(memberIdParamsSchema.safeParse({ id: "not-a-uuid" }).success).toBe(false);
    expect(memberIdParamsSchema.safeParse({ id: "1 OR 1=1" }).success).toBe(false);
  });

  it("validates member summary and member list responses", () => {
    expect(memberSummarySchema.parse(sampleMember)).toEqual(sampleMember);
    expect(memberListResponseSchema.parse([sampleMember])).toHaveLength(1);
  });

  it("validates allowed roles and strips client-supplied organizationId on role updates", () => {
    const parsed = updateMemberRoleRequestSchema.parse({
      role: "HR_MANAGER",
      organizationId: "01890000-0000-7000-8000-000000000099",
    });
    expect(parsed).toEqual({ role: "HR_MANAGER" });
    expect(parsed).not.toHaveProperty("organizationId");
    expect(updateMemberRoleRequestSchema.safeParse({ role: "ADMIN" }).success).toBe(false);
    expect(updateMemberRoleRequestSchema.safeParse({}).success).toBe(false);
  });
});
