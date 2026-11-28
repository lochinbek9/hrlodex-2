import { ConflictException, Inject, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import type {
  ApiEnv,
  LoginRequest,
  MeResponse,
  MembershipRoleName,
  MembershipSummary,
  RegisterRequest,
} from "@hrlodex/contracts";
import { type PrismaClient, type TenantTx, uuidv7, withTenantContext } from "@hrlodex/db";
import { AuditService } from "../audit/audit.service.js";
import type { AuthContext, CandidateAuthContext } from "../common/http.js";
import { API_ENV } from "../config/env.js";
import { PRISMA } from "../database/database.module.js";
import { hashPassword, verifyPassword } from "./passwords.js";
import { RateLimiter, type RateLimitRule } from "./rate-limiter.js";
import { SESSION_TTL_SECONDS, generateSessionToken, hashSessionToken } from "./session-token.js";

const FIFTEEN_MINUTES = 15 * 60;
const ONE_HOUR = 60 * 60;

export interface IssuedSession {
  token: string;
  sessionId: string;
  me: MeResponse;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly rateLimiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  get secureCookies(): boolean {
    return this.env.NODE_ENV === "production";
  }

  /** Self-service HR sign-up: creates the user, their organization and the OWNER membership in one transaction. */
  async register(input: RegisterRequest, ip: string): Promise<IssuedSession> {
    await this.rateLimiter.consume([{ name: "register:ip", subject: ip, limit: 10, windowSeconds: ONE_HOUR }]);

    const passwordHash = await hashPassword(input.password);
    const userId = uuidv7();
    const organizationId = uuidv7();
    try {
      await withTenantContext(this.prisma, { organizationId, userId }, async (tx) => {
        await tx.user.create({ data: { id: userId, email: input.email, fullName: input.fullName, passwordHash } });
        await tx.organization.create({ data: { id: organizationId, name: input.organizationName } });
        await tx.membership.create({ data: { organizationId, userId, role: "OWNER" } });
        await this.audit.record(tx, {
          organizationId,
          actorUserId: userId,
          action: "auth.register",
          resourceType: "user",
          resourceId: userId,
          result: "success",
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException("This email is already registered");
      }
      throw error;
    }
    return this.issueSession(userId, organizationId);
  }

  async login(input: LoginRequest, ip: string): Promise<IssuedSession> {
    const emailRule: RateLimitRule = { name: "login:email", subject: input.email, limit: 5, windowSeconds: FIFTEEN_MINUTES };
    await this.rateLimiter.consume([
      emailRule,
      { name: "login:ip", subject: ip, limit: 50, windowSeconds: FIFTEEN_MINUTES },
    ]);

    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    const passwordOk = await verifyPassword(user?.passwordHash, input.password);
    if (!user || !user.isActive || !passwordOk) {
      // One message for unknown email, wrong password and disabled account.
      throw new UnauthorizedException("Invalid email or password");
    }
    await this.rateLimiter.reset([emailRule]);

    const first = await withTenantContext(this.prisma, { organizationId: null, userId: user.id }, (tx) =>
      tx.membership.findFirst({
        where: { userId: user.id, organization: { isActive: true } },
        orderBy: { createdAt: "asc" },
        select: { organizationId: true },
      }),
    );
    const organizationId = first?.organizationId ?? null;
    // Audit rows need an organization; a login without one (no memberships) is not recorded.
    // Failed logins have no trustworthy organization either and are only rate-limited.
    if (!organizationId) {
      return this.issueSession(user.id, null);
    }

    const token = generateSessionToken();
    const session = await withTenantContext(this.prisma, { organizationId, userId: user.id }, async (tx) => {
      const created = await tx.session.create({
        data: {
          audience: "HR",
          userId: user.id,
          activeOrganizationId: organizationId,
          tokenHash: hashSessionToken(token),
          expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000),
        },
        select: { id: true },
      });
      await this.audit.record(tx, {
        organizationId,
        actorUserId: user.id,
        action: "auth.login",
        resourceType: "session",
        resourceId: created.id,
        result: "success",
      });
      return created;
    });
    const me = await this.me({ sessionId: session.id, userId: user.id, organizationId, role: null });
    return { token, sessionId: session.id, me };
  }

  /** Makes `organizationId` the active organization of an existing session (membership already checked). */
  async setActiveOrganization(sessionId: string, organizationId: string): Promise<void> {
    await this.prisma.session.update({ where: { id: sessionId }, data: { activeOrganizationId: organizationId } });
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) {
      return;
    }
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: {
        id: true,
        audience: true,
        userId: true,
        expiresAt: true,
        revokedAt: true,
        activeOrganizationId: true,
        user: { select: { isActive: true } },
      },
    });
    if (!session || session.audience !== "HR" || session.revokedAt !== null) {
      return;
    }

    const now = new Date();
    const { activeOrganizationId: organizationId, userId } = session;
    if (!organizationId || !userId || session.expiresAt <= now || !session.user?.isActive) {
      await this.prisma.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: now },
      });
      return;
    }

    await withTenantContext(this.prisma, { organizationId, userId }, async (tx) => {
      const claimed = await tx.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: now },
      });
      if (claimed.count !== 1 || session.expiresAt <= new Date()) {
        return;
      }
      const validMembership = await tx.membership.findFirst({
        where: { organizationId, userId, organization: { isActive: true } },
        select: { id: true },
      });
      if (!validMembership) {
        return;
      }
      await this.audit.record(tx, {
        organizationId,
        actorUserId: userId,
        action: "auth.logout",
        resourceType: "session",
        resourceId: session.id,
        result: "success",
      });
    });
  }

  /** Resolves a cookie token to an AuthContext, or null if the session is missing, expired, revoked or not HR. */
  async resolve(token: string): Promise<AuthContext | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: {
        id: true,
        audience: true,
        expiresAt: true,
        revokedAt: true,
        activeOrganizationId: true,
        user: { select: { id: true, isActive: true } },
      },
    });
    if (
      !session ||
      session.audience !== "HR" ||
      session.revokedAt !== null ||
      session.expiresAt <= new Date() ||
      !session.user?.isActive
    ) {
      return null;
    }

    const userId = session.user.id;
    let organizationId = session.activeOrganizationId;
    let role: MembershipRoleName | null = null;
    if (organizationId) {
      const activeId = organizationId;
      const membership = await withTenantContext(this.prisma, { organizationId: activeId, userId }, (tx) =>
        tx.membership.findFirst({
          where: { organizationId: activeId, userId, organization: { isActive: true } },
          select: { role: true },
        }),
      );
      if (membership) {
        role = membership.role;
      } else {
        // Membership removed or organization disabled since login: drop the stale context.
        organizationId = null;
        await this.prisma.session.update({ where: { id: session.id }, data: { activeOrganizationId: null } });
      }
    }
    return { sessionId: session.id, userId, organizationId, role };
  }

  async me(auth: AuthContext): Promise<MeResponse> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: { id: true, email: true, fullName: true },
    });
    const memberships = await withTenantContext(this.prisma, { organizationId: null, userId: auth.userId }, (tx) =>
      this.listMemberships(tx, auth.userId),
    );
    return {
      user,
      activeOrganization: memberships.find((m) => m.organizationId === auth.organizationId) ?? null,
      memberships,
    };
  }

  /** Creates an organization owned by the current user and makes it the session's active organization. */
  async createOrganization(auth: AuthContext, name: string): Promise<MeResponse> {
    const organizationId = uuidv7();
    await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      await tx.organization.create({ data: { id: organizationId, name } });
      await tx.membership.create({ data: { organizationId, userId: auth.userId, role: "OWNER" } });
      await tx.session.update({ where: { id: auth.sessionId }, data: { activeOrganizationId: organizationId } });
      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "org.create",
        resourceType: "organization",
        resourceId: organizationId,
        result: "success",
      });
    });
    return this.me({ ...auth, organizationId, role: "OWNER" });
  }

  /** Switches the active organization. Another organization's id looks exactly like a missing one (404). */
  async switchOrganization(auth: AuthContext, organizationId: string): Promise<MeResponse> {
    const membership = await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const found = await tx.membership.findFirst({
        where: { organizationId, userId: auth.userId, organization: { isActive: true } },
        select: { role: true },
      });
      if (!found) {
        return null;
      }
      if (auth.organizationId !== organizationId) {
        await tx.session.update({ where: { id: auth.sessionId }, data: { activeOrganizationId: organizationId } });
        // Recorded in the target organization only; a failed switch has no organization to record in.
        await this.audit.record(tx, {
          organizationId,
          actorUserId: auth.userId,
          action: "org.switch",
          resourceType: "organization",
          resourceId: organizationId,
          result: "success",
          metadata: { fromOrganizationId: auth.organizationId },
        });
      }
      return found;
    });
    if (!membership) {
      throw new NotFoundException("Organization not found");
    }
    return this.me({ ...auth, organizationId, role: membership.role });
  }

  private async listMemberships(tx: TenantTx, userId: string): Promise<MembershipSummary[]> {
    const rows = await tx.membership.findMany({
      where: { userId, organization: { isActive: true } },
      orderBy: { createdAt: "asc" },
      select: { role: true, organization: { select: { id: true, name: true } } },
    });
    return rows.map((row) => ({ organizationId: row.organization.id, organizationName: row.organization.name, role: row.role }));
  }

  /** New HR session (always a fresh token) with the given active organization. */
  async issueSession(userId: string, organizationId: string | null): Promise<IssuedSession> {
    const token = generateSessionToken();
    const session = await this.prisma.session.create({
      data: {
        audience: "HR",
        userId,
        activeOrganizationId: organizationId,
        tokenHash: hashSessionToken(token),
        expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000),
      },
      select: { id: true },
    });
    const me = await this.me({ sessionId: session.id, userId, organizationId, role: null });
    return { token, sessionId: session.id, me };
  }

  /**
   * Resolves a `hrlodex_candidate_session` cookie token to its single-interview context.
   * Never resolves HR sessions, revoked/expired sessions, or inactive candidate/org rows.
   */
  async resolveCandidateInterview(token: string): Promise<CandidateAuthContext | null> {
    const row = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: {
        id: true,
        audience: true,
        revokedAt: true,
        expiresAt: true,
        candidateAccountId: true,
        scopedOrganizationId: true,
        scopedInterviewId: true,
        candidateAccount: { select: { isActive: true } },
        scopedOrganization: { select: { isActive: true } },
      },
    });
    if (
      !row ||
      row.audience !== "CANDIDATE" ||
      row.revokedAt !== null ||
      row.expiresAt <= new Date() ||
      !row.candidateAccountId ||
      !row.scopedOrganizationId ||
      !row.scopedInterviewId ||
      !row.candidateAccount?.isActive ||
      !row.scopedOrganization?.isActive
    ) {
      return null;
    }
    return {
      sessionId: row.id,
      candidateAccountId: row.candidateAccountId,
      organizationId: row.scopedOrganizationId,
      interviewId: row.scopedInterviewId,
    };
  }
}
