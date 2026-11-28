import type { MembershipRoleName, PermissionScope } from "@hrlodex/contracts";

/** Identity attached to a request by AuthGuard for HR endpoints. Built only from the server-side session. */
export interface AuthContext {
  sessionId: string;
  userId: string;
  /** Active organization, re-checked against Membership on every request. Null if the user has none. */
  organizationId: string | null;
  role: MembershipRoleName | null;
}

/** Identity attached to a request by AuthGuard for `@CandidateInterview()` endpoints. */
export interface CandidateAuthContext {
  sessionId: string;
  candidateAccountId: string;
  organizationId: string;
  interviewId: string;
}

/** The parts of the Express request the API relies on (keeps @types/express out of the build). */
export interface HttpRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  auth?: AuthContext;
  candidateAuth?: CandidateAuthContext;
  /** Set by PermissionGuard on permission endpoints: "assigned" means filter by job assignment. */
  accessScope?: PermissionScope;
}

export interface HttpResponse {
  status(code: number): unknown;
  setHeader(name: string, value: string | string[]): unknown;
}

export function headerValue(request: HttpRequest, name: string): string | undefined {
  const value = request.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}
