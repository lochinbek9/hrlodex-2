import type { JobDetail, JobSummary, MeResponse } from "@hrlodex/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CandidateInvitationsCard,
  QuestionsEditorCard,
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
  buildCreateCandidatePayload,
  buildCreateJobPayload,
  buildJobsListPath,
  buildUpsertQuestionsPayload,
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
    questions: [
      {
        id: "01890000-0000-7000-8000-000000000501",
        promptText: "PostgreSQL RLS siyosatlarini amalda qanday qo'llagansiz?",
        guidanceText: null,
        maxAnswerSeconds: 120,
        position: 1,
        criterionId: "01890000-0000-7000-8000-000000000401",
        createdAt: "2026-11-28T08:35:00.000Z",
      },
    ],
  },
};

describe("1. vacancies navigation and route-level access control (B2.1 + B2.2)", () => {
  const user = { id: sampleJob.createdById, email: "hr@example.test", fullName: "HR User" };
  const orgId = "01890000-0000-7000-8000-000000000099";

  it("grants /vacancies navigation and interview scheduling capabilities to OWNER, HR_MANAGER, RECRUITER and defers HIRING_MANAGER", () => {
    for (const role of ["OWNER", "HR_MANAGER", "RECRUITER"] as const) {
      expect(getWorkspaceNavItems(role).some((i) => i.href === "/vacancies")).toBe(true);
      expect(getVacanciesCapabilities(role)).toEqual({
        canReadJobs: true,
        canWriteJobs: true,
        canReadApplications: true,
        canWriteCandidates: true,
        canScheduleInterviews: true,
      });

      const me: MeResponse = {
        user,
        activeOrganization: { organizationId: orgId, organizationName: "Org A", role },
        memberships: [{ organizationId: orgId, organizationName: "Org A", role }],
      };
      expect(resolveVacanciesPageAccess(me)).toMatchObject({ kind: "allowed", role });
    }

    expect(getWorkspaceNavItems("HIRING_MANAGER").some((i) => i.href === "/vacancies")).toBe(false);
    expect(getVacanciesCapabilities("HIRING_MANAGER")).toEqual({
      canReadJobs: false,
      canWriteJobs: false,
      canReadApplications: false,
      canWriteCandidates: false,
      canScheduleInterviews: false,
    });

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

describe("2. query serialization, payload validation, question validation, and candidate validation", () => {
  it("validates vacancy, scorecard, deterministic question, and candidate payloads without organizationId", () => {
    expect(buildJobsListPath("")).toBe("/jobs");
    expect(buildJobsListPath("PUBLISHED")).toBe("/jobs?status=PUBLISHED");

    const badJob = buildCreateJobPayload({
      title: "A",
      description: "",
      status: "DRAFT",
      requirements: [{ key: "k1", text: "X", kind: "MANDATORY", weight: "15" }],
    });
    expect(badJob.ok).toBe(false);

    const validJob = buildCreateJobPayload({
      title: "  Data tahlilchi ",
      description: " SQL va BI ",
      status: "PUBLISHED",
      requirements: [{ key: "k1", text: " SQL bilimi ", kind: "MANDATORY", weight: "3" }],
    });
    expect(validJob.ok).toBe(true);

    const seeded = seedCriteriaFromRequirements(sampleJob.requirements);
    const validScorecard = buildUpsertScorecardPayload({
      name: " Suhbat mezonlari ",
      description: "",
      criteria: seeded,
      validRequirementIds: new Set(sampleJob.requirements.map((r) => r.id)),
    });
    expect(validScorecard.ok).toBe(true);

    const badQuestion = buildUpsertQuestionsPayload({
      questions: [{ key: "q1", promptText: "abc", guidanceText: "", maxAnswerSeconds: "10", criterionId: "" }],
    });
    expect(badQuestion.ok).toBe(false);

    const validQuestions = buildUpsertQuestionsPayload({
      questions: [
        {
          key: "q1",
          promptText: "  PostgreSQL indekslarini tushuntiring ",
          guidanceText: "",
          maxAnswerSeconds: "120",
          criterionId: sampleJob.scorecard!.criteria[0]!.id,
        },
      ],
      validCriterionIds: new Set([sampleJob.scorecard!.criteria[0]!.id]),
    });
    expect(validQuestions).toEqual({
      ok: true,
      data: {
        questions: [
          {
            promptText: "PostgreSQL indekslarini tushuntiring",
            guidanceText: null,
            maxAnswerSeconds: 120,
            criterionId: sampleJob.scorecard!.criteria[0]!.id,
          },
        ],
      },
    });

    expect(buildCreateCandidatePayload({ fullName: "", email: "bad", phone: "" }).ok).toBe(false);
    expect(
      buildCreateCandidatePayload({
        fullName: " Aziza Nomzod ",
        email: " AZIZA@Example.TEST ",
        phone: " ",
      }),
    ).toEqual({
      ok: true,
      data: {
        fullName: "Aziza Nomzod",
        email: "aziza@example.test",
        phone: null,
      },
    });
  });
});

describe("3. UI state rendering for vacancies, scorecards, deterministic questions, and candidate invitations", () => {
  it("renders list states, locked scorecard notices, deterministic questions, and copyable candidate invite banner safely", () => {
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

    const jobCardHtml = renderToStaticMarkup(
      <VacancyRequirementsEditorCard
        job={sampleJob}
        canWrite={true}
        title={sampleJob.title}
        description={sampleJob.description}
        status={sampleJob.status}
        requirements={[]}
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
    expect(lockedScorecardHtml).toContain("yangi versiya (v2) yaratadi");

    const questionsHtml = renderToStaticMarkup(
      <QuestionsEditorCard
        scorecard={sampleJob.scorecard}
        savedCriteria={sampleJob.scorecard!.criteria}
        canWrite={true}
        questions={[
          {
            key: "q1",
            promptText: "RLS qanday ishlaydi?",
            guidanceText: "",
            maxAnswerSeconds: "120",
            criterionId: sampleJob.scorecard!.criteria[0]!.id,
          },
        ]}
        saving={false}
        formError={null}
        fieldErrors={{}}
        onAddQuestion={noop}
        onUpdateQuestion={noop}
        onMoveQuestion={noop}
        onRemoveQuestion={noop}
        onSubmit={noop}
      />,
    );
    expect(questionsHtml).toContain("RLS qanday ishlaydi?");

    const invitesHtml = renderToStaticMarkup(
      <CandidateInvitationsCard
        job={sampleJob}
        status="ready"
        applications={[]}
        canWriteCandidates={true}
        canScheduleInterviews={true}
        candidateName=""
        candidateEmail=""
        candidatePhone=""
        candidateSubmitting={false}
        candidateFormError={null}
        candidateFieldErrors={{}}
        pendingActionId={null}
        issuedInvite={{
          candidateEmail: "cand@example.test",
          inviteUrl: "http://localhost:3002/interview#token=abc",
        }}
        copiedInvite={false}
        listError={null}
        onCandidateNameChange={noop}
        onCandidateEmailChange={noop}
        onCandidatePhoneChange={noop}
        onCreateCandidate={noop}
        onScheduleInterview={noop}
        onReissueInvite={noop}
        onCancelInterview={noop}
        onCopyInviteUrl={noop}
        onDismissInviteUrl={noop}
        onRefresh={noop}
      />,
    );
    expect(invitesHtml).toContain("http://localhost:3002/interview#token=abc");
  });
});
