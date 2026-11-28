import { permissionScope, type Permission, type PermissionScope } from "@hrlodex/contracts";
import type { AuthContext, CandidateAuthContext } from "../common/http.js";

export interface AccessPolicy {
  isPublic?: boolean;
  userScoped?: boolean;
  candidateInterview?: boolean;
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
 * - an endpoint with zero or multiple conflicting policies is refused even for an OWNER;
 * - HR cookies never satisfy candidate-interview endpoints and candidate cookies never satisfy HR endpoints;
 * - an "assigned"-scope role is refused on endpoints that do not declare assignment filtering (deny by default).
 */
export function decideAccess(
  policy: AccessPolicy,
  auth: AuthContext | undefined,
  candidateAuth?: CandidateAuthContext | undefined,
): AccessResult {
  const activePolicies = [
    Boolean(policy.isPublic),
    Boolean(policy.userScoped),
    Boolean(policy.candidateInterview),
    policy.permission !== undefined,
  ].filter(Boolean).length;

  if (activePolicies !== 1) {
    return { decision: "deny:no-policy" };
  }
  if (policy.isPublic) {
    return { decision: "allow" };
  }
  if (policy.candidateInterview) {
    if (!candidateAuth || !candidateAuth.organizationId || !candidateAuth.interviewId) {
      return { decision: "deny:unauthenticated" };
    }
    return { decision: "allow" };
  }
  if (!auth) {
    return { decision: "deny:unauthenticated" };
  }
  if (policy.userScoped) {
    return { decision: "allow" };
  }
  if (!auth.organizationId || !auth.role) {
    return { decision: "deny:no-organization" };
  }
  const scope = permissionScope(auth.role, policy.permission!);
  if (scope === null) {
    return { decision: "deny:permission" };
  }
  if (scope === "assigned" && !policy.allowsAssignedScope) {
    return { decision: "deny:scope" };
  }
  return { decision: "allow", scope };
}
