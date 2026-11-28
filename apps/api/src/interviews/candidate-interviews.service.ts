import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  INTERVIEW_AI_CONSENT_VERSION,
  INTERVIEW_RECORDING_CONSENT_VERSION,
  type CandidateInterviewView,
  type InterviewStatusName,
  type SubmitCandidateConsentsRequest,
} from "@hrlodex/contracts";
import { type PrismaClient, type TenantTx, withInterviewTokenContext, withTenantContext } from "@hrlodex/db";
import { AuditService } from "../audit/audit.service.js";
import { RateLimiter } from "../auth/rate-limiter.js";
import { SESSION_TTL_SECONDS, generateSessionToken, hashSessionToken } from "../auth/session-token.js";
import type { CandidateAuthContext } from "../common/http.js";
import { PRISMA } from "../database/database.module.js";
import { InterviewsService, summarizeConsents } from "./interviews.service.js";

const FIFTEEN_MINUTES_SECONDS = 15 * 60;

/** Uniform response for unknown, expired, revoked, cancelled, or already-consumed tokens (no oracle). */
const INVALID_INTERVIEW_LINK_MESSAGE = "Interview invitation is invalid or has expired";

function invalidInterviewLink(): BadRequestException {
  return new BadRequestException(INVALID_INTERVIEW_LINK_MESSAGE);
}

export interface ClaimedCandidateInterview {
  sessionToken: string;
  maxAgeSeconds: number;
  view: CandidateInterviewView;
}

@Injectable()
export class CandidateInterviewsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly rateLimiter: RateLimiter,
    private readonly audit: AuditService,
    private readonly interviews: InterviewsService,
  ) {}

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

  private async loadCandidateView(
    tx: TenantTx,
    organizationId: string,
    interviewId: string,
    now: Date,
  ): Promise<CandidateInterviewView> {
    const row = await tx.interview.findFirst({
      where: { id: interviewId, organizationId },
      select: {
        id: true,
        status: true,
        locale: true,
        currentQuestionPosition: true,
        expiresAt: true,
        organization: { select: { name: true } },
        application: {
          select: {
            job: { select: { title: true } },
          },
        },
        scorecard: {
          select: {
            questions: {
              orderBy: [{ position: "asc" }, { id: "asc" }],
              select: {
                id: true,
                position: true,
                promptText: true,
                guidanceText: true,
                maxAnswerSeconds: true,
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

    const expiredNow = await this.interviews.expireIfPastDeadline(tx, organizationId, row, now);
    const status: InterviewStatusName = expiredNow ? "EXPIRED" : row.status;
    const consentSummary = summarizeConsents(row.consents);
    const bothConsentsActive = consentSummary.recordingAccepted && consentSummary.aiProcessingAccepted;

    // Explicit consent & status gate: question prompt text is never disclosed until BOTH consents
    // are active and the candidate has started the interview (`IN_PROGRESS`).
    const activeQuestion =
      status === "IN_PROGRESS" && bothConsentsActive
        ? (row.scorecard.questions.find((q) => q.position === row.currentQuestionPosition) ?? null)
        : null;

    return {
      organizationName: row.organization.name,
      jobTitle: row.application.job.title,
      status,
      locale: row.locale,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      questionCount: row.scorecard.questions.length,
      currentQuestionPosition: row.currentQuestionPosition,
      consents: {
        recordingRequiredVersion: INTERVIEW_RECORDING_CONSENT_VERSION,
        aiProcessingRequiredVersion: INTERVIEW_AI_CONSENT_VERSION,
        recordingAccepted: consentSummary.recordingAccepted,
        aiProcessingAccepted: consentSummary.aiProcessingAccepted,
        givenAt: consentSummary.givenAt,
        withdrawnAt: consentSummary.withdrawnAt,
      },
      currentQuestion: activeQuestion
        ? {
            id: activeQuestion.id,
            position: activeQuestion.position,
            promptText: activeQuestion.promptText,
            guidanceText: activeQuestion.guidanceText,
            maxAnswerSeconds: activeQuestion.maxAnswerSeconds,
          }
        : null,
    };
  }

  /**
   * Consumes a one-time `#token` candidate link via SELECT-only token RLS followed by an atomic
   * conditional `updateMany` inside `withTenantContext`. Issues a candidate session bound strictly
   * to `(organizationId, interviewId)` without creating any HR `User` account.
   */
  async claim(token: string, ip: string): Promise<ClaimedCandidateInterview> {
    await this.rateLimiter.consume([
      {
        name: "interview-claim:ip",
        subject: ip,
        limit: 30,
        windowSeconds: FIFTEEN_MINUTES_SECONDS,
      },
    ]);

    const now = new Date();
    const tokenHash = hashSessionToken(token);

    const lookup = await withInterviewTokenContext(this.prisma, tokenHash, (tx) =>
      tx.interviewInvitation.findFirst({
        where: { tokenHash },
        select: {
          id: true,
          organizationId: true,
          interviewId: true,
          email: true,
          expiresAt: true,
          claimedAt: true,
          revokedAt: true,
          organization: { select: { isActive: true } },
        },
      }),
    );

    if (
      !lookup ||
      lookup.claimedAt !== null ||
      lookup.revokedAt !== null ||
      lookup.expiresAt <= now ||
      !lookup.organization.isActive
    ) {
      throw invalidInterviewLink();
    }

    const sessionToken = generateSessionToken();
    const { organizationId, interviewId } = lookup;

    return withTenantContext(this.prisma, { organizationId }, async (tx) => {
      const claimed = await tx.interviewInvitation.updateMany({
        where: {
          id: lookup.id,
          organizationId,
          claimedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { claimedAt: now },
      });
      if (claimed.count !== 1) {
        throw invalidInterviewLink();
      }

      const exists = await this.lockInterviewRow(tx, organizationId, interviewId);
      if (!exists) {
        throw invalidInterviewLink();
      }

      const interview = await tx.interview.findFirstOrThrow({
        where: { id: interviewId, organizationId },
        select: {
          id: true,
          status: true,
          locale: true,
          expiresAt: true,
          application: {
            select: {
              status: true,
              candidate: { select: { id: true, candidateAccountId: true, email: true } },
            },
          },
        },
      });

      const claimableStatuses: readonly InterviewStatusName[] = ["CREATED", "INVITED", "CONSENTED"];
      if (
        !claimableStatuses.includes(interview.status) ||
        interview.application.status !== "ACTIVE" ||
        (interview.expiresAt !== null && interview.expiresAt <= now)
      ) {
        throw invalidInterviewLink();
      }

      const candidateAccount = await tx.candidateAccount.upsert({
        where: { email: lookup.email },
        update: {},
        create: {
          email: lookup.email,
          locale: interview.locale,
        },
        select: { id: true, isActive: true },
      });
      if (!candidateAccount.isActive) {
        throw invalidInterviewLink();
      }

      if (interview.application.candidate.candidateAccountId !== candidateAccount.id) {
        await tx.candidate.update({
          where: { id: interview.application.candidate.id },
          data: { candidateAccountId: candidateAccount.id },
        });
      }

      if (interview.status === "CREATED") {
        await tx.interview.update({
          where: { id: interview.id },
          data: { status: "INVITED" },
        });
      }

      // Revoke any earlier session for this interview before issuing the new single-interview cookie.
      await tx.session.updateMany({
        where: { scopedInterviewId: interview.id, revokedAt: null },
        data: { revokedAt: now },
      });

      const ttlCapMs = SESSION_TTL_SECONDS * 1000;
      const untilExpiryMs = interview.expiresAt ? interview.expiresAt.getTime() - now.getTime() : ttlCapMs;
      const sessionLifetimeMs = Math.max(1_000, Math.min(ttlCapMs, untilExpiryMs));
      const sessionExpiresAt = new Date(now.getTime() + sessionLifetimeMs);

      await tx.session.create({
        data: {
          audience: "CANDIDATE",
          candidateAccountId: candidateAccount.id,
          scopedOrganizationId: organizationId,
          scopedInterviewId: interview.id,
          tokenHash: hashSessionToken(sessionToken),
          expiresAt: sessionExpiresAt,
        },
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: null,
        actorCandidateAccountId: candidateAccount.id,
        action: "interview.access",
        resourceType: "interview",
        resourceId: interview.id,
        result: "success",
        metadata: {
          invitationId: lookup.id,
        },
      });

      const view = await this.loadCandidateView(tx, organizationId, interview.id, now);
      return {
        sessionToken,
        maxAgeSeconds: Math.floor(sessionLifetimeMs / 1000),
        view,
      };
    });
  }

  async getCurrent(candidateAuth: CandidateAuthContext): Promise<CandidateInterviewView> {
    const now = new Date();
    return withTenantContext(this.prisma, { organizationId: candidateAuth.organizationId }, (tx) =>
      this.loadCandidateView(tx, candidateAuth.organizationId, candidateAuth.interviewId, now),
    );
  }

  async submitConsents(
    candidateAuth: CandidateAuthContext,
    input: SubmitCandidateConsentsRequest,
  ): Promise<CandidateInterviewView> {
    const { organizationId, interviewId, candidateAccountId } = candidateAuth;
    const now = new Date();

    return withTenantContext(this.prisma, { organizationId }, async (tx) => {
      const exists = await this.lockInterviewRow(tx, organizationId, interviewId);
      if (!exists) {
        throw new NotFoundException("Interview not found");
      }

      const interview = await tx.interview.findFirstOrThrow({
        where: { id: interviewId, organizationId },
        select: {
          id: true,
          applicationId: true,
          status: true,
          expiresAt: true,
          application: {
            select: {
              status: true,
              candidateId: true,
            },
          },
          consents: {
            where: { withdrawnAt: null },
            select: { id: true, type: true },
          },
        },
      });

      if (await this.interviews.expireIfPastDeadline(tx, organizationId, interview, now)) {
        throw new ConflictException("Interview has expired");
      }

      if (
        interview.application.status !== "ACTIVE" ||
        (interview.status !== "INVITED" && interview.status !== "CONSENTED")
      ) {
        throw new ConflictException("Consents cannot be recorded in the interview's current state");
      }

      const hasRecording = interview.consents.some((c) => c.type === "RECORDING_CONSENT");
      const hasAi = interview.consents.some((c) => c.type === "AI_PROCESSING_CONSENT");

      if (!hasRecording) {
        await tx.consent.create({
          data: {
            organizationId,
            candidateId: interview.application.candidateId,
            type: "RECORDING_CONSENT",
            scope: "INTERVIEW",
            interviewId: interview.id,
            textVersion: INTERVIEW_RECORDING_CONSENT_VERSION,
            locale: input.locale,
            givenAt: now,
          },
        });
      }

      if (!hasAi) {
        await tx.consent.create({
          data: {
            organizationId,
            candidateId: interview.application.candidateId,
            type: "AI_PROCESSING_CONSENT",
            scope: "INTERVIEW",
            interviewId: interview.id,
            textVersion: INTERVIEW_AI_CONSENT_VERSION,
            locale: input.locale,
            givenAt: now,
          },
        });
      }

      if (!hasRecording || !hasAi || interview.status === "INVITED") {
        await tx.interview.update({
          where: { id: interview.id },
          data: {
            status: "CONSENTED",
            consentedAt: now,
            locale: input.locale,
          },
        });

        await this.audit.record(tx, {
          organizationId,
          actorUserId: null,
          actorCandidateAccountId: candidateAccountId,
          action: "interview.consent",
          resourceType: "consent",
          resourceId: interview.id,
          result: "success",
          metadata: {
            recordingVersion: INTERVIEW_RECORDING_CONSENT_VERSION,
            aiVersion: INTERVIEW_AI_CONSENT_VERSION,
            locale: input.locale,
          },
        });
      }

      return this.loadCandidateView(tx, organizationId, interview.id, now);
    });
  }

  async withdrawConsents(candidateAuth: CandidateAuthContext): Promise<void> {
    const { organizationId, interviewId, candidateAccountId } = candidateAuth;
    const now = new Date();

    await withTenantContext(this.prisma, { organizationId }, async (tx) => {
      const exists = await this.lockInterviewRow(tx, organizationId, interviewId);
      if (!exists) {
        throw new NotFoundException("Interview not found");
      }

      const withdrawn = await tx.consent.updateMany({
        where: {
          organizationId,
          interviewId,
          withdrawnAt: null,
        },
        data: { withdrawnAt: now },
      });

      await tx.interviewInvitation.updateMany({
        where: { organizationId, interviewId, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.session.updateMany({
        where: { scopedInterviewId: interviewId, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.interview.update({
        where: { id: interviewId },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
        },
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: null,
        actorCandidateAccountId: candidateAccountId,
        action: "consent.withdraw",
        resourceType: "consent",
        resourceId: interviewId,
        result: "success",
        metadata: {
          interviewId,
          withdrawnCount: withdrawn.count,
        },
      });
    });
  }

  async startInterview(candidateAuth: CandidateAuthContext): Promise<CandidateInterviewView> {
    const { organizationId, interviewId, candidateAccountId } = candidateAuth;
    const now = new Date();

    return withTenantContext(this.prisma, { organizationId }, async (tx) => {
      const exists = await this.lockInterviewRow(tx, organizationId, interviewId);
      if (!exists) {
        throw new NotFoundException("Interview not found");
      }

      const interview = await tx.interview.findFirstOrThrow({
        where: { id: interviewId, organizationId },
        select: {
          id: true,
          status: true,
          expiresAt: true,
          consents: {
            where: { withdrawnAt: null },
            select: { type: true },
          },
        },
      });

      if (await this.interviews.expireIfPastDeadline(tx, organizationId, interview, now)) {
        throw new ConflictException("Interview has expired");
      }

      const hasRecording = interview.consents.some((c) => c.type === "RECORDING_CONSENT");
      const hasAi = interview.consents.some((c) => c.type === "AI_PROCESSING_CONSENT");
      if (!hasRecording || !hasAi) {
        throw new ForbiddenException("Recording and AI processing consents are required before starting the interview");
      }

      if (interview.status === "IN_PROGRESS") {
        return this.loadCandidateView(tx, organizationId, interview.id, now);
      }

      if (interview.status !== "CONSENTED") {
        throw new ConflictException("Interview cannot be started in its current state");
      }

      await tx.interview.update({
        where: { id: interview.id },
        data: {
          status: "IN_PROGRESS",
          startedAt: now,
        },
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: null,
        actorCandidateAccountId: candidateAccountId,
        action: "interview.start",
        resourceType: "interview",
        resourceId: interview.id,
        result: "success",
      });

      return this.loadCandidateView(tx, organizationId, interview.id, now);
    });
  }
}
