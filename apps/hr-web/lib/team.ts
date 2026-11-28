import {
  canAssignRole,
  createInvitationRequestSchema,
  hasPermission,
  membershipRoles,
  updateMemberRoleRequestSchema,
  type CreateInvitationRequest,
  type InvitationSummary,
  type MeResponse,
  type MemberSummary,
  type MembershipRoleName,
  type UpdateMemberRoleRequest,
} from "@hrlodex/contracts";
import { describeApiError } from "./api-client";

export interface TeamCapabilities {
  canReadMembers: boolean;
  canManageMembers: boolean;
  canInviteMembers: boolean;
  assignableRoles: MembershipRoleName[];
}

export function getAssignableRoles(role: MembershipRoleName | null | undefined): MembershipRoleName[] {
  if (!role) {
    return [];
  }
  return membershipRoles.filter((candidate) => canAssignRole(role, candidate));
}

export function getTeamCapabilities(role: MembershipRoleName | null | undefined): TeamCapabilities {
  return {
    canReadMembers: hasPermission(role, "members.read"),
    canManageMembers: hasPermission(role, "members.manage"),
    canInviteMembers: hasPermission(role, "members.invite"),
    assignableRoles: getAssignableRoles(role),
  };
}

export type TeamPageAccess =
  | {
      kind: "allowed";
      organizationId: string;
      organizationName: string;
      role: MembershipRoleName;
      capabilities: TeamCapabilities;
    }
  | { kind: "no-organization" }
  | { kind: "forbidden"; role: MembershipRoleName };

/** Evaluates independent route-level access to /team from the authenticated /auth/me payload. */
export function resolveTeamPageAccess(me: MeResponse): TeamPageAccess {
  if (!me.activeOrganization) {
    return { kind: "no-organization" };
  }
  const { organizationId, organizationName, role } = me.activeOrganization;
  const capabilities = getTeamCapabilities(role);
  if (!capabilities.canReadMembers) {
    return { kind: "forbidden", role };
  }
  return {
    kind: "allowed",
    organizationId,
    organizationName,
    role,
    capabilities,
  };
}

export function countOrganizationOwners(members: readonly MemberSummary[]): number {
  let count = 0;
  for (const member of members) {
    if (member.role === "OWNER") {
      count += 1;
    }
  }
  return count;
}

export function isSoleOwnerMember(member: Pick<MemberSummary, "role">, ownerCount: number): boolean {
  return member.role === "OWNER" && ownerCount <= 1;
}

/**
 * Checks whether the current actor can change `member`'s role or remove `member`.
 * Uses contract `hasPermission` + `canAssignRole` + last-owner safeguard.
 */
export function canManageTargetMember(
  actorRole: MembershipRoleName | null | undefined,
  member: Pick<MemberSummary, "role">,
  ownerCount: number,
): boolean {
  if (!hasPermission(actorRole, "members.manage")) {
    return false;
  }
  if (!canAssignRole(actorRole, member.role)) {
    return false;
  }
  if (isSoleOwnerMember(member, ownerCount)) {
    return false;
  }
  return true;
}

/** Checks whether the current actor can revoke a pending invitation using contract helpers. */
export function canRevokeTargetInvitation(
  actorRole: MembershipRoleName | null | undefined,
  invitation: Pick<InvitationSummary, "role">,
): boolean {
  return hasPermission(actorRole, "members.invite") && canAssignRole(actorRole, invitation.role);
}

/** Validates and builds the PATCH /members/:id request body without `organizationId`. */
export function buildUpdateMemberRolePayload(
  actorRole: MembershipRoleName | null | undefined,
  nextRole: string,
): { ok: true; data: UpdateMemberRoleRequest } | { ok: false; message: string } {
  const parsed = updateMemberRoleRequestSchema.safeParse({ role: nextRole });
  if (!parsed.success) {
    return { ok: false, message: "Tanlangan rol noto'g'ri." };
  }
  if (!hasPermission(actorRole, "members.manage") || !canAssignRole(actorRole, parsed.data.role)) {
    return { ok: false, message: "Ushbu rolni berish uchun ruxsat yo'q." };
  }
  return { ok: true, data: parsed.data };
}

/** Validates and builds the POST /invitations request body using @hrlodex/contracts. */
export function buildCreateInvitationPayload(
  actorRole: MembershipRoleName | null | undefined,
  rawValues: { email: string; role: string },
):
  | { ok: true; data: CreateInvitationRequest }
  | { ok: false; message: string; fields: Record<string, string> } {
  const parsed = createInvitationRequestSchema.safeParse(rawValues);
  if (!parsed.success) {
    const local = describeApiError(400, {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join(".") })),
    });
    return { ok: false, message: local.message, fields: local.fields };
  }
  if (!hasPermission(actorRole, "members.invite") || !canAssignRole(actorRole, parsed.data.role)) {
    return {
      ok: false,
      message: "Ushbu rol bilan taklif yuborish uchun ruxsat yo'q.",
      fields: { role: "Ushbu rolni tanlash mumkin emas." },
    };
  }
  return { ok: true, data: parsed.data };
}
