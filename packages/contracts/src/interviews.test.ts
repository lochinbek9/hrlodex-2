import { describe, expect, it } from "vitest";
import {
  INTERVIEW_AI_CONSENT_VERSION,
  INTERVIEW_RECORDING_CONSENT_VERSION,
  candidateInterviewViewSchema,
  claimCandidateInterviewRequestSchema,
  createCandidateApplicationRequestSchema,
  createInterviewSessionRequestSchema,
  submitCandidateConsentsRequestSchema,
} from "./interviews.js";
import { upsertInterviewQuestionsRequestSchema } from "./vacancies.js";

const sampleId = "01890000-0000-7000-8000-000000000042";
const validToken = "A".repeat(43);

describe("interview questions, session, invitation, and consent contracts (B2.2)", () => {
  it("validates deterministic interview question configuration and strips smuggled organizationId", () => {
    const parsed = upsertInterviewQuestionsRequestSchema.parse({
      organizationId: sampleId,
      questions: [
        {
          promptText: "  PostgreSQL RLS qanday ishlashini amaliy misol bilan tushuntirib bering.  ",
          guidanceText: "   ",
          criterionId: sampleId,
        },
        {
          promptText: "Oxirgi loyihangizdagi murakkab xatolikni qanday aniqlagansiz?",
          guidanceText: " Aniq qadamlarni ayting ",
          maxAnswerSeconds: 180,
        },
      ],
    });

    expect(parsed).toEqual({
      questions: [
        {
          promptText: "PostgreSQL RLS qanday ishlashini amaliy misol bilan tushuntirib bering.",
          guidanceText: null,
          maxAnswerSeconds: 120,
          criterionId: sampleId,
        },
        {
          promptText: "Oxirgi loyihangizdagi murakkab xatolikni qanday aniqlagansiz?",
          guidanceText: "Aniq qadamlarni ayting",
          maxAnswerSeconds: 180,
          criterionId: null,
        },
      ],
    });
    expect(parsed).not.toHaveProperty("organizationId");

    expect(
      upsertInterviewQuestionsRequestSchema.safeParse({
        questions: [{ promptText: "abc" }],
      }).success,
    ).toBe(false);
    expect(
      upsertInterviewQuestionsRequestSchema.safeParse({
        questions: [{ promptText: "Valid question text", maxAnswerSeconds: 15 }],
      }).success,
    ).toBe(false);
    expect(
      upsertInterviewQuestionsRequestSchema.safeParse({
        questions: [{ promptText: "Valid question text", maxAnswerSeconds: 600 }],
      }).success,
    ).toBe(false);
  });

  it("normalizes candidate application input, strips organizationId, and validates interview TTL bounds", () => {
    const cand = createCandidateApplicationRequestSchema.parse({
      fullName: "  Sardor Rahimov ",
      email: "  Sardor.Rahimov@Example.TEST ",
      phone: "  +998901234567 ",
      organizationId: sampleId,
    });
    expect(cand).toEqual({
      fullName: "Sardor Rahimov",
      email: "sardor.rahimov@example.test",
      phone: "+998901234567",
    });
    expect(cand).not.toHaveProperty("organizationId");

    expect(createInterviewSessionRequestSchema.parse({})).toEqual({
      expiresInDays: 7,
      locale: "uz-Latn",
    });
    expect(createInterviewSessionRequestSchema.safeParse({ expiresInDays: 0 }).success).toBe(false);
    expect(createInterviewSessionRequestSchema.safeParse({ expiresInDays: 31 }).success).toBe(false);
  });

  it("validates 256-bit base64url candidate claim tokens and requires BOTH separate consents to be true", () => {
    expect(claimCandidateInterviewRequestSchema.parse({ token: validToken })).toEqual({ token: validToken });
    expect(claimCandidateInterviewRequestSchema.safeParse({ token: "short-token" }).success).toBe(false);
    expect(claimCandidateInterviewRequestSchema.safeParse({ token: `${"A".repeat(42)}!` }).success).toBe(false);

    expect(
      submitCandidateConsentsRequestSchema.safeParse({
        recordingConsent: true,
        aiProcessingConsent: false,
      }).success,
    ).toBe(false);
    expect(
      submitCandidateConsentsRequestSchema.safeParse({
        recordingConsent: false,
        aiProcessingConsent: true,
      }).success,
    ).toBe(false);
    expect(
      submitCandidateConsentsRequestSchema.parse({
        recordingConsent: true,
        aiProcessingConsent: true,
      }),
    ).toEqual({
      recordingConsent: true,
      aiProcessingConsent: true,
      locale: "uz-Latn",
    });
  });

  it("enforces strict data minimization on candidateInterviewViewSchema (rejecting leaked tenant or rubric fields)", () => {
    const view = {
      organizationName: "Demo Kompaniya",
      jobTitle: "Backend dasturchi",
      status: "INVITED" as const,
      locale: "uz-Latn",
      expiresAt: "2026-12-05T10:00:00.000Z",
      questionCount: 3,
      currentQuestionPosition: 1,
      consents: {
        recordingRequiredVersion: INTERVIEW_RECORDING_CONSENT_VERSION,
        aiProcessingRequiredVersion: INTERVIEW_AI_CONSENT_VERSION,
        recordingAccepted: false,
        aiProcessingAccepted: false,
        givenAt: null,
        withdrawnAt: null,
      },
      currentQuestion: null,
    };
    expect(candidateInterviewViewSchema.safeParse(view).success).toBe(true);
    expect(candidateInterviewViewSchema.safeParse({ ...view, organizationId: sampleId }).success).toBe(false);
    expect(candidateInterviewViewSchema.safeParse({ ...view, criteria: [] }).success).toBe(false);
  });
});
