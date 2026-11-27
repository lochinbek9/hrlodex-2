import { z } from "zod";
import { emailSchema, membershipRoles } from "./auth.js";

export const memberIdSchema = z.uuid();

export const memberIdParamsSchema = z.object({
  id: memberIdSchema,
});
export type MemberIdParams = z.infer<typeof memberIdParamsSchema>;

export const memberSummarySchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  email: emailSchema,
  fullName: z.string().trim().min(1).max(120),
  role: z.enum(membershipRoles),
  createdAt: z.iso.datetime(),
});
export type MemberSummary = z.infer<typeof memberSummarySchema>;

export const memberListResponseSchema = z.array(memberSummarySchema);
export type MemberListResponse = z.infer<typeof memberListResponseSchema>;

export const updateMemberRoleRequestSchema = z.object({
  role: z.enum(membershipRoles),
});
export type UpdateMemberRoleRequest = z.infer<typeof updateMemberRoleRequestSchema>;
