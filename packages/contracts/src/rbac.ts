import { membershipRoles, type MembershipRoleName } from "./auth.js";

/**
 * Organization permissions: RBAC matrix v2, approved by the Product Owner on 2026-11-19.
 * A permission not listed for a role is denied (deny by default).
 *
 * Scope:
 * - "all": every record of the organization.
 * - "assigned": only jobs the member is assigned to, and their applications, candidates,
 *   interviews, notes and reports. A candidate who applied only to unassigned jobs is invisible (404).
 *
 * Change it here only, together with the snapshot in rbac.test.ts; guards and UI read this table.
 */
export const permissions = [
  "org.read",
  "org.settings.manage",
  "members.read",
  "members.invite",
  "members.manage",
  "audit.read",
  "jobs.read",
  "jobs.write",
  "jobs.assign",
  "candidates.read",
  "candidates.write",
  "applications.read",
  "applications.move",
  "applications.decide",
  "notes.write",
  "interviews.read",
  "interviews.schedule",
  "interviews.conduct",
  "scorecards.submit",
  "reports.read",
] as const;
export type Permission = (typeof permissions)[number];

export type PermissionScope = "all" | "assigned";

type Grants = Readonly<Partial<Record<Permission, PermissionScope>>>;

function grantAll(list: readonly Permission[]): Grants {
  return Object.fromEntries(list.map((p) => [p, "all"]));
}

/** Recruitment work shared by OWNER, HR_MANAGER and RECRUITER across the whole organization. */
const RECRUITING: readonly Permission[] = [
  "org.read",
  "members.read",
  "jobs.read",
  "jobs.write",
  "jobs.assign",
  "candidates.read",
  "candidates.write",
  "applications.read",
  "applications.move",
  "applications.decide",
  "notes.write",
  "interviews.read",
  "interviews.schedule",
  "interviews.conduct",
  "scorecards.submit",
  "reports.read",
];

export const rolePermissions: Readonly<Record<MembershipRoleName, Grants>> = {
  OWNER: grantAll(permissions),
  HR_MANAGER: grantAll([...RECRUITING, "members.invite"]),
  RECRUITER: grantAll(RECRUITING),
  // Assigned jobs only. No organization settings, members, roles or audit log.
  HIRING_MANAGER: {
    "org.read": "all",
    "jobs.read": "assigned",
    "candidates.read": "assigned",
    "applications.read": "assigned",
    "notes.write": "assigned",
    "interviews.read": "assigned",
    "interviews.conduct": "assigned",
    "scorecards.submit": "assigned",
    "reports.read": "assigned",
  },
};

/** The scope a role holds for a permission, or null when it is denied. */
export function permissionScope(role: MembershipRoleName | null | undefined, permission: Permission): PermissionScope | null {
  if (!role || !membershipRoles.includes(role)) {
    return null;
  }
  return rolePermissions[role][permission] ?? null;
}

export function hasPermission(role: MembershipRoleName | null | undefined, permission: Permission): boolean {
  return permissionScope(role, permission) !== null;
}

/**
 * Which roles a member may hand out in an invitation (or later, a role change).
 * Nobody can grant a role above their own; only an OWNER can create another OWNER or HR_MANAGER.
 */
const assignable: Readonly<Record<MembershipRoleName, readonly MembershipRoleName[]>> = {
  OWNER: ["OWNER", "HR_MANAGER", "RECRUITER", "HIRING_MANAGER"],
  HR_MANAGER: ["RECRUITER", "HIRING_MANAGER"],
  RECRUITER: [],
  HIRING_MANAGER: [],
};

export function canAssignRole(actor: MembershipRoleName | null | undefined, target: MembershipRoleName): boolean {
  if (!actor || !membershipRoles.includes(actor)) {
    return false;
  }
  return assignable[actor].includes(target);
}
