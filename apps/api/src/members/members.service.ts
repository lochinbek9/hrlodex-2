import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  canAssignRole,
  type MemberListResponse,
  type MemberSummary,
  type MembershipRoleName,
  type UpdateMemberRoleRequest,
} from "@hrlodex/contracts";
import { type PrismaClient, type TenantTx, withTenantContext } from "@hrlodex/db";
import { AuditService } from "../audit/audit.service.js";
import type { AuthContext } from "../common/http.js";
import { PRISMA } from "../database/database.module.js";

type OrgAuth = AuthContext & { organizationId: string };

interface MemberRow {
  id: string;
  userId: string;
  role: MembershipRoleName;
  createdAt: Date;
  user: {
    email: string;
    fullName: string;
  };
}

function toSummary(row: MemberRow): MemberSummary {
  return {
    id: row.id,
    userId: row.userId,
    email: row.user.email,
    fullName: row.user.fullName,
    role: row.role,
    createdAt: row.createdAt.toISOString(),
  };
}

const MEMBER_SELECT = {
  id: true,
  userId: true,
  role: true,
  createdAt: true,
  user: {
    select: {
      email: true,
      fullName: true,
    },
  },
} as const;

const LAST_OWNER_MESSAGE = "Organization must retain at least one owner";

@Injectable()
export class MembersService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  /** Lists all members of the caller's active organization. */
  async list(auth: OrgAuth): Promise<MemberListResponse> {
    const rows = await withTenantContext(
      this.prisma,
      { organizationId: auth.organizationId, userId: auth.userId },
      (tx) =>
        tx.membership.findMany({
          where: { organizationId: auth.organizationId },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: MEMBER_SELECT,
        }),
    );
    return rows.map(toSummary);
  }

  /**
   * Locks all current OWNER memberships of the organization (plus the target membership row)
   * in deterministic `id ASC` order so concurrent owner demotions/removals serialize without
   * deadlocking. Must be called inside `withTenantContext`.
   */
  private async lockOwnersAndTarget(tx: TenantTx, organizationId: string, memberId: string): Promise<void> {
    await tx.$queryRaw<{ id: string }[]>`
      SELECT "id"
      FROM "memberships"
      WHERE "organization_id" = ${organizationId}::uuid
        AND ("role" = 'OWNER'::"MembershipRole" OR "id" = ${memberId}::uuid)
      ORDER BY "id" ASC
      FOR UPDATE
    `;
  }

  /** Updates a member's role inside the active organization while enforcing role hierarchy and last-owner protection. */
  async updateRole(auth: OrgAuth, memberId: string, input: UpdateMemberRoleRequest): Promise<MemberSummary> {
    if (!canAssignRole(auth.role, input.role)) {
      throw new ForbiddenException("You cannot assign this role");
    }

    const { organizationId } = auth;
    return withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      await this.lockOwnersAndTarget(tx, organizationId, memberId);

      const target = await tx.membership.findFirst({
        where: { id: memberId, organizationId },
        select: MEMBER_SELECT,
      });
      if (!target) {
        throw new NotFoundException("Member not found");
      }

      if (!canAssignRole(auth.role, target.role)) {
        throw new ForbiddenException("You cannot modify a member with this role");
      }

      if (target.role === input.role) {
        return toSummary(target);
      }

      if (target.role === "OWNER" && input.role !== "OWNER") {
        const ownerCount = await tx.membership.count({
          where: { organizationId, role: "OWNER" },
        });
        if (ownerCount <= 1) {
          throw new ConflictException(LAST_OWNER_MESSAGE);
        }
      }

      const updated = await tx.membership.update({
        where: { id: target.id },
        data: { role: input.role },
        select: MEMBER_SELECT,
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "member.role_change",
        resourceType: "membership",
        resourceId: target.id,
        result: "success",
        metadata: {
          targetUserId: target.userId,
          previousRole: target.role,
          newRole: input.role,
        },
      });

      return toSummary(updated);
    });
  }

  /**
   * Removes a member from the active organization, enforces last-owner protection, and clears
   * `activeOrganizationId` on any active sessions pointing at this organization while preserving
   * sessions/memberships in other organizations.
   */
  async remove(auth: OrgAuth, memberId: string): Promise<void> {
    const { organizationId } = auth;
    await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      await this.lockOwnersAndTarget(tx, organizationId, memberId);

      const target = await tx.membership.findFirst({
        where: { id: memberId, organizationId },
        select: { id: true, userId: true, role: true },
      });
      if (!target) {
        throw new NotFoundException("Member not found");
      }

      if (!canAssignRole(auth.role, target.role)) {
        throw new ForbiddenException("You cannot remove a member with this role");
      }

      if (target.role === "OWNER") {
        const ownerCount = await tx.membership.count({
          where: { organizationId, role: "OWNER" },
        });
        if (ownerCount <= 1) {
          throw new ConflictException(LAST_OWNER_MESSAGE);
        }
      }

      await tx.membership.delete({
        where: { id: target.id },
      });

      await tx.session.updateMany({
        where: {
          userId: target.userId,
          activeOrganizationId: organizationId,
          revokedAt: null,
        },
        data: {
          activeOrganizationId: null,
        },
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "member.remove",
        resourceType: "membership",
        resourceId: target.id,
        result: "success",
        metadata: {
          targetUserId: target.userId,
          previousRole: target.role,
          selfRemoval: target.userId === auth.userId,
        },
      });
    });
  }
}
