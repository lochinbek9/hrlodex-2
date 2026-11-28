import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type {
  CreateJobRequest,
  InterviewQuestionInput,
  InterviewQuestionItem,
  InterviewQuestionsResponse,
  JobDetail,
  JobListResponse,
  JobRequirementInput,
  JobRequirementItem,
  JobStatusName,
  JobSummary,
  ListJobsQuery,
  RequirementKindName,
  ScorecardCriterionInput,
  ScorecardCriterionItem,
  ScorecardDetail,
  ScorecardResponse,
  UpdateJobRequest,
  UpsertInterviewQuestionsRequest,
  UpsertScorecardRequest,
} from "@hrlodex/contracts";
import { type Prisma, type PrismaClient, type TenantTx, uuidv7, withTenantContext } from "@hrlodex/db";
import { AuditService } from "../audit/audit.service.js";
import type { AuthContext } from "../common/http.js";
import { PRISMA } from "../database/database.module.js";

type OrgAuth = AuthContext & { organizationId: string };

/** Matches default stages seeded in packages/db/prisma/seed.ts so Applications have valid stages. */
const DEFAULT_PIPELINE_STAGES = ["Yangi", "Saralash", "Intervyu", "Taklif", "Yakunlangan"] as const;

interface RequirementRow {
  id: string;
  text: string;
  kind: RequirementKindName;
  weight: number;
  position: number;
  createdAt: Date;
}

interface CriterionRow {
  id: string;
  name: string;
  description: string | null;
  weight: number;
  scaleMin: number;
  scaleMax: number;
  position: number;
  jobRequirementId: string | null;
}

interface QuestionRow {
  id: string;
  promptText: string;
  guidanceText: string | null;
  maxAnswerSeconds: number;
  position: number;
  criterionId: string | null;
  createdAt: Date;
}

interface ScorecardRow {
  id: string;
  jobId: string;
  name: string;
  description: string | null;
  version: number;
  createdAt: Date;
  criteria: CriterionRow[];
  questions: QuestionRow[];
  _count: {
    interviews: number;
    reports: number;
  };
}

interface JobDetailRow {
  id: string;
  title: string;
  description: string;
  status: JobStatusName;
  version: number;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
  requirements: RequirementRow[];
  scorecards: ScorecardRow[];
}

const SCORECARD_DETAIL_SELECT = {
  id: true,
  jobId: true,
  name: true,
  description: true,
  version: true,
  createdAt: true,
  criteria: {
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      description: true,
      weight: true,
      scaleMin: true,
      scaleMax: true,
      position: true,
      jobRequirementId: true,
    },
  },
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
  _count: {
    select: {
      interviews: true,
      reports: true,
    },
  },
} satisfies Prisma.ScorecardSelect;

const JOB_DETAIL_SELECT = {
  id: true,
  title: true,
  description: true,
  status: true,
  version: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  requirements: {
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: {
      id: true,
      text: true,
      kind: true,
      weight: true,
      position: true,
      createdAt: true,
    },
  },
  scorecards: {
    orderBy: { version: "desc" },
    take: 1,
    select: SCORECARD_DETAIL_SELECT,
  },
} satisfies Prisma.JobSelect;

function toRequirementItem(row: RequirementRow): JobRequirementItem {
  return {
    id: row.id,
    text: row.text,
    kind: row.kind,
    weight: row.weight,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
  };
}

function toCriterionItem(row: CriterionRow): ScorecardCriterionItem {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    weight: row.weight,
    scaleMin: row.scaleMin,
    scaleMax: row.scaleMax,
    position: row.position,
    jobRequirementId: row.jobRequirementId,
  };
}

export function toQuestionItem(row: QuestionRow): InterviewQuestionItem {
  return {
    id: row.id,
    promptText: row.promptText,
    guidanceText: row.guidanceText,
    maxAnswerSeconds: row.maxAnswerSeconds,
    position: row.position,
    criterionId: row.criterionId,
    createdAt: row.createdAt.toISOString(),
  };
}

function toScorecardDetail(row: ScorecardRow): ScorecardDetail {
  return {
    id: row.id,
    jobId: row.jobId,
    name: row.name,
    description: row.description,
    version: row.version,
    isLocked: row._count.interviews > 0 || row._count.reports > 0,
    createdAt: row.createdAt.toISOString(),
    criteria: row.criteria.map(toCriterionItem),
    questions: row.questions.map(toQuestionItem),
  };
}

function toJobDetail(row: JobDetailRow): JobDetail {
  const latestScorecard = row.scorecards[0];
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    version: row.version,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    requirements: row.requirements.map(toRequirementItem),
    scorecard: latestScorecard ? toScorecardDetail(latestScorecard) : null,
  };
}

function haveRequirementsChanged(current: RequirementRow[], incoming: JobRequirementInput[]): boolean {
  if (current.length !== incoming.length) {
    return true;
  }
  for (let i = 0; i < current.length; i++) {
    const existing = current[i]!;
    const next = incoming[i]!;
    if (
      next.id !== existing.id ||
      next.text !== existing.text ||
      next.kind !== existing.kind ||
      next.weight !== existing.weight ||
      existing.position !== i + 1
    ) {
      return true;
    }
  }
  return false;
}

function isScorecardUnchanged(existing: ScorecardRow, incoming: UpsertScorecardRequest): boolean {
  if (existing.name !== incoming.name || existing.description !== incoming.description) {
    return false;
  }
  if (existing.criteria.length !== incoming.criteria.length) {
    return false;
  }
  for (let i = 0; i < existing.criteria.length; i++) {
    const cur = existing.criteria[i]!;
    const next: ScorecardCriterionInput = incoming.criteria[i]!;
    if (
      cur.name !== next.name ||
      cur.description !== next.description ||
      cur.weight !== next.weight ||
      cur.scaleMin !== next.scaleMin ||
      cur.scaleMax !== next.scaleMax ||
      cur.jobRequirementId !== next.jobRequirementId ||
      cur.position !== i + 1
    ) {
      return false;
    }
  }
  return true;
}

function areQuestionsUnchanged(existing: QuestionRow[], incoming: InterviewQuestionInput[]): boolean {
  if (existing.length !== incoming.length) {
    return false;
  }
  for (let i = 0; i < existing.length; i++) {
    const cur = existing[i]!;
    const next = incoming[i]!;
    if (
      cur.promptText !== next.promptText ||
      cur.guidanceText !== next.guidanceText ||
      cur.maxAnswerSeconds !== next.maxAnswerSeconds ||
      cur.criterionId !== next.criterionId ||
      cur.position !== i + 1
    ) {
      return false;
    }
  }
  return true;
}

@Injectable()
export class JobsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  /** Acquires a row-level lock on the target job inside `withTenantContext` to serialize version increments. */
  private async lockJobRow(tx: TenantTx, organizationId: string, jobId: string): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id"
      FROM "jobs"
      WHERE "id" = ${jobId}::uuid
        AND "organization_id" = ${organizationId}::uuid
      FOR UPDATE
    `;
    return rows.length === 1;
  }

  async create(auth: OrgAuth, input: CreateJobRequest): Promise<JobDetail> {
    const { organizationId } = auth;
    return withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const created = await tx.job.create({
        data: {
          organizationId,
          title: input.title,
          description: input.description,
          status: input.status,
          version: 1,
          createdById: auth.userId,
        },
        select: { id: true },
      });

      await tx.pipelineStage.createMany({
        data: DEFAULT_PIPELINE_STAGES.map((name, index) => ({
          organizationId,
          jobId: created.id,
          name,
          position: index + 1,
        })),
      });

      if (input.requirements.length > 0) {
        await tx.jobRequirement.createMany({
          data: input.requirements.map((req, index) => ({
            organizationId,
            jobId: created.id,
            text: req.text,
            kind: req.kind,
            weight: req.weight,
            position: index + 1,
          })),
        });
      }

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "job.create",
        resourceType: "job",
        resourceId: created.id,
        result: "success",
        metadata: {
          status: input.status,
          version: 1,
          requirementCount: input.requirements.length,
        },
      });

      const full = await tx.job.findFirstOrThrow({
        where: { id: created.id, organizationId },
        select: JOB_DETAIL_SELECT,
      });
      return toJobDetail(full);
    });
  }

  async list(auth: OrgAuth, query: ListJobsQuery): Promise<JobListResponse> {
    const { organizationId } = auth;
    const rows = await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, (tx) =>
      tx.job.findMany({
        where: {
          organizationId,
          ...(query.status !== undefined ? { status: query.status } : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 200,
        select: {
          id: true,
          title: true,
          status: true,
          version: true,
          createdAt: true,
          updatedAt: true,
          _count: {
            select: { requirements: true },
          },
          scorecards: {
            orderBy: { version: "desc" },
            take: 1,
            select: { version: true },
          },
        },
      }),
    );

    const items: JobSummary[] = rows.map((row) => {
      const latestScorecard = row.scorecards[0];
      return {
        id: row.id,
        title: row.title,
        status: row.status,
        version: row.version,
        requirementCount: row._count.requirements,
        hasScorecard: latestScorecard !== undefined,
        scorecardVersion: latestScorecard?.version ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });

    return { items };
  }

  async getById(auth: OrgAuth, jobId: string): Promise<JobDetail> {
    const { organizationId } = auth;
    const row = await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, (tx) =>
      tx.job.findFirst({
        where: { id: jobId, organizationId },
        select: JOB_DETAIL_SELECT,
      }),
    );
    if (!row) {
      throw new NotFoundException("Job not found");
    }
    return toJobDetail(row);
  }

  async update(auth: OrgAuth, jobId: string, input: UpdateJobRequest): Promise<JobDetail> {
    const { organizationId } = auth;
    return withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const exists = await this.lockJobRow(tx, organizationId, jobId);
      if (!exists) {
        throw new NotFoundException("Job not found");
      }

      const current = await tx.job.findFirstOrThrow({
        where: { id: jobId, organizationId },
        select: JOB_DETAIL_SELECT,
      });

      const currentRequirementIds = new Set(current.requirements.map((r) => r.id));
      if (input.requirements !== undefined) {
        for (const req of input.requirements) {
          if (req.id !== undefined && !currentRequirementIds.has(req.id)) {
            throw new BadRequestException({
              statusCode: 400,
              message: "Validation failed",
              issues: [{ path: "requirements", message: "requirement id does not belong to this job" }],
            });
          }
        }
      }

      const nextTitle = input.title ?? current.title;
      const nextDescription = input.description ?? current.description;
      const nextStatus = input.status ?? current.status;
      const requirementsChanged =
        input.requirements !== undefined ? haveRequirementsChanged(current.requirements, input.requirements) : false;
      const metadataChanged =
        nextTitle !== current.title || nextDescription !== current.description || nextStatus !== current.status;

      if (!metadataChanged && !requirementsChanged) {
        return toJobDetail(current);
      }

      if (requirementsChanged && input.requirements !== undefined) {
        const keptIds = new Set(input.requirements.flatMap((r) => (r.id !== undefined ? [r.id] : [])));
        const removedIds = current.requirements.filter((r) => !keptIds.has(r.id)).map((r) => r.id);

        if (removedIds.length > 0) {
          await tx.scorecardCriterion.updateMany({
            where: {
              organizationId,
              jobRequirementId: { in: removedIds },
            },
            data: { jobRequirementId: null },
          });

          await tx.jobRequirement.deleteMany({
            where: {
              organizationId,
              jobId,
              id: { in: removedIds },
            },
          });
        }

        for (let i = 0; i < input.requirements.length; i++) {
          const req = input.requirements[i]!;
          const position = i + 1;
          if (req.id !== undefined) {
            await tx.jobRequirement.update({
              where: { id: req.id },
              data: {
                text: req.text,
                kind: req.kind,
                weight: req.weight,
                position,
              },
            });
          } else {
            await tx.jobRequirement.create({
              data: {
                organizationId,
                jobId,
                text: req.text,
                kind: req.kind,
                weight: req.weight,
                position,
              },
            });
          }
        }
      }

      const nextVersion = requirementsChanged ? current.version + 1 : current.version;
      await tx.job.update({
        where: { id: jobId },
        data: {
          title: nextTitle,
          description: nextDescription,
          status: nextStatus,
          version: nextVersion,
        },
      });

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "job.update",
        resourceType: "job",
        resourceId: jobId,
        result: "success",
        metadata: {
          status: nextStatus,
          version: nextVersion,
          requirementsChanged,
        },
      });

      const updated = await tx.job.findFirstOrThrow({
        where: { id: jobId, organizationId },
        select: JOB_DETAIL_SELECT,
      });
      return toJobDetail(updated);
    });
  }

  async getScorecard(auth: OrgAuth, jobId: string): Promise<ScorecardResponse> {
    const { organizationId } = auth;
    const row = await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, (tx) =>
      tx.job.findFirst({
        where: { id: jobId, organizationId },
        select: {
          id: true,
          scorecards: {
            orderBy: { version: "desc" },
            take: 1,
            select: SCORECARD_DETAIL_SELECT,
          },
        },
      }),
    );
    if (!row) {
      throw new NotFoundException("Job not found");
    }
    const latest = row.scorecards[0];
    return { scorecard: latest ? toScorecardDetail(latest) : null };
  }

  async upsertScorecard(auth: OrgAuth, jobId: string, input: UpsertScorecardRequest): Promise<ScorecardResponse> {
    const { organizationId } = auth;
    return withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const exists = await this.lockJobRow(tx, organizationId, jobId);
      if (!exists) {
        throw new NotFoundException("Job not found");
      }

      const referencedReqIds = [
        ...new Set(input.criteria.flatMap((c) => (c.jobRequirementId !== null ? [c.jobRequirementId] : []))),
      ];
      if (referencedReqIds.length > 0) {
        const validCount = await tx.jobRequirement.count({
          where: {
            organizationId,
            jobId,
            id: { in: referencedReqIds },
          },
        });
        if (validCount !== referencedReqIds.length) {
          throw new BadRequestException({
            statusCode: 400,
            message: "Validation failed",
            issues: [
              {
                path: "criteria",
                message: "criterion jobRequirementId must belong to this job",
              },
            ],
          });
        }
      }

      const latest = await tx.scorecard.findFirst({
        where: { organizationId, jobId },
        orderBy: { version: "desc" },
        select: SCORECARD_DETAIL_SELECT,
      });

      const currentCriterionIds = new Set(latest?.criteria.map((c) => c.id) ?? []);
      for (const criterion of input.criteria) {
        if (criterion.id !== undefined && !currentCriterionIds.has(criterion.id)) {
          throw new BadRequestException({
            statusCode: 400,
            message: "Validation failed",
            issues: [{ path: "criteria", message: "criterion id does not belong to the active scorecard" }],
          });
        }
      }

      if (latest && isScorecardUnchanged(latest, input)) {
        return { scorecard: toScorecardDetail(latest) };
      }

      const isLatestLocked = latest ? latest._count.interviews > 0 || latest._count.reports > 0 : false;
      let targetScorecardId: string;
      let targetVersion: number;
      let createdNewVersion: boolean;

      if (!latest || isLatestLocked) {
        targetVersion = latest ? latest.version + 1 : 1;
        createdNewVersion = true;
        const created = await tx.scorecard.create({
          data: {
            organizationId,
            jobId,
            name: input.name,
            description: input.description,
            version: targetVersion,
          },
          select: { id: true },
        });
        targetScorecardId = created.id;

        const oldToNewCriterionId = new Map<string, string>();
        for (let i = 0; i < input.criteria.length; i++) {
          const criterion = input.criteria[i]!;
          const newId = uuidv7();
          if (criterion.id !== undefined) {
            oldToNewCriterionId.set(criterion.id, newId);
          }
          await tx.scorecardCriterion.create({
            data: {
              id: newId,
              organizationId,
              scorecardId: targetScorecardId,
              jobRequirementId: criterion.jobRequirementId,
              name: criterion.name,
              description: criterion.description,
              weight: criterion.weight,
              scaleMin: criterion.scaleMin,
              scaleMax: criterion.scaleMax,
              position: i + 1,
            },
          });
        }

        // Carry forward existing deterministic questions onto the new scorecard version so questions are not lost.
        if (latest && latest.questions.length > 0) {
          await tx.interviewQuestion.createMany({
            data: latest.questions.map((q) => ({
              organizationId,
              scorecardId: targetScorecardId,
              criterionId: q.criterionId ? (oldToNewCriterionId.get(q.criterionId) ?? null) : null,
              promptText: q.promptText,
              guidanceText: q.guidanceText,
              maxAnswerSeconds: q.maxAnswerSeconds,
              position: q.position,
            })),
          });
        }
      } else {
        targetVersion = latest.version;
        createdNewVersion = false;
        targetScorecardId = latest.id;
        await tx.scorecard.update({
          where: { id: latest.id },
          data: {
            name: input.name,
            description: input.description,
          },
        });

        const keptIds = new Set(input.criteria.flatMap((c) => (c.id !== undefined ? [c.id] : [])));
        const removedIds = latest.criteria.filter((c) => !keptIds.has(c.id)).map((c) => c.id);
        if (removedIds.length > 0) {
          await tx.interviewQuestion.updateMany({
            where: {
              organizationId,
              scorecardId: latest.id,
              criterionId: { in: removedIds },
            },
            data: { criterionId: null },
          });
          await tx.scorecardCriterion.deleteMany({
            where: {
              organizationId,
              scorecardId: latest.id,
              id: { in: removedIds },
            },
          });
        }

        for (let i = 0; i < input.criteria.length; i++) {
          const criterion = input.criteria[i]!;
          const position = i + 1;
          if (criterion.id !== undefined) {
            await tx.scorecardCriterion.update({
              where: { id: criterion.id },
              data: {
                jobRequirementId: criterion.jobRequirementId,
                name: criterion.name,
                description: criterion.description,
                weight: criterion.weight,
                scaleMin: criterion.scaleMin,
                scaleMax: criterion.scaleMax,
                position,
              },
            });
          } else {
            await tx.scorecardCriterion.create({
              data: {
                organizationId,
                scorecardId: latest.id,
                jobRequirementId: criterion.jobRequirementId,
                name: criterion.name,
                description: criterion.description,
                weight: criterion.weight,
                scaleMin: criterion.scaleMin,
                scaleMax: criterion.scaleMax,
                position,
              },
            });
          }
        }
      }

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "scorecard.upsert",
        resourceType: "scorecard",
        resourceId: targetScorecardId,
        result: "success",
        metadata: {
          jobId,
          version: targetVersion,
          criteriaCount: input.criteria.length,
          createdNewVersion,
        },
      });

      const saved = await tx.scorecard.findFirstOrThrow({
        where: { id: targetScorecardId, organizationId },
        select: SCORECARD_DETAIL_SELECT,
      });
      return { scorecard: toScorecardDetail(saved) };
    });
  }

  async getQuestions(auth: OrgAuth, jobId: string): Promise<InterviewQuestionsResponse> {
    const { organizationId } = auth;
    const row = await withTenantContext(this.prisma, { organizationId, userId: auth.userId }, (tx) =>
      tx.job.findFirst({
        where: { id: jobId, organizationId },
        select: {
          id: true,
          scorecards: {
            orderBy: { version: "desc" },
            take: 1,
            select: SCORECARD_DETAIL_SELECT,
          },
        },
      }),
    );
    if (!row) {
      throw new NotFoundException("Job not found");
    }
    const latest = row.scorecards[0];
    if (!latest) {
      return { scorecardId: null, version: null, isLocked: false, questions: [] };
    }
    return {
      scorecardId: latest.id,
      version: latest.version,
      isLocked: latest._count.interviews > 0 || latest._count.reports > 0,
      questions: latest.questions.map(toQuestionItem),
    };
  }

  async upsertQuestions(
    auth: OrgAuth,
    jobId: string,
    input: UpsertInterviewQuestionsRequest,
  ): Promise<InterviewQuestionsResponse> {
    const { organizationId } = auth;
    return withTenantContext(this.prisma, { organizationId, userId: auth.userId }, async (tx) => {
      const exists = await this.lockJobRow(tx, organizationId, jobId);
      if (!exists) {
        throw new NotFoundException("Job not found");
      }

      const latest = await tx.scorecard.findFirst({
        where: { organizationId, jobId },
        orderBy: { version: "desc" },
        select: SCORECARD_DETAIL_SELECT,
      });
      if (!latest) {
        throw new ConflictException("Configure evaluation criteria before saving interview questions");
      }

      const validCriterionIds = new Set(latest.criteria.map((c) => c.id));
      for (const q of input.questions) {
        if (q.criterionId !== null && !validCriterionIds.has(q.criterionId)) {
          throw new BadRequestException({
            statusCode: 400,
            message: "Validation failed",
            issues: [{ path: "questions", message: "question criterionId must belong to the active scorecard" }],
          });
        }
      }

      if (areQuestionsUnchanged(latest.questions, input.questions)) {
        return {
          scorecardId: latest.id,
          version: latest.version,
          isLocked: latest._count.interviews > 0 || latest._count.reports > 0,
          questions: latest.questions.map(toQuestionItem),
        };
      }

      const isLatestLocked = latest._count.interviews > 0 || latest._count.reports > 0;
      let targetScorecardId = latest.id;
      let targetVersion = latest.version;
      let createdNewVersion = false;
      const criterionIdRemap = new Map<string, string>();

      if (isLatestLocked) {
        targetVersion = latest.version + 1;
        createdNewVersion = true;
        const cloned = await tx.scorecard.create({
          data: {
            organizationId,
            jobId,
            name: latest.name,
            description: latest.description,
            version: targetVersion,
          },
          select: { id: true },
        });
        targetScorecardId = cloned.id;

        for (const c of latest.criteria) {
          const clonedCritId = uuidv7();
          criterionIdRemap.set(c.id, clonedCritId);
          await tx.scorecardCriterion.create({
            data: {
              id: clonedCritId,
              organizationId,
              scorecardId: targetScorecardId,
              jobRequirementId: c.jobRequirementId,
              name: c.name,
              description: c.description,
              weight: c.weight,
              scaleMin: c.scaleMin,
              scaleMax: c.scaleMax,
              position: c.position,
            },
          });
        }
      } else {
        await tx.interviewQuestion.deleteMany({
          where: { organizationId, scorecardId: latest.id },
        });
      }

      if (input.questions.length > 0) {
        await tx.interviewQuestion.createMany({
          data: input.questions.map((q, index) => ({
            organizationId,
            scorecardId: targetScorecardId,
            criterionId:
              q.criterionId === null
                ? null
                : isLatestLocked
                  ? (criterionIdRemap.get(q.criterionId) ?? null)
                  : q.criterionId,
            promptText: q.promptText,
            guidanceText: q.guidanceText,
            maxAnswerSeconds: q.maxAnswerSeconds,
            position: index + 1,
          })),
        });
      }

      await this.audit.record(tx, {
        organizationId,
        actorUserId: auth.userId,
        action: "questions.upsert",
        resourceType: "scorecard",
        resourceId: targetScorecardId,
        result: "success",
        metadata: {
          jobId,
          version: targetVersion,
          questionCount: input.questions.length,
          createdNewVersion,
        },
      });

      const saved = await tx.scorecard.findFirstOrThrow({
        where: { id: targetScorecardId, organizationId },
        select: SCORECARD_DETAIL_SELECT,
      });
      return {
        scorecardId: saved.id,
        version: saved.version,
        isLocked: saved._count.interviews > 0 || saved._count.reports > 0,
        questions: saved.questions.map(toQuestionItem),
      };
    });
  }
}
