import { permissionScope, type Permission, type PermissionScope } from "@hrlodex/contracts";
import type { AuthContext } from "../common/http.js";

export interface AccessPolicy {
  isPublic?: boolean;
  userScoped?: boolean;
  permission?: Permission;
  /** The endpoint filters by job assignment, so "assigned"-scope roles may use it. */
  allowsAssignedScope?: boolean;
}

export type AccessDecision =
  | "allow"
  | "deny:no-policy"
  | "deny:unauthenticated"
  | "deny:no-organization"
  | "deny:permission"
  | "deny:scope";

export interface AccessResult {
  decision: AccessDecision;
  /** For permission endpoints that allow access: the caller's scope, which the service must apply. */
  scope?: PermissionScope;
}

/**
 * Pure access decision (unit-tested without Nest). Order matters:
 * an endpoint with no policy is refused even for an OWNER, and an "assigned"-scope role is
 * refused on endpoints that do not declare assignment filtering (deny by default).
 */
export function decideAccess(policy: AccessPolicy, auth: AuthContext | undefined): AccessResult {
  if (policy.isPublic) {
    return { decision: "allow" };
  }
  if (!policy.permission && !policy.userScoped) {
    return { decision: "deny:no-policy" };
  }
  if (!auth) {
    return { decision: "deny:unauthenticated" };
  }
  if (!policy.permission) {
    return { decision: "allow" };
  }
  if (!auth.organizationId || !auth.role) {
    return { decision: "deny:no-organization" };
  }
  const scope = permissionScope(auth.role, policy.permission);
  if (scope === null) {
    return { decision: "deny:permission" };
  }
  if (scope === "assigned" && !policy.allowsAssignedScope) {
    return { decision: "deny:scope" };
  }
  return { decision: "allow", scope };
}
