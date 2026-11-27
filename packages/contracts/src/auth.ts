import { z } from "zod";

/** HR roles inside one organization (mirrors the MembershipRole enum in the database). */
export const membershipRoles = ["OWNER", "HR_MANAGER", "RECRUITER", "HIRING_MANAGER"] as const;
export type MembershipRoleName = (typeof membershipRoles)[number];

export const emailSchema = z.string().trim().max(254).toLowerCase().pipe(z.email());

/** Length-based policy (NIST SP 800-63B style): no composition rules, long passphrases allowed. */
export const newPasswordSchema = z.string().min(10, "must be at least 10 characters").max(128);

const displayName = z.string().trim().min(1).max(120);

export const registerRequestSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  fullName: displayName,
  organizationName: displayName,
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  // Not the new-password policy: old passwords must still be checkable. Bounded to cap hashing cost.
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const createOrganizationRequestSchema = z.object({
  name: displayName,
});
export type CreateOrganizationRequest = z.infer<typeof createOrganizationRequestSchema>;

export const switchOrganizationRequestSchema = z.object({
  organizationId: z.uuid(),
});
export type SwitchOrganizationRequest = z.infer<typeof switchOrganizationRequestSchema>;

export interface MembershipSummary {
  organizationId: string;
  organizationName: string;
  role: MembershipRoleName;
}

/** GET /auth/me, and the body returned by register, login, organization create and switch. */
export interface MeResponse {
  user: { id: string; email: string; fullName: string };
  activeOrganization: MembershipSummary | null;
  memberships: MembershipSummary[];
}

export const createInvitationRequestSchema = z.object({
  email: emailSchema,
  role: z.enum(membershipRoles),
});
export type CreateInvitationRequest = z.infer<typeof createInvitationRequestSchema>;

export const invitationIdSchema = z.uuid();

export const invitationIdParamsSchema = z.object({
  id: invitationIdSchema,
});
export type InvitationIdParams = z.infer<typeof invitationIdParamsSchema>;

/** Pending invitation as listed to members with members.invite. Never contains the token. */
export interface InvitationSummary {
  id: string;
  email: string;
  role: MembershipRoleName;
  expiresAt: string;
  createdAt: string;
}

/** POST /invitations. `inviteUrl` carries the one-time token and is shown only in this response. */
export interface CreateInvitationResponse {
  invitation: InvitationSummary;
  inviteUrl: string;
}

/** One-time invitation token as carried in the invite link fragment (256-bit, base64url). */
export const invitationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "invalid token");

export const previewInvitationRequestSchema = z.object({ token: invitationTokenSchema });
export type PreviewInvitationRequest = z.infer<typeof previewInvitationRequestSchema>;

/**
 * What the invite page needs to choose its form. `account`:
 * - "signed_in": the current session belongs to the invited email;
 * - "signed_in_other": a session exists for a different email (accepting answers 403);
 * - "existing": an account with the invited email exists; log in first;
 * - "new": no account yet; name and password create one.
 */
export interface InvitationPreview {
  organizationName: string;
  email: string;
  role: MembershipRoleName;
  account: "signed_in" | "signed_in_other" | "existing" | "new";
}

export const acceptInvitationRequestSchema = z.object({
  token: invitationTokenSchema,
  // Only for a new account; the email always comes from the invitation, never from the request.
  fullName: z.string().trim().min(1).max(120).optional(),
  password: newPasswordSchema.optional(),
});
export type AcceptInvitationRequest = z.infer<typeof acceptInvitationRequestSchema>;
