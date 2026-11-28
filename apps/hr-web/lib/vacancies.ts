import {
  createJobRequestSchema,
  jobStatuses,
  permissionScope,
  requirementKinds,
  updateJobRequestSchema,
  upsertScorecardRequestSchema,
  type CreateJobRequest,
  type JobRequirementItem,
  type JobStatusName,
  type MeResponse,
  type MembershipRoleName,
  type RequirementKindName,
  type ScorecardDetail,
  type UpdateJobRequest,
  type UpsertScorecardRequest,
} from "@hrlodex/contracts";

export const JOB_STATUS_LABELS: Record<JobStatusName, string> = {
  DRAFT: "Qoralama",
  PUBLISHED: "E'lon qilingan",
  CLOSED: "Yopilgan",
};

export const REQUIREMENT_KIND_LABELS: Record<RequirementKindName, string> = {
  MANDATORY: "Majburiy",
  OPTIONAL: "Ixtiyoriy",
};

export interface VacanciesCapabilities {
  canReadJobs: boolean;
  canWriteJobs: boolean;
}

/**
 * Evaluates vacancy & evaluation-criteria capabilities for the caller's role.
 * Per B2.0 Approved Decision #4, assigned-scope (`HIRING_MANAGER`) access is deferred until B2.9
 * (`job_assignments`), so B2.1 admits organization-wide (`"all"`) scope holders only.
 */
export function getVacanciesCapabilities(role: MembershipRoleName | null | undefined): VacanciesCapabilities {
  return {
    canReadJobs: permissionScope(role, "jobs.read") === "all",
    canWriteJobs: permissionScope(role, "jobs.write") === "all",
  };
}

export type VacanciesPageAccess =
  | {
      kind: "allowed";
      organizationId: string;
      organizationName: string;
      role: MembershipRoleName;
      capabilities: VacanciesCapabilities;
    }
  | { kind: "no-organization" }
  | { kind: "forbidden"; role: MembershipRoleName };

export function resolveVacanciesPageAccess(me: MeResponse): VacanciesPageAccess {
  if (!me.activeOrganization) {
    return { kind: "no-organization" };
  }
  const { organizationId, organizationName, role } = me.activeOrganization;
  const capabilities = getVacanciesCapabilities(role);
  if (!capabilities.canReadJobs) {
    return { kind: "forbidden", role };
  }
  return {
    kind: "allowed",
    organizationId,
    organizationName,
    role,
    capabilities,
  };
}

/** Serializes GET /jobs query parameters without ever sending client-supplied `organizationId`. */
export function buildJobsListPath(status: "" | JobStatusName = ""): string {
  if (status && (jobStatuses as readonly string[]).includes(status)) {
    const params = new URLSearchParams({ status });
    return `/jobs?${params.toString()}`;
  }
  return "/jobs";
}

export interface RequirementDraftRow {
  key: string;
  id?: string | undefined;
  text: string;
  kind: RequirementKindName;
  weight: string;
}

export interface CriterionDraftRow {
  key: string;
  name: string;
  description: string;
  weight: string;
  jobRequirementId: string;
}

export type ValidationOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; message: string; fields: Record<string, string> };

function parsePositiveWeight(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

export function buildCreateJobPayload(input: {
  title: string;
  description: string;
  status: string;
  requirements: readonly RequirementDraftRow[];
}): ValidationOutcome<CreateJobRequest> {
  const fields: Record<string, string> = {};
  if (input.title.trim().length < 2) {
    fields.title = "Lavozim nomi kamida 2 ta belgidan iborat bo'lishi kerak.";
  }
  if (input.description.trim().length < 1) {
    fields.description = "Vakansiya tavsifini kiriting.";
  }
  if (!(jobStatuses as readonly string[]).includes(input.status)) {
    fields.status = "Tanlangan holat noto'g'ri.";
  }

  const mappedRequirements = input.requirements.map((row, idx) => {
    const weight = parsePositiveWeight(row.weight);
    if (row.text.trim().length < 2) {
      fields[`requirements.${idx}.text`] = "Talab matni kamida 2 ta belgidan iborat bo'lishi kerak.";
    }
    if (!(requirementKinds as readonly string[]).includes(row.kind)) {
      fields[`requirements.${idx}.kind`] = "Talab turi noto'g'ri.";
    }
    if (!Number.isInteger(weight) || weight < 1 || weight > 10) {
      fields[`requirements.${idx}.weight`] = "Vazn 1 dan 10 gacha bo'lgan butun son bo'lishi kerak.";
    }
    return {
      ...(row.id ? { id: row.id } : {}),
      text: row.text,
      kind: row.kind,
      weight,
    };
  });

  if (Object.keys(fields).length > 0) {
    return {
      ok: false,
      message: "Vakansiya ma'lumotlarini tekshiring.",
      fields,
    };
  }

  const parsed = createJobRequestSchema.safeParse({
    title: input.title,
    description: input.description,
    status: input.status,
    requirements: mappedRequirements,
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: "Vakansiya ma'lumotlarini tekshiring.",
      fields,
    };
  }
  return { ok: true, data: parsed.data };
}

export function buildUpdateJobPayload(input: {
  title: string;
  description: string;
  status: string;
  requirements: readonly RequirementDraftRow[];
}): ValidationOutcome<UpdateJobRequest> {
  const base = buildCreateJobPayload(input);
  if (!base.ok) {
    return base;
  }
  const parsed = updateJobRequestSchema.safeParse(base.data);
  if (!parsed.success) {
    return {
      ok: false,
      message: "Vakansiya ma'lumotlarini tekshiring.",
      fields: {},
    };
  }
  return { ok: true, data: parsed.data };
}

export function buildUpsertScorecardPayload(input: {
  name: string;
  description: string;
  criteria: readonly CriterionDraftRow[];
  validRequirementIds?: ReadonlySet<string>;
}): ValidationOutcome<UpsertScorecardRequest> {
  const fields: Record<string, string> = {};
  if (input.name.trim().length < 2) {
    fields.name = "Mezonlar to'plami nomi kamida 2 ta belgidan iborat bo'lishi kerak.";
  }
  if (input.criteria.length === 0) {
    fields.criteria = "Kamida bitta baholash mezoni qo'shing.";
  }

  const mappedCriteria = input.criteria.map((row, idx) => {
    const weight = parsePositiveWeight(row.weight);
    if (row.name.trim().length < 2) {
      fields[`criteria.${idx}.name`] = "Mezon nomi kamida 2 ta belgidan iborat bo'lishi kerak.";
    }
    if (!Number.isInteger(weight) || weight < 1 || weight > 10) {
      fields[`criteria.${idx}.weight`] = "Vazn 1 dan 10 gacha bo'lgan butun son bo'lishi kerak.";
    }
    const reqId = row.jobRequirementId.trim();
    if (reqId && input.validRequirementIds && !input.validRequirementIds.has(reqId)) {
      fields[`criteria.${idx}.jobRequirementId`] = "Tanlangan vakansiya talabi topilmadi.";
    }
    return {
      name: row.name,
      description: row.description,
      weight,
      scaleMin: 1,
      scaleMax: 5,
      jobRequirementId: reqId ? reqId : null,
    };
  });

  if (Object.keys(fields).length > 0) {
    return {
      ok: false,
      message: "Baholash mezonlari ma'lumotlarini tekshiring.",
      fields,
    };
  }

  const parsed = upsertScorecardRequestSchema.safeParse({
    name: input.name,
    description: input.description,
    criteria: mappedCriteria,
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: "Baholash mezonlari ma'lumotlarini tekshiring.",
      fields,
    };
  }
  return { ok: true, data: parsed.data };
}

/** Converts current vacancy requirements into editable evaluation-criterion draft rows. */
export function seedCriteriaFromRequirements(
  requirements: readonly JobRequirementItem[],
): CriterionDraftRow[] {
  return requirements.map((req, index) => ({
    key: `seed-${req.id}-${index}`,
    name: req.text.slice(0, 160),
    description:
      req.kind === "MANDATORY"
        ? "Majburiy talab bo'yicha amaliy dalil va aniq misollar"
        : "Qo'shimcha ustunlik beruvchi tajriba",
    weight: String(req.weight),
    jobRequirementId: req.id,
  }));
}

export function mapRequirementsToDraft(requirements: readonly JobRequirementItem[]): RequirementDraftRow[] {
  return requirements.map((req) => ({
    key: `req-${req.id}`,
    id: req.id,
    text: req.text,
    kind: req.kind,
    weight: String(req.weight),
  }));
}

export function mapScorecardToDraft(scorecard: ScorecardDetail | null, jobTitle: string): {
  name: string;
  description: string;
  criteria: CriterionDraftRow[];
} {
  if (!scorecard) {
    return {
      name: `${jobTitle} — Baholash mezonlari`,
      description: "",
      criteria: [],
    };
  }
  return {
    name: scorecard.name,
    description: scorecard.description ?? "",
    criteria: scorecard.criteria.map((criterion) => ({
      key: `crit-${criterion.id}`,
      name: criterion.name,
      description: criterion.description ?? "",
      weight: String(criterion.weight),
      jobRequirementId: criterion.jobRequirementId ?? "",
    })),
  };
}
