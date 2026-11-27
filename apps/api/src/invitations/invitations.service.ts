import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  type AcceptInvitationRequest,
  type ApiEnv,
  type CreateInvitationRequest,
  type InvitationPreview,
  type MeResponse,
  type CreateInvitationResponse,
  type InvitationSummary,
  canAssignRole,
} from "@hrlodex/contracts";
import { type PrismaClient, uuidv7, withInvitationTokenContext, withTenantContext } from "@hrlodex/db";
import { AuditService } from "../audit/audit.service.js";
import { AuthService } from "../auth/auth.service.js";
import { hashPassword } from "../auth/passwords.js";
import { RateLimiter } from "../auth/rate-limiter.js";
import { generateSessionToken, hashSessionToken } from "../auth/session-token.js";
import type { AuthContext } from "../common/http.js";
import { API_ENV } from "../config/env.js";
import { PRISMA } from "../database/database.module.js";

export const INVITATION_TTL_DAYS = 7;
const ONE_DAY = 24 * 60 * 60;
const FIFTEEN_MINUTES = 15 * 60;

/** One answer for unknown, expired, accepted, revoked and race-lost tokens: no oracle. */
const INVALID_INVITATION = "Invitation is invalid or has expired";

function invalidInvitation(): BadRequestException {
  return new BadRequestException(INVALID_INVITATION);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

interface UsableInvitation {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  role: InvitationSummary["role"];
}

export interface AcceptResult {
  me: MeResponse;
  /** Set when a new account was created: the controller sets it as the session cookie. */
  newSessionToken?: string;
}

type OrgAuth = AuthContext & { organizationId: string };

function summary(row: { id: string; email: string; role: InvitationSummary["role"]; expiresAt: Date; createdAt: Date }): InvitationSummary {
  return { id: row.id, email: row.email, role: row.role, expiresAt: row.expiresAt.toISOString(), createdAt: row.createdAt.toISOString() };
}

@Injectable()
export class InvitationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly rateLimiter: RateLimiter,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  /**
   * Creates a one-time invitation in the session's organization. The token (256-bit random) is
   * returned once inside `inviteUrl`; only its SHA-256 is stored. Accepting it is B1.5b.
   */
  async create(auth: OrgAuth, input: CreateInvitationRequest): Promise<CreateInvitationResponse> {
    if (!canAssignRole(auth.role, input.role)) {
      throw new ForbiddenException("You cannot invite with this role");
    }
    await this.rateLimiter.consume([{ name: "invite:org", subject: auth.organizationId, limit: 50, windowSeconds: ONE_DAY }]);

    const token = generateSessionToken();
    const { organizationId } = auth;
    const created = await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const existingUser = await tx.user.findUnique({ where: { email: input.email }, select: { id: true } });
      if (existingUser) {
        const member = await tx.membership.findFirst({ where: { organizationId, userId: existingUser.id }, select: { id: true } });
        if (member) {
          throw new ConflictException("This person is already a member");
        }
      }
      const pending = await tx.invitation.findFirst({
        where: { organizationId, email: input.email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      if (pending) {
        throw new ConflictException("A pending invitation for this email already exists");
      }
      const invitation = await tx.invitation.create({
        data: {
          organizationId,
          email: input.email,
          role: input.role,
          tokenHash: hashSessionToken(token),
          expiresAt: new Date(Date.now() + INVITATION_TTL_DAYS * ONE_DAY * 1000),
          invitedById: auth.userId,
        },
      });
      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "invitation.create",
        resourceType: "invitation",
        resourceId: invitation.id,
        result: "success",
        // The invitee's email is personal data; the role is enough for the audit trail.
        metadata: { role: input.role },
      });
      return invitation;
    });

    // Token in the URL fragment: browsers do not send it to servers or log it in Referer.
    const inviteUrl = `${new URL(this.env.HR_WEB_ORIGIN).origin}/invite#token=${token}`;
    return { invitation: summary(created), inviteUrl };
  }

  /** Pending (not accepted, not expired) invitations of the session's organization. */
  async listPending(auth: OrgAuth): Promise<InvitationSummary[]> {
    const rows = await withTenantContext(this.prisma, { organizationId: auth.organizationId, userId: auth.userId }, (tx) =>
      tx.invitation.findMany({
        where: { organizationId: auth.organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      }),
    );
    return rows.map(summary);
  }

  /**
   * Revokes a pending invitation in the session's active organization. Foreign-tenant and missing
   * IDs both answer 404; role hierarchy (`canAssignRole`) prevents HR_MANAGER from revoking OWNER
   * or HR_MANAGER invitations; non-pending invitations (accepted, already revoked, or expired)
   * answer 409 via a conditional UPDATE that serializes cleanly against concurrent `accept`.
   */
  async revoke(auth: OrgAuth, invitationId: string): Promise<void> {
    const { organizationId } = auth;
    await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const invitation = await tx.invitation.findFirst({
        where: { id: invitationId, organizationId },
        select: { id: true, role: true },
      });
      if (!invitation) {
        throw new NotFoundException("Invitation not found");
      }
      if (!canAssignRole(auth.role, invitation.role)) {
        throw new ForbiddenException("You cannot revoke an invitation with this role");
      }

      const now = new Date();
      const revoked = await tx.invitation.updateMany({
        where: {
          id: invitation.id,
          organizationId,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { revokedAt: now },
      });
      if (revoked.count !== 1) {
        throw new ConflictException("Invitation is no longer pending");
      }

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "invitation.revoke",
        resourceType: "invitation",
        resourceId: invitation.id,
        result: "success",
        // Mirror invitation.create: keep invitee email and tokens out of the audit log.
        metadata: { role: invitation.role },
      });
    });
  }

  /**
   * Looks the invitation up with the token context only (RLS invitation_by_token): no organization
   * context, no write. Any unusable state answers the same 400.
   */
  private async findUsable(token: string): Promise<UsableInvitation> {
    const tokenHash = hashSessionToken(token);
    const row = await withInvitationTokenContext(this.prisma, tokenHash, (tx) =>
      tx.invitation.findFirst({
        // RLS already limits rows to this hash; the explicit filter is defence in depth.
        where: { tokenHash },
        select: {
          id: true,
          organizationId: true,
          email: true,
          role: true,
          expiresAt: true,
          acceptedAt: true,
          revokedAt: true,
          organization: { select: { name: true, isActive: true } },
        },
      }),
    );
    if (!row || row.acceptedAt || row.revokedAt || row.expiresAt <= new Date() || !row.organization.isActive) {
      throw invalidInvitation();
    }
    return { id: row.id, organizationId: row.organizationId, organizationName: row.organization.name, email: row.email, role: row.role };
  }

  private async limit(ip: string): Promise<void> {
    await this.rateLimiter.consume([{ name: "invite-accept:ip", subject: ip, limit: 30, windowSeconds: FIFTEEN_MINUTES }]);
  }

  async preview(token: string, session: AuthContext | null, ip: string): Promise<InvitationPreview> {
    await this.limit(ip);
    const invitation = await this.findUsable(token);
    let account: InvitationPreview["account"];
    if (session) {
      const user = await this.prisma.user.findUnique({ where: { id: session.userId }, select: { email: true } });
      account = user?.email === invitation.email ? "signed_in" : "signed_in_other";
    } else {
      const existing = await this.prisma.user.findUnique({ where: { email: invitation.email }, select: { id: true } });
      account = existing ? "existing" : "new";
    }
    return { organizationName: invitation.organizationName, email: invitation.email, role: invitation.role, account };
  }

  /**
   * Accepts an invitation. Rules:
   * - signed in with the invited email: join; signed in with another email: 403;
   * - not signed in and an account with the invited email exists: 401, log in first
   *   (an invitation never sets the password of an existing account);
   * - no account: fullName and password create one, with the invited email.
   * The claim (accepted_at), the account, the membership and the audit row commit together; the
   * claim is a conditional UPDATE, so of concurrent requests exactly one wins.
   */
  async accept(input: AcceptInvitationRequest, session: AuthContext | null, ip: string): Promise<AcceptResult> {
    await this.limit(ip);
    const invitation = await this.findUsable(input.token);

    let userId: string;
    let createUser: { fullName: string; passwordHash: string } | null = null;
    if (session) {
      const user = await this.prisma.user.findUnique({ where: { id: session.userId }, select: { email: true } });
      if (user?.email !== invitation.email) {
        throw new ForbiddenException("This invitation is for a different email");
      }
      userId = session.userId;
    } else {
      const existing = await this.prisma.user.findUnique({ where: { email: invitation.email }, select: { id: true } });
      if (existing) {
        throw new UnauthorizedException({ statusCode: 401, message: "Log in to accept this invitation", code: "login_required" });
      }
      if (!input.fullName || !input.password) {
        throw new BadRequestException({
          statusCode: 400,
          message: "Validation failed",
          issues: [
            ...(input.fullName ? [] : [{ path: "fullName", message: "required" }]),
            ...(input.password ? [] : [{ path: "password", message: "required" }]),
          ],
        });
      }
      userId = uuidv7();
      createUser = { fullName: input.fullName, passwordHash: await hashPassword(input.password) };
    }

    const { organizationId } = invitation;
    try {
      await withTenantContext(this.prisma, { organizationId, userId }, async (tx) => {
        const claimed = await tx.invitation.updateMany({
          where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
          data: { acceptedAt: new Date() },
        });
        if (claimed.count !== 1) {
          throw invalidInvitation();
        }
        if (createUser) {
          await tx.user.create({ data: { id: userId, email: invitation.email, ...createUser } });
        }
        await tx.membership.create({ data: { organizationId, userId, role: invitation.role } });
        await this.audit.record(tx, {
          organizationId,
          actorUserId: userId,
          action: "invitation.accept",
          resourceType: "invitation",
          resourceId: invitation.id,
          result: "success",
          metadata: { role: invitation.role, newAccount: createUser !== null },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Either the person became a member meanwhile, or an account with this email was just created.
        throw new ConflictException("Already a member, or an account with this email now exists; log in and try again");
      }
      throw error;
    }

    if (session) {
      await this.auth.setActiveOrganization(session.sessionId, organizationId);
      return { me: await this.auth.me({ ...session, organizationId, role: invitation.role }) };
    }
    const issued = await this.auth.issueSession(userId, organizationId);
    return { me: issued.me, newSessionToken: issued.token };
  }
}
