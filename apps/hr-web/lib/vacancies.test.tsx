import type { JobDetail, JobSummary, MeResponse } from "@hrlodex/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ScorecardEditorCard,
  VacancyRequirementsEditorCard,
} from "../app/vacancies/[id]/vacancy-detail-content";
import {
  VacanciesAccessDeniedCard,
  VacanciesListCard,
} from "../app/vacancies/vacancies-content";
import { WorkspaceNav } from "../app/workspace-nav";
import { getWorkspaceNavItems } from "./audit-logs";
import {
  buildCreateJobPayload,
  buildJobsListPath,
  buildUpsertScorecardPayload,
  getVacanciesCapabilities,
  resolveVacanciesPageAccess,
  seedCriteriaFromRequirements,
} from "./vacancies";

const noop = () => undefined;

const sampleJob: JobDetail = {
  id: "01890000-0000-7000-8000-000000000101",
  title: "Backend dasturchi",
  description: "Node.js va PostgreSQL",
  status: "PUBLISHED",
  version: 2,
  createdById: "01890000-0000-7000-8000-000000000010",
  createdAt: "2026-11-28T08:00:00.000Z",
  updatedAt: "2026-11-28T09:00:00.000Z",
  requirements: [
    {
      id: "01890000-0000-7000-8000-000000000201",
      text: "PostgreSQL RLS tajribasi",
      kind: "MANDATORY",
      weight: 4,
      position: 1,
      createdAt: "2026-11-28T08:00:00.000Z",
    },
    {
      id: "01890000-0000-7000-8000-000000000202",
      text: "Docker konteynerlar",
      kind: "OPTIONAL",
      weight: 2,
      position: 2,
      createdAt: "2026-11-28T08:00:00.000Z",
    },
  ],
  scorecard: {
    id: "01890000-0000-7000-8000-000000000301",
    jobId: "01890000-0000-7000-8000-000000000101",
    name: "Texnik baholash",
    description: "Asosiy mezonlar",
    version: 1,
    isLocked: true,
    createdAt: "2026-11-28T08:30:00.000Z",
    criteria: [
      {
        id: "01890000-0000-7000-8000-000000000401",
        name: "PostgreSQL RLS tajribasi",
        description: "Amaliy misol",
        weight: 4,
        scaleMin: 1,
        scaleMax: 5,
        position: 1,
        jobRequirementId: "01890000-0000-7000-8000-000000000201",
      },
    ],
  },
};

describe("1. vacancies navigation and route-level access control (B2.1)", () => {
  const user = { id: sampleJob.createdById, email: "hr@example.test", fullName: "HR User" };
  const orgId = "01890000-0000-7000-8000-000000000099";

  it("grants /vacancies navigation and write access to OWNER, HR_MANAGER, RECRUITER and defers HIRING_MANAGER (B2.9)", () => {
    for (const role of ["OWNER", "HR_MANAGER", "RECRUITER"] as const) {
      expect(getWorkspaceNavItems(role).some((i) => i.href === "/vacancies")).toBe(true);
      expect(getVacanciesCapabilities(role)).toEqual({ canReadJobs: true, canWriteJobs: true });

      const me: MeResponse = {
        user,
        activeOrganization: { organizationId: orgId, organizationName: "Org A", role },
        memberships: [{ organizationId: orgId, organizationName: "Org A", role }],
      };
      expect(resolveVacanciesPageAccess(me)).toMatchObject({ kind: "allowed", role });
    }

    // HIRING_MANAGER holds assigned-scope jobs.read, deferred to B2.9 per Product Decision #4.
    expect(getWorkspaceNavItems("HIRING_MANAGER").some((i) => i.href === "/vacancies")).toBe(false);
    expect(getVacanciesCapabilities("HIRING_MANAGER")).toEqual({ canReadJobs: false, canWriteJobs: false });

    const hmMe: MeResponse = {
      user,
      activeOrganization: { organizationId: orgId, organizationName: "Org A", role: "HIRING_MANAGER" },
      memberships: [{ organizationId: orgId, organizationName: "Org A", role: "HIRING_MANAGER" }],
    };
    expect(resolveVacanciesPageAccess(hmMe)).toEqual({ kind: "forbidden", role: "HIRING_MANAGER" });

    const noOrgMe: MeResponse = { user, activeOrganization: null, memberships: [] };
    expect(resolveVacanciesPageAccess(noOrgMe)).toEqual({ kind: "no-organization" });

    const navHtml = renderToStaticMarkup(<WorkspaceNav activePath="/vacancies" role="RECRUITER" />);
    expect(navHtml).toContain('href="/vacancies"');
    expect(navHtml).toContain("Vakansiyalar");

    const deniedHtml = renderToStaticMarkup(<VacanciesAccessDeniedCard reason="forbidden" role="HIRING_MANAGER" />);
    expect(deniedHtml).toContain("Ruxsat yo&#x27;q");
    expect(deniedHtml).toContain("Bo&#x27;lim rahbari");
  });
});

describe("2. query serialization, payload validation, and requirement-to-criterion seeding", () => {
  it("builds /jobs query paths without organizationId and validates vacancy & scorecard forms", () => {
    expect(buildJobsListPath("")).toBe("/jobs");
    expect(buildJobsListPath("PUBLISHED")).toBe("/jobs?status=PUBLISHED");
    expect(buildJobsListPath("PUBLISHED")).not.toContain("organizationId");

    const badJob = buildCreateJobPayload({
      title: "A",
      description: "",
      status: "DRAFT",
      requirements: [{ key: "k1", text: "X", kind: "MANDATORY", weight: "15" }],
    });
    expect(badJob.ok).toBe(false);
    if (!badJob.ok) {
      expect(badJob.fields.title).toBeDefined();
      expect(badJob.fields.description).toBeDefined();
      expect(badJob.fields["requirements.0.text"]).toBeDefined();
      expect(badJob.fields["requirements.0.weight"]).toBeDefined();
    }

    const validJob = buildCreateJobPayload({
      title: "  Data tahlilchi ",
      description: " SQL va BI ",
      status: "PUBLISHED",
      requirements: [{ key: "k1", text: " SQL bilimi ", kind: "MANDATORY", weight: "3" }],
    });
    expect(validJob).toEqual({
      ok: true,
      data: {
        title: "Data tahlilchi",
        description: "SQL va BI",
        status: "PUBLISHED",
        requirements: [{ text: "SQL bilimi", kind: "MANDATORY", weight: 3 }],
      },
    });

    const seeded = seedCriteriaFromRequirements(sampleJob.requirements);
    expect(seeded).toHaveLength(2);
    expect(seeded[0]?.jobRequirementId).toBe(sampleJob.requirements[0]!.id);
    expect(seeded[0]?.weight).toBe("4");

    const validScorecard = buildUpsertScorecardPayload({
      name: " Suhbat mezonlari ",
      description: "",
      criteria: seeded,
      validRequirementIds: new Set(sampleJob.requirements.map((r) => r.id)),
    });
    expect(validScorecard.ok).toBe(true);
    if (validScorecard.ok) {
      expect(validScorecard.data.criteria).toHaveLength(2);
      expect(validScorecard.data.description).toBeNull();
    }
  });
});

describe("3. UI state rendering, locked-scorecard version warning, and XSS safety", () => {
  it("renders list states, vacancy detail requirements, and locked scorecard auto-versioning notice safely", () => {
    const summary: JobSummary = {
      id: sampleJob.id,
      title: "<script>alert(1)</script> Backend",
      status: "PUBLISHED",
      version: 2,
      requirementCount: 2,
      hasScorecard: true,
      scorecardVersion: 1,
      createdAt: sampleJob.createdAt,
      updatedAt: sampleJob.updatedAt,
    };

    const listHtml = renderToStaticMarkup(
      <VacanciesListCard
        status="ready"
        items={[summary]}
        statusFilter=""
        errorMessage={null}
        onStatusFilterChange={noop}
        onRefresh={noop}
      />,
    );
    expect(listHtml).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Backend");
    expect(listHtml).not.toContain("<script>");
    expect(listHtml).toContain("Sozlangan (v1)");
    expect(listHtml).toContain(`href="/vacancies/${sampleJob.id}"`);

    const jobCardHtml = renderToStaticMarkup(
      <VacancyRequirementsEditorCard
        job={sampleJob}
        canWrite={true}
        title={sampleJob.title}
        description={sampleJob.description}
        status={sampleJob.status}
        requirements={[
          {
            key: "r1",
            id: sampleJob.requirements[0]!.id,
            text: sampleJob.requirements[0]!.text,
            kind: "MANDATORY",
            weight: "4",
          },
        ]}
        saving={false}
        formError={null}
        fieldErrors={{}}
        onTitleChange={noop}
        onDescriptionChange={noop}
        onStatusChange={noop}
        onAddRequirement={noop}
        onUpdateRequirement={noop}
        onMoveRequirement={noop}
        onRemoveRequirement={noop}
        onSubmit={noop}
      />,
    );
    expect(jobCardHtml).toContain("Versiya v2");
    expect(jobCardHtml).toContain("PostgreSQL RLS tajribasi");

    const lockedScorecardHtml = renderToStaticMarkup(
      <ScorecardEditorCard
        scorecard={sampleJob.scorecard}
        savedRequirements={sampleJob.requirements}
        canWrite={true}
        name="Texnik baholash"
        description="Asosiy mezonlar"
        criteria={seedCriteriaFromRequirements(sampleJob.requirements)}
        saving={false}
        formError={null}
        fieldErrors={{}}
        onNameChange={noop}
        onDescriptionChange={noop}
        onSeedFromRequirements={noop}
        onAddCriterion={noop}
        onUpdateCriterion={noop}
        onMoveCriterion={noop}
        onRemoveCriterion={noop}
        onSubmit={noop}
      />,
    );
    expect(lockedScorecardHtml).toContain("Mezonlar v1");
    expect(lockedScorecardHtml).toContain("yangi versiya (v2) yaratadi");
  });
});
