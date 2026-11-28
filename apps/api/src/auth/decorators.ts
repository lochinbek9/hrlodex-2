import { createParamDecorator, type ExecutionContext, ForbiddenException, SetMetadata } from "@nestjs/common";
import type { Permission } from "@hrlodex/contracts";
import type { AuthContext, CandidateAuthContext, HttpRequest } from "../common/http.js";

export const IS_PUBLIC = "hrlodex:isPublic";
export const USER_SCOPED = "hrlodex:userScoped";
export const CANDIDATE_INTERVIEW = "hrlodex:candidateInterview";
export const REQUIRED_PERMISSION = "hrlodex:permission";

/**
 * Every endpoint must carry exactly one access policy; PermissionGuard refuses (403) any
 * endpoint without one (deny by default), and rbac-invitations.int.test.ts checks every route has one.
 */

/** No session needed (health, register, login, logout, token claim). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);

/** Needs an HR session but no organization permission: the user's own data (me, own memberships). */
export const UserScoped = (): MethodDecorator & ClassDecorator => SetMetadata(USER_SCOPED, true);

/** Needs a candidate session scoped strictly to a single interview (`hrlodex_candidate_session`). */
export const CandidateInterview = (): MethodDecorator & ClassDecorator => SetMetadata(CANDIDATE_INTERVIEW, true);

export interface RequiredPermission {
  permission: Permission;
  /** Set only when the handler filters by job assignment using request.accessScope. */
  assignedScope: boolean;
}

/**
 * Needs an HR session, an active organization and this permission for the member's role.
 * Roles holding the permission only for assigned jobs (HIRING_MANAGER) are refused unless
 * `{ assignedScope: true }` is passed, which promises the handler applies `accessScope`.
 */
export const RequirePermission = (
  permission: Permission,
  options: { assignedScope?: boolean } = {},
): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_PERMISSION, { permission, assignedScope: options.assignedScope === true } satisfies RequiredPermission);

/** The authenticated HR identity. Only usable on HR endpoints behind AuthGuard. */
export const CurrentAuth = createParamDecorator((_data: unknown, context: ExecutionContext): AuthContext => {
  const auth = context.switchToHttp().getRequest<HttpRequest>().auth;
  if (!auth) {
    throw new Error("CurrentAuth used on an endpoint without HR AuthGuard");
  }
  return auth;
});

/** The authenticated candidate interview identity. Only usable on `@CandidateInterview()` endpoints. */
export const CurrentCandidateAuth = createParamDecorator(
  (_data: unknown, context: ExecutionContext): CandidateAuthContext => {
    const candidateAuth = context.switchToHttp().getRequest<HttpRequest>().candidateAuth;
    if (!candidateAuth) {
      throw new Error("CurrentCandidateAuth used on an endpoint without CandidateInterview policy");
    }
    return candidateAuth;
  },
);

/** Organization context for tenant endpoints; 403 when the session has no active organization. */
export function requireOrganization(auth: AuthContext): AuthContext & { organizationId: string } {
  if (!auth.organizationId) {
    throw new ForbiddenException("No active organization");
  }
  return auth as AuthContext & { organizationId: string };
}
