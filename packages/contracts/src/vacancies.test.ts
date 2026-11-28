import { describe, expect, it } from "vitest";
import {
  createJobRequestSchema,
  jobDetailSchema,
  listJobsQuerySchema,
  updateJobRequestSchema,
  upsertScorecardRequestSchema,
} from "./vacancies.js";

const reqIdA = "01890000-0000-7000-8000-000000000001";
const reqIdB = "01890000-0000-7000-8000-000000000002";

describe("vacancy and scorecard contracts (B2.1)", () => {
  it("normalizes createJobRequest defaults and strips smuggled organizationId", () => {
    const parsed = createJobRequestSchema.parse({
      title: "  Backend dasturchi  ",
      description: "  Node.js va PostgreSQL tajribasi kerak. ",
      organizationId: "01890000-0000-7000-8000-000000000099",
      requirements: [
        { text: "  TypeScript 3+ yil ", kind: "MANDATORY", weight: 3 },
        { text: "Docker asoslari", kind: "OPTIONAL" },
      ],
    });

    expect(parsed).toEqual({
      title: "Backend dasturchi",
      description: "Node.js va PostgreSQL tajribasi kerak.",
      status: "DRAFT",
      requirements: [
        { text: "TypeScript 3+ yil", kind: "MANDATORY", weight: 3 },
        { text: "Docker asoslari", kind: "OPTIONAL", weight: 1 },
      ],
    });
    expect(parsed).not.toHaveProperty("organizationId");
  });

  it("rejects invalid job fields, out-of-range weights, empty updates, and duplicate requirement IDs", () => {
    expect(createJobRequestSchema.safeParse({ title: "A", description: "Valid" }).success).toBe(false);
    expect(createJobRequestSchema.safeParse({ title: "Valid", description: "   " }).success).toBe(false);
    expect(
      createJobRequestSchema.safeParse({
        title: "Valid",
        description: "Valid",
        requirements: [{ text: "TypeScript", kind: "MANDATORY", weight: 0 }],
      }).success,
    ).toBe(false);
    expect(
      createJobRequestSchema.safeParse({
        title: "Valid",
        description: "Valid",
        requirements: [{ text: "TypeScript", kind: "MANDATORY", weight: 11 }],
      }).success,
    ).toBe(false);

    expect(updateJobRequestSchema.safeParse({}).success).toBe(false);
    expect(
      updateJobRequestSchema.safeParse({
        requirements: [
          { id: reqIdA, text: "First", kind: "MANDATORY", weight: 2 },
          { id: reqIdA.toUpperCase(), text: "Duplicate", kind: "OPTIONAL", weight: 1 },
        ],
      }).success,
    ).toBe(false);

    expect(
      updateJobRequestSchema.safeParse({
        status: "PUBLISHED",
        requirements: [
          { id: reqIdA, text: "First", kind: "MANDATORY", weight: 2 },
          { id: reqIdB, text: "Second", kind: "OPTIONAL", weight: 1 },
        ],
      }).success,
    ).toBe(true);
  });

  it("strips smuggled keys on listJobsQuerySchema and validates status enum", () => {
    expect(listJobsQuerySchema.parse({ organizationId: reqIdA })).toEqual({});
    expect(listJobsQuerySchema.parse({ status: "PUBLISHED" })).toEqual({ status: "PUBLISHED" });
    expect(listJobsQuerySchema.safeParse({ status: "ARCHIVED" }).success).toBe(false);
  });

  it("validates scorecard criteria, normalizes blank descriptions to null, and checks scale bounds", () => {
    const parsed = upsertScorecardRequestSchema.parse({
      name: "  Texnik suhbat mezonlari  ",
      description: "   ",
      organizationId: reqIdA,
      criteria: [
        {
          name: "  PostgreSQL va indekslar ",
          description: "  RLS va murakkab so'rovlar  ",
          weight: 4,
          jobRequirementId: reqIdA,
        },
        {
          name: "Muloqot aniqligi",
          description: "",
        },
      ],
    });

    expect(parsed).toEqual({
      name: "Texnik suhbat mezonlari",
      description: null,
      criteria: [
        {
          name: "PostgreSQL va indekslar",
          description: "RLS va murakkab so'rovlar",
          weight: 4,
          scaleMin: 1,
          scaleMax: 5,
          jobRequirementId: reqIdA,
        },
        {
          name: "Muloqot aniqligi",
          description: null,
          weight: 1,
          scaleMin: 1,
          scaleMax: 5,
          jobRequirementId: null,
        },
      ],
    });
    expect(parsed).not.toHaveProperty("organizationId");

    expect(upsertScorecardRequestSchema.safeParse({ name: "Mezonlar", criteria: [] }).success).toBe(false);
    expect(
      upsertScorecardRequestSchema.safeParse({
        name: "Mezonlar",
        criteria: [{ name: "Bad scale", scaleMin: 5, scaleMax: 5 }],
      }).success,
    ).toBe(false);
  });

  it("enforces data minimization on jobDetailSchema so organizationId cannot leak", () => {
    const validDetail = {
      id: reqIdA,
      title: "Backend dasturchi",
      description: "Tavsif",
      status: "PUBLISHED" as const,
      version: 2,
      createdById: reqIdB,
      createdAt: "2026-11-28T10:00:00.000Z",
      updatedAt: "2026-11-28T11:00:00.000Z",
      requirements: [
        {
          id: reqIdB,
          text: "PostgreSQL",
          kind: "MANDATORY" as const,
          weight: 3,
          position: 1,
          createdAt: "2026-11-28T10:00:00.000Z",
        },
      ],
      scorecard: null,
    };
    expect(jobDetailSchema.safeParse(validDetail).success).toBe(true);
    expect(jobDetailSchema.safeParse({ ...validDetail, organizationId: reqIdA }).success).toBe(false);
  });
});
