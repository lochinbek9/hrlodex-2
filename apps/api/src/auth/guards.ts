import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { ApiEnv } from "@hrlodex/contracts";
import { headerValue, type HttpRequest } from "../common/http.js";
import { API_ENV } from "../config/env.js";
import { AuthService } from "./auth.service.js";
import { decideAccess } from "./access-policy.js";
import {
  CANDIDATE_INTERVIEW,
  IS_PUBLIC,
  REQUIRED_PERMISSION,
  type RequiredPermission,
  USER_SCOPED,
} from "./decorators.js";
import { CANDIDATE_SESSION_COOKIE, HR_SESSION_COOKIE, readCookie } from "./session-token.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence in depth (cookies are already SameSite=Lax): a state-changing request that comes
 * from a browser must come from one of our own frontends.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly allowed: Set<string>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.allowed = new Set([new URL(env.HR_WEB_ORIGIN).origin, new URL(env.CANDIDATE_WEB_ORIGIN).origin]);
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    if (SAFE_METHODS.has(request.method.toUpperCase())) {
      return true;
    }
    const origin = headerValue(request, "origin");
    if (origin !== undefined) {
      if (!this.allowed.has(origin)) {
        throw new ForbiddenException("Origin not allowed");
      }
      return true;
    }
    // No Origin header: non-browser client, unless the browser marks the request as cross-site.
    if (headerValue(request, "sec-fetch-site") === "cross-site") {
      throw new ForbiddenException("Origin not allowed");
    }
    return true;
  }
}

/**
 * Resolves the appropriate session audience (`hrlodex_hr_session` on HR endpoints,
 * `hrlodex_candidate_session` on `@CandidateInterview()` endpoints).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets);
    if (isPublic) {
      return true;
    }
    const request = context.switchToHttp().getRequest<HttpRequest>();
    const isCandidateInterview = this.reflector.getAllAndOverride<boolean>(CANDIDATE_INTERVIEW, targets);
    if (isCandidateInterview) {
      const token = readCookie(request, CANDIDATE_SESSION_COOKIE);
      const candidateAuth = token ? await this.auth.resolveCandidateInterview(token) : null;
      if (!candidateAuth) {
        throw new UnauthorizedException("Candidate authentication required");
      }
      request.candidateAuth = candidateAuth;
      return true;
    }

    const token = readCookie(request, HR_SESSION_COOKIE);
    const auth = token ? await this.auth.resolve(token) : null;
    if (!auth) {
      throw new UnauthorizedException("Authentication required");
    }
    request.auth = auth;
    return true;
  }
}

/**
 * Runs after AuthGuard. Enforces the endpoint's access policy (@Public, @UserScoped,
 * @CandidateInterview, or @RequirePermission). No policy or conflicting policies -> 403.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger(PermissionGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const required = this.reflector.getAllAndOverride<RequiredPermission | undefined>(REQUIRED_PERMISSION, targets);
    const request = context.switchToHttp().getRequest<HttpRequest>();
    const { decision, scope } = decideAccess(
      {
        isPublic: this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets),
        userScoped: this.reflector.getAllAndOverride<boolean>(USER_SCOPED, targets),
        candidateInterview: this.reflector.getAllAndOverride<boolean>(CANDIDATE_INTERVIEW, targets),
        permission: required?.permission,
        allowsAssignedScope: required?.assignedScope,
      },
      request.auth,
      request.candidateAuth,
    );
    switch (decision) {
      case "allow":
        request.accessScope = scope;
        return true;
      case "deny:unauthenticated":
        throw new UnauthorizedException("Authentication required");
      case "deny:no-policy":
        this.logger.error(`Endpoint without access policy: ${context.getClass().name}.${context.getHandler().name}`);
        throw new ForbiddenException("Forbidden");
      case "deny:no-organization":
        throw new ForbiddenException("No active organization");
      case "deny:permission":
      case "deny:scope":
        throw new ForbiddenException("Forbidden");
    }
  }
}
