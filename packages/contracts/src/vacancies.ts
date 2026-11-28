import { z } from "zod";

export const jobStatuses = ["DRAFT", "PUBLISHED", "CLOSED"] as const;
export type JobStatusName = (typeof jobStatuses)[number];

export const requirementKinds = ["MANDATORY", "OPTIONAL"] as const;
export type RequirementKindName = (typeof requirementKinds)[number];

export const MIN_REQUIREMENT_WEIGHT = 1;
export const MAX_REQUIREMENT_WEIGHT = 10;
export const MAX_JOB_REQUIREMENTS = 30;
export const MAX_SCORECARD_CRITERIA = 30;
export const MAX_INTERVIEW_QUESTIONS = 25;
export const MIN_ANSWER_SECONDS = 30;
export const MAX_ANSWER_SECONDS = 300;
export const DEFAULT_ANSWER_SECONDS = 120;

export const jobIdSchema = z.uuid();

export const jobIdParamsSchema = z.object({
  id: jobIdSchema,
});
export type JobIdParams = z.infer<typeof jobIdParamsSchema>;

/** Unknown query keys (such as a smuggled `organizationId`) are stripped automatically. */
export const listJobsQuerySchema = z.object({
  status: z.enum(jobStatuses).optional(),
});
export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;

export const jobRequirementInputSchema = z.object({
  id: z.uuid().optional(),
  text: z.string().trim().min(2, "must be at least 2 characters").max(500),
  kind: z.enum(requirementKinds),
  weight: z.number().int().min(MIN_REQUIREMENT_WEIGHT).max(MAX_REQUIREMENT_WEIGHT).default(1),
});
export type JobRequirementInput = z.infer<typeof jobRequirementInputSchema>;

function hasUniqueRequirementIds(items: readonly { id?: string | undefined }[]): boolean {
  const seen = new Set<string>();
  for (const item of items) {
    if (item.id !== undefined) {
      const normalized = item.id.toLowerCase();
      if (seen.has(normalized)) {
        return false;
      }
      seen.add(normalized);
    }
  }
  return true;
}

export const createJobRequestSchema = z
  .object({
    title: z.string().trim().min(2, "must be at least 2 characters").max(160),
    description: z.string().trim().min(1, "required").max(5000),
    status: z.enum(jobStatuses).default("DRAFT"),
    requirements: z.array(jobRequirementInputSchema).max(MAX_JOB_REQUIREMENTS).default([]),
  })
  .refine((val) => hasUniqueRequirementIds(val.requirements), {
    path: ["requirements"],
    message: "duplicate requirement ids are not allowed",
  });
export type CreateJobRequest = z.infer<typeof createJobRequestSchema>;

export const updateJobRequestSchema = z
  .object({
    title: z.string().trim().min(2, "must be at least 2 characters").max(160).optional(),
    description: z.string().trim().min(1, "required").max(5000).optional(),
    status: z.enum(jobStatuses).optional(),
    requirements: z.array(jobRequirementInputSchema).max(MAX_JOB_REQUIREMENTS).optional(),
  })
  .refine(
    (val) =>
      val.title !== undefined ||
      val.description !== undefined ||
      val.status !== undefined ||
      val.requirements !== undefined,
    { message: "at least one field must be provided" },
  )
  .refine((val) => val.requirements === undefined || hasUniqueRequirementIds(val.requirements), {
    path: ["requirements"],
    message: "duplicate requirement ids are not allowed",
  });
export type UpdateJobRequest = z.infer<typeof updateJobRequestSchema>;

const optionalNormalizedDescriptionSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined || value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((value) => value === null || value.length <= 1000, {
    message: "must be at most 1000 characters",
  });

export const scorecardCriterionInputSchema = z
  .object({
    id: z.uuid().optional(),
    name: z.string().trim().min(2, "must be at least 2 characters").max(160),
    description: optionalNormalizedDescriptionSchema,
    weight: z.number().int().min(MIN_REQUIREMENT_WEIGHT).max(MAX_REQUIREMENT_WEIGHT).default(1),
    scaleMin: z.number().int().min(1).max(5).default(1),
    scaleMax: z.number().int().min(2).max(10).default(5),
    jobRequirementId: z
      .union([z.uuid(), z.null()])
      .optional()
      .transform((value) => value ?? null),
  })
  .refine((criterion) => criterion.scaleMin < criterion.scaleMax, {
    path: ["scaleMax"],
    message: "scaleMax must be greater than scaleMin",
  });
export type ScorecardCriterionInput = z.infer<typeof scorecardCriterionInputSchema>;

export const upsertScorecardRequestSchema = z
  .object({
    name: z.string().trim().min(2, "must be at least 2 characters").max(160),
    description: optionalNormalizedDescriptionSchema,
    criteria: z
      .array(scorecardCriterionInputSchema)
      .min(1, "at least one criterion is required")
      .max(MAX_SCORECARD_CRITERIA),
  })
  .refine((val) => hasUniqueRequirementIds(val.criteria), {
    path: ["criteria"],
    message: "duplicate criterion ids are not allowed",
  });
export type UpsertScorecardRequest = z.infer<typeof upsertScorecardRequestSchema>;

const optionalGuidanceSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined || value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((value) => value === null || value.length <= 500, {
    message: "must be at most 500 characters",
  });

export const interviewQuestionInputSchema = z.object({
  promptText: z.string().trim().min(5, "must be at least 5 characters").max(1000),
  guidanceText: optionalGuidanceSchema,
  maxAnswerSeconds: z
    .number()
    .int()
    .min(MIN_ANSWER_SECONDS)
    .max(MAX_ANSWER_SECONDS)
    .default(DEFAULT_ANSWER_SECONDS),
  criterionId: z
    .union([z.uuid(), z.null()])
    .optional()
    .transform((value) => value ?? null),
});
export type InterviewQuestionInput = z.infer<typeof interviewQuestionInputSchema>;

export const upsertInterviewQuestionsRequestSchema = z.object({
  questions: z.array(interviewQuestionInputSchema).max(MAX_INTERVIEW_QUESTIONS),
});
export type UpsertInterviewQuestionsRequest = z.infer<typeof upsertInterviewQuestionsRequestSchema>;

export const interviewQuestionItemSchema = z.strictObject({
  id: z.uuid(),
  promptText: z.string(),
  guidanceText: z.string().nullable(),
  maxAnswerSeconds: z.number().int(),
  position: z.number().int(),
  criterionId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
export type InterviewQuestionItem = z.infer<typeof interviewQuestionItemSchema>;

export const interviewQuestionsResponseSchema = z.strictObject({
  scorecardId: z.uuid().nullable(),
  version: z.number().int().nullable(),
  isLocked: z.boolean(),
  questions: z.array(interviewQuestionItemSchema),
});
export type InterviewQuestionsResponse = z.infer<typeof interviewQuestionsResponseSchema>;

export const jobRequirementItemSchema = z.strictObject({
  id: z.uuid(),
  text: z.string(),
  kind: z.enum(requirementKinds),
  weight: z.number().int(),
  position: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type JobRequirementItem = z.infer<typeof jobRequirementItemSchema>;

export const scorecardCriterionItemSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  weight: z.number().int(),
  scaleMin: z.number().int(),
  scaleMax: z.number().int(),
  position: z.number().int(),
  jobRequirementId: z.uuid().nullable(),
});
export type ScorecardCriterionItem = z.infer<typeof scorecardCriterionItemSchema>;

export const scorecardDetailSchema = z.strictObject({
  id: z.uuid(),
  jobId: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  version: z.number().int(),
  isLocked: z.boolean(),
  createdAt: z.iso.datetime(),
  criteria: z.array(scorecardCriterionItemSchema),
  questions: z.array(interviewQuestionItemSchema),
});
export type ScorecardDetail = z.infer<typeof scorecardDetailSchema>;

export const scorecardResponseSchema = z.strictObject({
  scorecard: scorecardDetailSchema.nullable(),
});
export type ScorecardResponse = z.infer<typeof scorecardResponseSchema>;

export const jobSummarySchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  status: z.enum(jobStatuses),
  version: z.number().int(),
  requirementCount: z.number().int(),
  hasScorecard: z.boolean(),
  scorecardVersion: z.number().int().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type JobSummary = z.infer<typeof jobSummarySchema>;

export const jobListResponseSchema = z.strictObject({
  items: z.array(jobSummarySchema),
});
export type JobListResponse = z.infer<typeof jobListResponseSchema>;

export const jobDetailSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  description: z.string(),
  status: z.enum(jobStatuses),
  version: z.number().int(),
  createdById: z.uuid(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  requirements: z.array(jobRequirementItemSchema),
  scorecard: scorecardDetailSchema.nullable(),
});
export type JobDetail = z.infer<typeof jobDetailSchema>;
