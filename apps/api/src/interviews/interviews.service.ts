import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type {
  ApiEnv,
  ApplicationItem,
  ApplicationListResponse,
  ApplicationStatusName,
  CreateCandidateApplicationRequest,
  CreateInterviewSessionRequest,
  CreateInterviewSessionResponse,
  InterviewConsentStatus,
  InterviewDetail,
  InterviewStatusName,
  InterviewSummary,
  ReissueInterviewInvitationRequest,
} from "@hrlodex/contracts";
import { type Prisma, type PrismaClient, type TenantTx, withTenantContext } from "@hrlodex/db";
import { AuditService } from "../audit/audit.service.js";
import { RateLimiter } from "../auth/rate-limiter.js";
import { generateSessionToken, hashSessionToken } from "../auth/session-token.js";
import type { AuthContext } from "../common/http.js";
import { API_ENV } from "../config/env.js";
import { PRISMA } from "../database/database.module.js";
import { toQuestionItem } from "../jobs/jobs.service.js";

type OrgAuth = AuthContext & { organizationId: string };

const ONE_DAY_SECONDS = 24 * 60 * 60;
const EXPIRABLE_STATUSES: readonly InterviewStatusName[] = ["CREATED", "INVITED", "CONSENTED", "IN_PROGRESS"];
const ACTIVE_NON_TERMINAL_STATUSES: readonly InterviewStatusName[] = [
  "SCHEDULED",
  "CREATED",
  "INVITED",
  "CONSENTED",
  "IN_PROGRESS",
  "SUBMITTED",
  "TRANSCRIBING",
  "TRANSCRIBED",
  "ASSESSING",
  "READY_FOR_REVIEW",
];

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

const INTERVIEW_SUMMARY_SELECT = {
  id: true,
  applicationId: true,
  scorecardId: true,
  status: true,
  locale: true,
  currentQuestionPosition: true,
  expiresAt: true,
  consentedAt: true,
  startedAt: true,
  cancelledAt: true,
  createdAt: true,
  scorecard: {
    select: { version: true },
  },
} satisfies Prisma.InterviewSelect;

interface InterviewSummaryRow {
  id: string;
  applicationId: string;
  scorecardId: string;
  status: InterviewStatusName;
  locale: string;
  currentQuestionPosition: number;
  expiresAt: Date | null;
  consentedAt: Date | null;
  startedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  scorecard: { version: number };
}

export function toInterviewSummary(row: InterviewSummaryRow): InterviewSummary {
  return {
    id: row.id,
    applicationId: row.applicationId,
    scorecardId: row.scorecardId,
    scorecardVersion: row.scorecard.version,
    status: row.status,
    locale: row.locale,
    currentQuestionPosition: row.currentQuestionPosition,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    consentedAt: row.consentedAt ? row.consentedAt.toISOString() : null,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function summarizeConsents(
  rows: readonly {
    type: "RECORDING_CONSENT" | "AI_PROCESSING_CONSENT";
    textVersion: string;
    givenAt: Date;
    withdrawnAt: Date | null;
  }[],
): InterviewConsentStatus {
  const activeRecording = rows.find((r) => r.type === "RECORDING_CONSENT" && r.withdrawnAt === null);
  const activeAi = rows.find((r) => r.type === "AI_PROCESSING_CONSENT" && r.withdrawnAt === null);
  const latestWithdrawn = rows
    .filter((r) => r.withdrawnAt !== null)
    .sort((a, b) => b.withdrawnAt!.getTime() - a.withdrawnAt!.getTime())[0];

  const earliestActiveGivenAt =
    activeRecording && activeAi
      ? new Date(Math.max(activeRecording.givenAt.getTime(), activeAi.givenAt.getTime())).toISOString()
      : null;

  return {
    recordingAccepted: Boolean(activeRecording),
    aiProcessingAccepted: Boolean(activeAi),
    recordingVersion: activeRecording?.textVersion ?? null,
    aiProcessingVersion: activeAi?.textVersion ?? null,
    givenAt: earliestActiveGivenAt,
    withdrawnAt: latestWithdrawn?.withdrawnAt ? latestWithdrawn.withdrawnAt.toISOString() : null,
  };
}

@Injectable()
export class InterviewsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly rateLimiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  private buildCandidateInviteUrl(token: string): string {
    // Token in the URL fragment: never transmitted in HTTP requests or Referer headers.
    return `${new URL(this.env.CANDIDATE_WEB_ORIGIN).origin}/interview#token=${token}`;
  }

  private async lockApplicationRow(tx: TenantTx, organizationId: string, applicationId: string): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id"
      FROM "applications"
      WHERE "id" = ${applicationId}::uuid
        AND "organization_id" = ${organizationId}::uuid
      FOR UPDATE
    `;
    return rows.length === 1;
  }

  private async lockInterviewRow(tx: TenantTx, organizationId: string, interviewId: string): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id"
      FROM "interviews"
      WHERE "id" = ${interviewId}::uuid
        AND "organization_id" = ${organizationId}::uuid
      FOR UPDATE
    `;
    return rows.length === 1;
  }

  /** Lazy-expires an unsubmitted interview whose `expiresAt` has passed, recording an audit event once. */
  async expireIfPastDeadline(
    tx: TenantTx,
    organizationId: string,
    interview: { id: string; status: InterviewStatusName; expiresAt: Date | null },
    now: Date,
  ): Promise<boolean> {
    if (
      interview.expiresAt !== null &&
      interview.expiresAt <= now &&
      EXPIRABLE_STATUSES.includes(interview.status)
    ) {
      const updated = await tx.interview.updateMany({
        where: {
          id: interview.id,
          organizationId,
          status: { in: [...EXPIRABLE_STATUSES] },
        },
        data: { status: "EXPIRED" },
      });
      if (updated.count === 1) {
        await tx.session.updateMany({
          where: { scopedInterviewId: interview.id, revokedAt: null },
          data: { revokedAt: now },
        });
        await this.audit.record(tx, {
          organizationId,
          actorUserId: null,
          action: "interview.expire",
          resourceType: "interview",
          resourceId: interview.id,
          result: "success",
        });
        return true;
      }
    }
    return false;
  }

  async createCandidateApplication(
    auth: OrgAuth,
    jobId: string,
    input: CreateCandidateApplicationRequest,
  ): Promise<ApplicationItem> {
    const { organizationId } = auth;
    try {
      return await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
        const job = await tx.job.findFirst({
          where: { id: jobId, organizationId },
          select: {
            id: true,
            stages: {
              orderBy: { position: "asc" },
              take: 1,
              select: { id: true },
            },
          },
        });
        if (!job) {
          throw new NotFoundException("Job not found");
        }

        let stageId = job.stages[0]?.id;
        if (!stageId) {
          const createdStage = await tx.pipelineStage.create({
            data: {
              organizationId,
              jobId: job.id,
              name: "Yangi",
              position: 1,
            },
            select: { id: true },
          });
          stageId = createdStage.id;
        }

        const existingCandidate = await tx.candidate.findFirst({
          where: { organizationId, email: input.email },
          select: { id: true },
        });

        let candidateId: string;
        if (existingCandidate) {
          candidateId = existingCandidate.id;
          await tx.candidate.update({
            where: { id: candidateId },
            data: {
              fullName: input.fullName,
              ...(input.phone !== null ? { phone: input.phone } : {}),
            },
          });
        } else {
          const createdCandidate = await tx.candidate.create({
            data: {
              organizationId,
              fullName: input.fullName,
              email: input.email,
              phone: input.phone,
            },
            select: { id: true },
          });
          candidateId = createdCandidate.id;

          await this.audit.record(tx, {
            organizationId,
            actorUserId: auth.userId,
            action: "candidate.create",
            resourceType: "candidate",
            resourceId: candidateId,
            result: "success",
            metadata: { jobId: job.id },
          });
        }

        const existingApplication = await tx.application.findFirst({
          where: { organizationId, candidateId, jobId: job.id },
          select: { id: true },
        });
        if (existingApplication) {
          throw new ConflictException("Candidate already has an application for this vacancy");
        }

        const createdApp = await tx.application.create({
          data: {
            organizationId,
            candidateId,
            jobId: job.id,
            stageId,
            status: "ACTIVE",
          },
          select: {
            id: true,
            jobId: true,
            status: true,
            createdAt: true,
            candidate: {
              select: { id: true, fullName: true, email: true, phone: true },
            },
          },
        });

        await this.audit.record(tx, {
          organizationId,
          actorUserId: auth.userId,
          action: "application.create",
          resourceType: "application",
          resourceId: createdApp.id,
          result: "success",
          metadata: { jobId: job.id },
        });

        return {
          id: createdApp.id,
          jobId: createdApp.jobId,
          status: createdApp.status as ApplicationStatusName,
          createdAt: createdApp.createdAt.toISOString(),
          candidate: createdApp.candidate,
          latestInterview: null,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException("Candidate already has an application for this vacancy");
      }
      throw error;
    }
  }

  async listJobApplications(auth: OrgAuth, jobId: string): Promise<ApplicationListResponse> {
    const { organizationId } = auth;
    const now = new Date();

    return withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, organizationId },
        select: { id: true },
      });
      if (!job) {
        throw new NotFoundException("Job not found");
      }

      const rows = await tx.application.findMany({
        where: { organizationId, jobId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 200,
        select: {
          id: true,
          jobId: true,
          status: true,
          createdAt: true,
          candidate: {
            select: { id: true, fullName: true, email: true, phone: true },
          },
          interviews: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 1,
            select: INTERVIEW_SUMMARY_SELECT,
          },
        },
      });

      const items: ApplicationItem[] = [];
      for (const row of rows) {
        let latest = row.interviews[0] ?? null;
        if (latest) {
          const expiredNow = await this.expireIfPastDeadline(tx, organizationId, latest, now);
          if (expiredNow) {
            latest = { ...latest, status: "EXPIRED" };
          }
        }
        items.push({
          id: row.id,
          jobId: row.jobId,
          status: row.status as ApplicationStatusName,
          createdAt: row.createdAt.toISOString(),
          candidate: row.candidate,
          latestInterview: latest ? toInterviewSummary(latest) : null,
        });
      }

      return { items };
    });
  }

  async createInterviewSession(
    auth: OrgAuth,
    applicationId: string,
    input: CreateInterviewSessionRequest,
  ): Promise<CreateInterviewSessionResponse> {
    await this.rateLimiter.consume([
      {
        name: "interview-invite:org",
        subject: auth.organizationId,
        limit: 100,
        windowSeconds: ONE_DAY_SECONDS,
      },
    ]);

    const { organizationId } = auth;
    const token = generateSessionToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + input.expiresInDays * ONE_DAY_SECONDS * 1000);

    const interview = await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const exists = await this.lockApplicationRow(tx, organizationId, applicationId);
      if (!exists) {
        throw new NotFoundException("Application not found");
      }

      const application = await tx.application.findFirstOrThrow({
        where: { id: applicationId, organizationId },
        select: {
          id: true,
          status: true,
          jobId: true,
          candidate: { select: { email: true } },
          job: {
            select: {
              id: true,
              status: true,
              scorecards: {
                orderBy: { version: "desc" },
                take: 1,
                select: {
                  id: true,
                  version: true,
                  _count: { select: { criteria: true, questions: true } },
                },
              },
            },
          },
          interviews: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: { id: true, status: true, expiresAt: true },
          },
        },
      });

      if (application.status !== "ACTIVE") {
        throw new ConflictException("Cannot schedule an interview for an inactive application");
      }
      if (application.job.status !== "PUBLISHED") {
        throw new ConflictException("Vacancy must be published before scheduling an interview");
      }

      const scorecard = application.job.scorecards[0];
      if (!scorecard || scorecard._count.criteria < 1 || scorecard._count.questions < 1) {
        throw new ConflictException(
          "Configure at least one evaluation criterion and one interview question before inviting a candidate",
        );
      }

      for (const existing of application.interviews) {
        const expired = await this.expireIfPastDeadline(tx, organizationId, existing, now);
        const effectiveStatus = expired ? "EXPIRED" : existing.status;
        if (ACTIVE_NON_TERMINAL_STATUSES.includes(effectiveStatus)) {
          throw new ConflictException("An active interview session already exists for this application");
        }
      }

      const createdInterview = await tx.interview.create({
        data: {
          organizationId,
          applicationId: application.id,
          scorecardId: scorecard.id,
          status: "INVITED",
          locale: input.locale,
          currentQuestionPosition: 1,
          expiresAt,
          createdById: auth.userId,
        },
        select: INTERVIEW_SUMMARY_SELECT,
      });

      const invitation = await tx.interviewInvitation.create({
        data: {
          organizationId,
          interviewId: createdInterview.id,
          email: application.candidate.email,
          tokenHash: hashSessionToken(token),
          expiresAt,
          invitedById: auth.userId,
        },
        select: { id: true },
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "interview.create",
        resourceType: "interview",
        resourceId: createdInterview.id,
        result: "success",
        metadata: {
          jobId: application.jobId,
          scorecardVersion: scorecard.version,
        },
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "interview.invite",
        resourceType: "interview_invitation",
        resourceId: invitation.id,
        result: "success",
        metadata: {
          interviewId: createdInterview.id,
          reissued: false,
          expiresInDays: input.expiresInDays,
        },
      });

      return toInterviewSummary(createdInterview);
    });

    return {
      interview,
      inviteUrl: this.buildCandidateInviteUrl(token),
    };
  }

  async getInterviewById(auth: OrgAuth, interviewId: string): Promise<InterviewDetail> {
    const { organizationId } = auth;
    const now = new Date();

    return withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const row = await tx.interview.findFirst({
        where: { id: interviewId, organizationId },
        select: {
          id: true,
          applicationId: true,
          scorecardId: true,
          status: true,
          locale: true,
          currentQuestionPosition: true,
          expiresAt: true,
          consentedAt: true,
          startedAt: true,
          cancelledAt: true,
          createdAt: true,
          application: {
            select: {
              jobId: true,
              job: { select: { title: true } },
              candidate: { select: { id: true, fullName: true, email: true, phone: true } },
            },
          },
          scorecard: {
            select: {
              version: true,
              questions: {
                orderBy: [{ position: "asc" }, { id: "asc" }],
                select: {
                  id: true,
                  promptText: true,
                  guidanceText: true,
                  maxAnswerSeconds: true,
                  position: true,
                  criterionId: true,
                  createdAt: true,
                },
              },
            },
          },
          consents: {
            orderBy: { givenAt: "desc" },
            select: {
              type: true,
              textVersion: true,
              givenAt: true,
              withdrawnAt: true,
            },
          },
        },
      });

      if (!row) {
        throw new NotFoundException("Interview not found");
      }

      const expiredNow = await this.expireIfPastDeadline(tx, organizationId, row, now);
      const status: InterviewStatusName = expiredNow ? "EXPIRED" : row.status;

      return {
        id: row.id,
        jobId: row.application.jobId,
        jobTitle: row.application.job.title,
        applicationId: row.applicationId,
        candidate: row.application.candidate,
        scorecardId: row.scorecardId,
        scorecardVersion: row.scorecard.version,
        status,
        locale: row.locale,
        currentQuestionPosition: row.currentQuestionPosition,
        expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
        consentedAt: row.consentedAt ? row.consentedAt.toISOString() : null,
        startedAt: row.startedAt ? row.startedAt.toISOString() : null,
        cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        consents: summarizeConsents(row.consents),
        questions: row.scorecard.questions.map(toQuestionItem),
      };
    });
  }

  async reissueInvitation(
    auth: OrgAuth,
    interviewId: string,
    input: ReissueInterviewInvitationRequest,
  ): Promise<CreateInterviewSessionResponse> {
    await this.rateLimiter.consume([
      {
        name: "interview-invite:org",
        subject: auth.organizationId,
        limit: 100,
        windowSeconds: ONE_DAY_SECONDS,
      },
    ]);

    const { organizationId } = auth;
    const token = generateSessionToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + input.expiresInDays * ONE_DAY_SECONDS * 1000);

    const interview = await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const exists = await this.lockInterviewRow(tx, organizationId, interviewId);
      if (!exists) {
        throw new NotFoundException("Interview not found");
      }

      const current = await tx.interview.findFirstOrThrow({
        where: { id: interviewId, organizationId },
        select: {
          id: true,
          status: true,
          consentedAt: true,
          application: {
            select: {
              status: true,
              candidate: { select: { email: true } },
            },
          },
        },
      });

      const reissuable: readonly InterviewStatusName[] = ["CREATED", "INVITED", "CONSENTED", "EXPIRED"];
      if (!reissuable.includes(current.status) || current.application.status !== "ACTIVE") {
        throw new ConflictException("Cannot reissue an invitation for an interview in its current state");
      }

      await tx.interviewInvitation.updateMany({
        where: {
          organizationId,
          interviewId: current.id,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      await tx.session.updateMany({
        where: {
          scopedInterviewId: current.id,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      const nextStatus: InterviewStatusName = current.consentedAt ? "CONSENTED" : "INVITED";
      const updated = await tx.interview.update({
        where: { id: current.id },
        data: {
          status: nextStatus,
          expiresAt,
        },
        select: INTERVIEW_SUMMARY_SELECT,
      });

      const invitation = await tx.interviewInvitation.create({
        data: {
          organizationId,
          interviewId: current.id,
          email: current.application.candidate.email,
          tokenHash: hashSessionToken(token),
          expiresAt,
          invitedById: auth.userId,
        },
        select: { id: true },
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "interview.invite",
        resourceType: "interview_invitation",
        resourceId: invitation.id,
        result: "success",
        metadata: {
          interviewId: current.id,
          reissued: true,
          expiresInDays: input.expiresInDays,
        },
      });

      return toInterviewSummary(updated);
    });

    return {
      interview,
      inviteUrl: this.buildCandidateInviteUrl(token),
    };
  }

  async cancelInterview(auth: OrgAuth, interviewId: string): Promise<InterviewSummary> {
    const { organizationId } = auth;
    const now = new Date();

    return withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const exists = await this.lockInterviewRow(tx, organizationId, interviewId);
      if (!exists) {
        throw new NotFoundException("Interview not found");
      }

      const current = await tx.interview.findFirstOrThrow({
        where: { id: interviewId, organizationId },
        select: { id: true, status: true },
      });

      if (current.status === "CANCELLED" || current.status === "COMPLETED") {
        throw new ConflictException("Interview can no longer be cancelled");
      }

      await tx.interviewInvitation.updateMany({
        where: { organizationId, interviewId: current.id, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.session.updateMany({
        where: { scopedInterviewId: current.id, revokedAt: null },
        data: { revokedAt: now },
      });

      const cancelled = await tx.interview.update({
        where: { id: current.id },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
        },
        select: INTERVIEW_SUMMARY_SELECT,
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "interview.cancel",
        resourceType: "interview",
        resourceId: current.id,
        result: "success",
      });

      return toInterviewSummary(cancelled);
    });
  }
}
