import { z } from "zod";
import { emailSchema, invitationTokenSchema } from "./auth.js";
import { interviewQuestionItemSchema } from "./vacancies.js";

export const interviewStatuses = [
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
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
  "PROCESSING_FAILED",
] as const;
export type InterviewStatusName = (typeof interviewStatuses)[number];

export const applicationStatuses = ["ACTIVE", "HIRED", "REJECTED", "WITHDRAWN"] as const;
export type ApplicationStatusName = (typeof applicationStatuses)[number];

export const supportedLocales = ["uz-Latn", "ru", "en"] as const;
export type SupportedLocale = (typeof supportedLocales)[number];

export const INTERVIEW_RECORDING_CONSENT_VERSION = "interview-recording-v1";
export const INTERVIEW_AI_CONSENT_VERSION = "interview-ai-processing-v1";
export const DEFAULT_INTERVIEW_INVITE_TTL_DAYS = 7;

export const applicationIdParamsSchema = z.object({
  applicationId: z.uuid(),
});
export type ApplicationIdParams = z.infer<typeof applicationIdParamsSchema>;

export const interviewIdParamsSchema = z.object({
  id: z.uuid(),
});
export type InterviewIdParams = z.infer<typeof interviewIdParamsSchema>;

const optionalPhoneSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((val) => {
    if (val === undefined || val === null) return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((val) => val === null || (val.length >= 5 && val.length <= 40), {
    message: "phone must be between 5 and 40 characters",
  });

/** Unknown keys (such as smuggled `organizationId`) are stripped automatically. */
export const createCandidateApplicationRequestSchema = z.object({
  fullName: z.string().trim().min(1, "required").max(120),
  email: emailSchema,
  phone: optionalPhoneSchema,
});
export type CreateCandidateApplicationRequest = z.infer<typeof createCandidateApplicationRequestSchema>;

export const createInterviewSessionRequestSchema = z.object({
  expiresInDays: z.number().int().min(1).max(30).default(DEFAULT_INTERVIEW_INVITE_TTL_DAYS),
  locale: z.enum(supportedLocales).default("uz-Latn"),
});
export type CreateInterviewSessionRequest = z.infer<typeof createInterviewSessionRequestSchema>;

export const reissueInterviewInvitationRequestSchema = z.object({
  expiresInDays: z.number().int().min(1).max(30).default(DEFAULT_INTERVIEW_INVITE_TTL_DAYS),
});
export type ReissueInterviewInvitationRequest = z.infer<typeof reissueInterviewInvitationRequestSchema>;

export const claimCandidateInterviewRequestSchema = z.object({
  token: invitationTokenSchema,
});
export type ClaimCandidateInterviewRequest = z.infer<typeof claimCandidateInterviewRequestSchema>;

/**
 * Both `RECORDING_CONSENT` and `AI_PROCESSING_CONSENT` must be explicitly accepted (`true`)
 * as separate fields before an interview can proceed.
 */
export const submitCandidateConsentsRequestSchema = z.object({
  recordingConsent: z.literal(true, { message: "recording consent is required" }),
  aiProcessingConsent: z.literal(true, { message: "AI processing consent is required" }),
  locale: z.enum(supportedLocales).default("uz-Latn"),
});
export type SubmitCandidateConsentsRequest = z.infer<typeof submitCandidateConsentsRequestSchema>;

export const candidateSummarySchema = z.strictObject({
  id: z.uuid(),
  fullName: z.string(),
  email: emailSchema,
  phone: z.string().nullable(),
});
export type CandidateSummary = z.infer<typeof candidateSummarySchema>;

export const interviewConsentStatusSchema = z.strictObject({
  recordingAccepted: z.boolean(),
  aiProcessingAccepted: z.boolean(),
  recordingVersion: z.string().nullable(),
  aiProcessingVersion: z.string().nullable(),
  givenAt: z.iso.datetime().nullable(),
  withdrawnAt: z.iso.datetime().nullable(),
});
export type InterviewConsentStatus = z.infer<typeof interviewConsentStatusSchema>;

export const interviewSummarySchema = z.strictObject({
  id: z.uuid(),
  applicationId: z.uuid(),
  scorecardId: z.uuid(),
  scorecardVersion: z.number().int(),
  status: z.enum(interviewStatuses),
  locale: z.string(),
  currentQuestionPosition: z.number().int(),
  expiresAt: z.iso.datetime().nullable(),
  consentedAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type InterviewSummary = z.infer<typeof interviewSummarySchema>;

export const applicationItemSchema = z.strictObject({
  id: z.uuid(),
  jobId: z.uuid(),
  status: z.enum(applicationStatuses),
  createdAt: z.iso.datetime(),
  candidate: candidateSummarySchema,
  latestInterview: interviewSummarySchema.nullable(),
});
export type ApplicationItem = z.infer<typeof applicationItemSchema>;

export const applicationListResponseSchema = z.strictObject({
  items: z.array(applicationItemSchema),
});
export type ApplicationListResponse = z.infer<typeof applicationListResponseSchema>;

export const createInterviewSessionResponseSchema = z.strictObject({
  interview: interviewSummarySchema,
  inviteUrl: z.string().url(),
});
export type CreateInterviewSessionResponse = z.infer<typeof createInterviewSessionResponseSchema>;

export const interviewDetailSchema = z.strictObject({
  id: z.uuid(),
  jobId: z.uuid(),
  jobTitle: z.string(),
  applicationId: z.uuid(),
  candidate: candidateSummarySchema,
  scorecardId: z.uuid(),
  scorecardVersion: z.number().int(),
  status: z.enum(interviewStatuses),
  locale: z.string(),
  currentQuestionPosition: z.number().int(),
  expiresAt: z.iso.datetime().nullable(),
  consentedAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  consents: interviewConsentStatusSchema,
  questions: z.array(interviewQuestionItemSchema),
});
export type InterviewDetail = z.infer<typeof interviewDetailSchema>;

export const candidatePromptQuestionSchema = z.strictObject({
  id: z.uuid(),
  position: z.number().int(),
  promptText: z.string(),
  guidanceText: z.string().nullable(),
  maxAnswerSeconds: z.number().int(),
});
export type CandidatePromptQuestion = z.infer<typeof candidatePromptQuestionSchema>;

/**
 * Minimized payload returned to the Candidate Portal for the single scoped interview.
 * Never includes organizationId, other candidates/vacancies, rubric weights, criteria, or HR notes.
 */
export const candidateInterviewViewSchema = z.strictObject({
  organizationName: z.string(),
  jobTitle: z.string(),
  status: z.enum(interviewStatuses),
  locale: z.string(),
  expiresAt: z.iso.datetime().nullable(),
  questionCount: z.number().int(),
  currentQuestionPosition: z.number().int(),
  consents: z.strictObject({
    recordingRequiredVersion: z.string(),
    aiProcessingRequiredVersion: z.string(),
    recordingAccepted: z.boolean(),
    aiProcessingAccepted: z.boolean(),
    givenAt: z.iso.datetime().nullable(),
    withdrawnAt: z.iso.datetime().nullable(),
  }),
  currentQuestion: candidatePromptQuestionSchema.nullable(),
});
export type CandidateInterviewView = z.infer<typeof candidateInterviewViewSchema>;
