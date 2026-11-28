"use client";

import type {
  ApplicationItem,
  ApplicationListResponse,
  CreateInterviewSessionResponse,
  InterviewQuestionsResponse,
  InterviewSummary,
  JobDetail,
  JobStatusName,
  MeResponse,
  ScorecardResponse,
} from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../../lib/api-client";
import { ROLE_LABELS, createAuditRequestSequencer } from "../../../lib/audit-logs";
import {
  buildCreateCandidatePayload,
  buildUpdateJobPayload,
  buildUpsertQuestionsPayload,
  buildUpsertScorecardPayload,
  mapQuestionsToDraft,
  mapRequirementsToDraft,
  mapScorecardToDraft,
  resolveVacanciesPageAccess,
  seedCriteriaFromRequirements,
  type CriterionDraftRow,
  type QuestionDraftRow,
  type RequirementDraftRow,
} from "../../../lib/vacancies";
import { WorkspaceNav } from "../../workspace-nav";
import { VacanciesAccessDeniedCard, VacanciesFeedbackBanner, type ResourceStatus } from "../vacancies-content";
import {
  CandidateInvitationsCard,
  QuestionsEditorCard,
  ScorecardEditorCard,
  VacancyRequirementsEditorCard,
} from "./vacancy-detail-content";

type SessionState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; me: MeResponse };

type DetailLoadState =
  | { kind: "loading" }
  | { kind: "not-found" }
  | { kind: "error"; message: string }
  | { kind: "ready"; job: JobDetail };

export function VacancyDetailWorkspace({ jobId }: { jobId: string }) {
  const router = useRouter();
  const detailSeqRef = useRef<ReturnType<typeof createAuditRequestSequencer> | null>(null);
  const appsSeqRef = useRef<ReturnType<typeof createAuditRequestSequencer> | null>(null);
  const draftCounterRef = useRef(0);
  if (!detailSeqRef.current) detailSeqRef.current = createAuditRequestSequencer();
  if (!appsSeqRef.current) appsSeqRef.current = createAuditRequestSequencer();

  const [session, setSession] = useState<SessionState>({ kind: "loading" });
  const [detailState, setDetailState] = useState<DetailLoadState>({ kind: "loading" });
  const [reloadNonce, setReloadNonce] = useState(0);

  const [jobTitle, setJobTitle] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [jobStatus, setJobStatus] = useState<JobStatusName>("DRAFT");
  const [requirements, setRequirements] = useState<RequirementDraftRow[]>([]);
  const [jobSaving, setJobSaving] = useState(false);
  const [jobFormError, setJobFormError] = useState<string | null>(null);
  const [jobFieldErrors, setJobFieldErrors] = useState<Record<string, string>>({});

  const [scorecardName, setScorecardName] = useState("");
  const [scorecardDescription, setScorecardDescription] = useState("");
  const [criteria, setCriteria] = useState<CriterionDraftRow[]>([]);
  const [scorecardSaving, setScorecardSaving] = useState(false);
  const [scorecardFormError, setScorecardFormError] = useState<string | null>(null);
  const [scorecardFieldErrors, setScorecardFieldErrors] = useState<Record<string, string>>({});

  const [questions, setQuestions] = useState<QuestionDraftRow[]>([]);
  const [questionsSaving, setQuestionsSaving] = useState(false);
  const [questionsFormError, setQuestionsFormError] = useState<string | null>(null);
  const [questionsFieldErrors, setQuestionsFieldErrors] = useState<Record<string, string>>({});

  const [appsStatus, setAppsStatus] = useState<ResourceStatus>("initial-loading");
  const [applications, setApplications] = useState<ApplicationItem[]>([]);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [reloadAppsNonce, setReloadAppsNonce] = useState(0);
  const appsLoadedOnceRef = useRef(false);

  const [candidateName, setCandidateName] = useState("");
  const [candidateEmail, setCandidateEmail] = useState("");
  const [candidatePhone, setCandidatePhone] = useState("");
  const [candidateSubmitting, setCandidateSubmitting] = useState(false);
  const [candidateFormError, setCandidateFormError] = useState<string | null>(null);
  const [candidateFieldErrors, setCandidateFieldErrors] = useState<Record<string, string>>({});
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [issuedInvite, setIssuedInvite] = useState<{ candidateEmail: string; inviteUrl: string } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);

  const hydrateFromJob = useCallback((job: JobDetail) => {
    setJobTitle(job.title);
    setJobDescription(job.description);
    setJobStatus(job.status);
    setRequirements(mapRequirementsToDraft(job.requirements));
    setJobFormError(null);
    setJobFieldErrors({});

    const scDraft = mapScorecardToDraft(job.scorecard, job.title);
    setScorecardName(scDraft.name);
    setScorecardDescription(scDraft.description);
    setCriteria(scDraft.criteria);
    setScorecardFormError(null);
    setScorecardFieldErrors({});

    setQuestions(scDraft.questions);
    setQuestionsFormError(null);
    setQuestionsFieldErrors({});
  }, []);

  const loadSession = useCallback(async () => {
    setSession({ kind: "loading" });
    const result = await apiRequest<MeResponse>("/auth/me");
    if (result.ok) {
      setSession({ kind: "ready", me: result.data });
      return;
    }
    if (result.status === 401) {
      router.replace("/login");
      return;
    }
    setSession({ kind: "error", message: result.error.message });
  }, [router]);

  useEffect(() => {
    void loadSession();
    const detailSeq = detailSeqRef.current;
    const appsSeq = appsSeqRef.current;
    return () => {
      detailSeq?.abortAll();
      appsSeq?.abortAll();
    };
  }, [loadSession]);

  const access = session.kind === "ready" ? resolveVacanciesPageAccess(session.me) : null;
  const allowedOrgId = access?.kind === "allowed" ? access.organizationId : null;
  const canReadApplications = access?.kind === "allowed" ? access.capabilities.canReadApplications : false;

  useEffect(() => {
    if (!allowedOrgId) {
      detailSeqRef.current?.abortAll();
      return;
    }
    const seq = detailSeqRef.current!;
    const { id, signal } = seq.begin();
    setDetailState({ kind: "loading" });

    void apiRequest<JobDetail>(`/jobs/${jobId}`, { signal, context: "vacancy-manage" }).then((result) => {
      if (!seq.isCurrent(id)) return;
      if (result.ok) {
        setDetailState({ kind: "ready", job: result.data });
        hydrateFromJob(result.data);
        return;
      }
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      if (result.status === 403) {
        void loadSession();
        return;
      }
      if (result.status === 404 || result.status === 400) {
        setDetailState({ kind: "not-found" });
        return;
      }
      setDetailState({ kind: "error", message: result.error.message });
    });
  }, [allowedOrgId, jobId, reloadNonce, router, loadSession, hydrateFromJob]);

  useEffect(() => {
    if (!allowedOrgId || !canReadApplications || detailState.kind !== "ready") {
      appsSeqRef.current?.abortAll();
      return;
    }
    const seq = appsSeqRef.current!;
    const { id, signal } = seq.begin();
    setAppsError(null);
    setAppsStatus(appsLoadedOnceRef.current ? "refreshing" : "initial-loading");

    void apiRequest<ApplicationListResponse>(`/jobs/${jobId}/applications`, {
      signal,
      context: "interview-manage",
    }).then((result) => {
      if (!seq.isCurrent(id)) return;
      if (result.ok) {
        appsLoadedOnceRef.current = true;
        setApplications(result.data.items);
        setAppsStatus("ready");
        return;
      }
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setAppsError(result.error.message);
      setAppsStatus("error");
    });
  }, [allowedOrgId, canReadApplications, detailState.kind, jobId, reloadAppsNonce, router]);

  async function switchTo(organizationId: string) {
    if (session.kind === "ready" && session.me.activeOrganization?.organizationId === organizationId) {
      return;
    }
    detailSeqRef.current?.abortAll();
    appsSeqRef.current?.abortAll();
    const result = await apiRequest<MeResponse>("/auth/switch-organization", {
      method: "POST",
      body: { organizationId },
    });
    if (result.ok) {
      router.push("/vacancies");
    } else if (result.status === 401) {
      router.replace("/login");
    } else {
      setFeedback({ kind: "error", message: result.error.message });
    }
  }

  async function logout() {
    detailSeqRef.current?.abortAll();
    appsSeqRef.current?.abortAll();
    await apiRequest("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  function moveItem<T>(list: readonly T[], index: number, direction: -1 | 1): T[] {
    const target = index + direction;
    if (target < 0 || target >= list.length) {
      return [...list];
    }
    const copy = [...list];
    const current = copy[index]!;
    copy[index] = copy[target]!;
    copy[target] = current;
    return copy;
  }

  async function handleSaveJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access?.kind !== "allowed" || detailState.kind !== "ready" || jobSaving) {
      return;
    }

    const validated = buildUpdateJobPayload({
      title: jobTitle,
      description: jobDescription,
      status: jobStatus,
      requirements,
    });
    if (!validated.ok) {
      setJobFormError(validated.message);
      setJobFieldErrors(validated.fields);
      return;
    }

    setJobSaving(true);
    setJobFormError(null);
    setJobFieldErrors({});
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    const result = await apiRequest<JobDetail>(`/jobs/${jobId}`, {
      method: "PATCH",
      body: validated.data,
      context: "vacancy-manage",
    });
    setJobSaving(false);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }
    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setJobFormError(result.error.message);
      setJobFieldErrors(result.error.fields);
      return;
    }

    setDetailState({ kind: "ready", job: result.data });
    hydrateFromJob(result.data);
    setFeedback({
      kind: "success",
      message: `Vakansiya saqlandi (versiya v${result.data.version}).`,
    });
  }

  async function handleSaveScorecard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access?.kind !== "allowed" || detailState.kind !== "ready" || scorecardSaving) {
      return;
    }

    const validReqIds = new Set(detailState.job.requirements.map((r) => r.id));
    const validated = buildUpsertScorecardPayload({
      name: scorecardName,
      description: scorecardDescription,
      criteria,
      validRequirementIds: validReqIds,
    });
    if (!validated.ok) {
      setScorecardFormError(validated.message);
      setScorecardFieldErrors(validated.fields);
      return;
    }

    setScorecardSaving(true);
    setScorecardFormError(null);
    setScorecardFieldErrors({});
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    const result = await apiRequest<ScorecardResponse>(`/jobs/${jobId}/scorecard`, {
      method: "PUT",
      body: validated.data,
      context: "scorecard-manage",
    });
    setScorecardSaving(false);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }
    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setScorecardFormError(result.error.message);
      setScorecardFieldErrors(result.error.fields);
      return;
    }

    const updatedJob: JobDetail = {
      ...detailState.job,
      scorecard: result.data.scorecard,
    };
    setDetailState({ kind: "ready", job: updatedJob });
    const scDraft = mapScorecardToDraft(result.data.scorecard, updatedJob.title);
    setScorecardName(scDraft.name);
    setScorecardDescription(scDraft.description);
    setCriteria(scDraft.criteria);
    setQuestions(scDraft.questions);
    setFeedback({
      kind: "success",
      message: `Baholash mezonlari saqlandi (v${result.data.scorecard?.version ?? 1}).`,
    });
  }

  async function handleSaveQuestions(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access?.kind !== "allowed" || detailState.kind !== "ready" || questionsSaving) {
      return;
    }

    const validCritIds = new Set(detailState.job.scorecard?.criteria.map((c) => c.id) ?? []);
    const validated = buildUpsertQuestionsPayload({
      questions,
      validCriterionIds: validCritIds,
    });
    if (!validated.ok) {
      setQuestionsFormError(validated.message);
      setQuestionsFieldErrors(validated.fields);
      return;
    }

    setQuestionsSaving(true);
    setQuestionsFormError(null);
    setQuestionsFieldErrors({});
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    const result = await apiRequest<InterviewQuestionsResponse>(`/jobs/${jobId}/questions`, {
      method: "PUT",
      body: validated.data,
      context: "questions-manage",
    });
    setQuestionsSaving(false);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }
    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setQuestionsFormError(result.error.message);
      setQuestionsFieldErrors(result.error.fields);
      return;
    }

    // Reload full job detail if a new scorecard version was minted; otherwise update questions locally.
    if (
      detailState.job.scorecard &&
      result.data.scorecardId === detailState.job.scorecard.id &&
      result.data.version === detailState.job.scorecard.version
    ) {
      const updatedScorecard = {
        ...detailState.job.scorecard,
        isLocked: result.data.isLocked,
        questions: result.data.questions,
      };
      setDetailState({
        kind: "ready",
        job: { ...detailState.job, scorecard: updatedScorecard },
      });
      setQuestions(mapQuestionsToDraft(result.data.questions));
    } else {
      setReloadNonce((n) => n + 1);
    }

    setFeedback({
      kind: "success",
      message: `Intervyu savollari saqlandi (v${result.data.version ?? 1}).`,
    });
  }

  async function handleCreateCandidate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access?.kind !== "allowed" || candidateSubmitting) {
      return;
    }

    const validated = buildCreateCandidatePayload({
      fullName: candidateName,
      email: candidateEmail,
      phone: candidatePhone,
    });
    if (!validated.ok) {
      setCandidateFormError(validated.message);
      setCandidateFieldErrors(validated.fields);
      return;
    }

    setCandidateSubmitting(true);
    setCandidateFormError(null);
    setCandidateFieldErrors({});
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    const result = await apiRequest<ApplicationItem>(`/jobs/${jobId}/candidates`, {
      method: "POST",
      body: validated.data,
      context: "interview-manage",
    });
    setCandidateSubmitting(false);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }
    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setCandidateFormError(result.error.message);
      setCandidateFieldErrors(result.error.fields);
      return;
    }

    setCandidateName("");
    setCandidateEmail("");
    setCandidatePhone("");
    setApplications((prev) => [result.data, ...prev.filter((a) => a.id !== result.data.id)]);
    setFeedback({
      kind: "success",
      message: `${result.data.candidate.fullName} vakansiyaga qo'shildi.`,
    });
  }

  async function handleScheduleInterview(applicationId: string) {
    if (access?.kind !== "allowed" || pendingActionId !== null) {
      return;
    }
    const targetApp = applications.find((a) => a.id === applicationId);
    setPendingActionId(applicationId);
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    const result = await apiRequest<CreateInterviewSessionResponse>(
      `/applications/${applicationId}/interviews`,
      {
        method: "POST",
        body: {},
        context: "interview-manage",
      },
    );
    setPendingActionId(null);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }
    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setFeedback({ kind: "error", message: result.error.message });
      return;
    }

    setApplications((prev) =>
      prev.map((a) => (a.id === applicationId ? { ...a, latestInterview: result.data.interview } : a)),
    );
    setCopiedInvite(false);
    setIssuedInvite({
      candidateEmail: targetApp?.candidate.email ?? "",
      inviteUrl: result.data.inviteUrl,
    });
    setReloadNonce((n) => n + 1);
    setFeedback({
      kind: "success",
      message: "Suhbat sessiyasi va bir martalik havola yaratildi.",
    });
  }

  async function handleReissueInvite(interviewId: string) {
    if (access?.kind !== "allowed" || pendingActionId !== null) {
      return;
    }
    const targetApp = applications.find((a) => a.latestInterview?.id === interviewId);
    setPendingActionId(interviewId);
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    const result = await apiRequest<CreateInterviewSessionResponse>(
      `/interviews/${interviewId}/invitations`,
      {
        method: "POST",
        body: {},
        context: "interview-manage",
      },
    );
    setPendingActionId(null);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }
    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setFeedback({ kind: "error", message: result.error.message });
      return;
    }

    setApplications((prev) =>
      prev.map((a) => (a.latestInterview?.id === interviewId ? { ...a, latestInterview: result.data.interview } : a)),
    );
    setCopiedInvite(false);
    setIssuedInvite({
      candidateEmail: targetApp?.candidate.email ?? "",
      inviteUrl: result.data.inviteUrl,
    });
    setFeedback({
      kind: "success",
      message: "Yangi suhbat havolasi yaratildi (oldingisi bekor qilindi).",
    });
  }

  async function handleCancelInterview(interviewId: string) {
    if (access?.kind !== "allowed" || pendingActionId !== null) {
      return;
    }
    setPendingActionId(interviewId);
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    const result = await apiRequest<InterviewSummary>(`/interviews/${interviewId}/cancel`, {
      method: "POST",
      context: "interview-manage",
    });
    setPendingActionId(null);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }
    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setFeedback({ kind: "error", message: result.error.message });
      return;
    }

    setApplications((prev) =>
      prev.map((a) => (a.latestInterview?.id === interviewId ? { ...a, latestInterview: result.data } : a)),
    );
    setIssuedInvite(null);
    setFeedback({
      kind: "success",
      message: "Suhbat bekor qilindi.",
    });
  }

  async function handleCopyInviteUrl() {
    if (!issuedInvite?.inviteUrl || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(issuedInvite.inviteUrl);
      setCopiedInvite(true);
    } catch {
      setCopiedInvite(false);
    }
  }

  if (session.kind === "loading") {
    return <p className="text-sm text-muted-foreground">Yuklanmoqda...</p>;
  }

  if (session.kind === "error") {
    return (
      <Card>
        <CardTitle>Xatolik</CardTitle>
        <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {session.message}
        </p>
        <div className="mt-4">
          <Button variant="outline" size="sm" onClick={() => void loadSession()}>
            Qayta urinish
          </Button>
        </div>
      </Card>
    );
  }

  const { me } = session;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-medium">{me.user.fullName}</p>
          <p className="text-sm text-muted-foreground">
            {me.user.email}
            {me.activeOrganization
              ? ` · ${me.activeOrganization.organizationName} (${ROLE_LABELS[me.activeOrganization.role] ?? me.activeOrganization.role})`
              : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {me.memberships.length > 1 ? (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="sr-only">Tashkilotni almashtirish</span>
              <select
                aria-label="Tashkilotni almashtirish"
                className="h-9 rounded-md border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={me.activeOrganization?.organizationId ?? ""}
                onChange={(e) => {
                  if (e.target.value) void switchTo(e.target.value);
                }}
              >
                {me.memberships.map((m) => (
                  <option key={m.organizationId} value={m.organizationId}>
                    {m.organizationName} ({ROLE_LABELS[m.role] ?? m.role})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <Button variant="outline" onClick={logout}>
            Chiqish
          </Button>
        </div>
      </div>

      <WorkspaceNav activePath="/vacancies" role={me.activeOrganization?.role ?? null} />

      <div>
        <Link href="/vacancies" className="text-sm text-muted-foreground underline hover:text-foreground">
          &larr; Vakansiyalar ro&apos;yxatiga qaytish
        </Link>
      </div>

      {access?.kind === "no-organization" ? <VacanciesAccessDeniedCard reason="no-organization" /> : null}
      {access?.kind === "forbidden" ? <VacanciesAccessDeniedCard reason="forbidden" role={access.role} /> : null}

      {access?.kind === "allowed" ? (
        <>
          <VacanciesFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

          {detailState.kind === "loading" ? (
            <Card>
              <p className="text-sm text-muted-foreground">Vakansiya ma&apos;lumotlari yuklanmoqda...</p>
            </Card>
          ) : null}

          {detailState.kind === "not-found" ? (
            <Card>
              <CardTitle>Vakansiya topilmadi</CardTitle>
              <CardDescription>
                Ushbu vakansiya mavjud emas yoki joriy faol tashkilotga tegishli emas.
              </CardDescription>
            </Card>
          ) : null}

          {detailState.kind === "error" ? (
            <Card>
              <CardTitle>Xatolik</CardTitle>
              <p role="alert" className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {detailState.message}
              </p>
              <div className="mt-4">
                <Button variant="outline" size="sm" onClick={() => setReloadNonce((n) => n + 1)}>
                  Qayta urinish
                </Button>
              </div>
            </Card>
          ) : null}

          {detailState.kind === "ready" ? (
            <>
              <VacancyRequirementsEditorCard
                job={detailState.job}
                canWrite={access.capabilities.canWriteJobs}
                title={jobTitle}
                description={jobDescription}
                status={jobStatus}
                requirements={requirements}
                saving={jobSaving}
                formError={jobFormError}
                fieldErrors={jobFieldErrors}
                onTitleChange={setJobTitle}
                onDescriptionChange={setJobDescription}
                onStatusChange={setJobStatus}
                onAddRequirement={() => {
                  draftCounterRef.current += 1;
                  setRequirements((prev) => [
                    ...prev,
                    { key: `edit-req-${draftCounterRef.current}`, text: "", kind: "MANDATORY", weight: "2" },
                  ]);
                }}
                onUpdateRequirement={(idx, patch) =>
                  setRequirements((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
                }
                onMoveRequirement={(idx, dir) => setRequirements((prev) => moveItem(prev, idx, dir))}
                onRemoveRequirement={(idx) => setRequirements((prev) => prev.filter((_, i) => i !== idx))}
                onSubmit={(event) => void handleSaveJob(event)}
              />

              <ScorecardEditorCard
                scorecard={detailState.job.scorecard}
                savedRequirements={detailState.job.requirements}
                canWrite={access.capabilities.canWriteJobs}
                name={scorecardName}
                description={scorecardDescription}
                criteria={criteria}
                saving={scorecardSaving}
                formError={scorecardFormError}
                fieldErrors={scorecardFieldErrors}
                onNameChange={setScorecardName}
                onDescriptionChange={setScorecardDescription}
                onSeedFromRequirements={() =>
                  setCriteria(seedCriteriaFromRequirements(detailState.job.requirements))
                }
                onAddCriterion={() => {
                  draftCounterRef.current += 1;
                  setCriteria((prev) => [
                    ...prev,
                    {
                      key: `new-crit-${draftCounterRef.current}`,
                      name: "",
                      description: "",
                      weight: "2",
                      jobRequirementId: "",
                    },
                  ]);
                }}
                onUpdateCriterion={(idx, patch) =>
                  setCriteria((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)))
                }
                onMoveCriterion={(idx, dir) => setCriteria((prev) => moveItem(prev, idx, dir))}
                onRemoveCriterion={(idx) => setCriteria((prev) => prev.filter((_, i) => i !== idx))}
                onSubmit={(event) => void handleSaveScorecard(event)}
              />

              <QuestionsEditorCard
                scorecard={detailState.job.scorecard}
                savedCriteria={detailState.job.scorecard?.criteria ?? []}
                canWrite={access.capabilities.canWriteJobs}
                questions={questions}
                saving={questionsSaving}
                formError={questionsFormError}
                fieldErrors={questionsFieldErrors}
                onAddQuestion={() => {
                  draftCounterRef.current += 1;
                  setQuestions((prev) => [
                    ...prev,
                    {
                      key: `new-q-${draftCounterRef.current}`,
                      promptText: "",
                      guidanceText: "",
                      maxAnswerSeconds: "120",
                      criterionId: "",
                    },
                  ]);
                }}
                onUpdateQuestion={(idx, patch) =>
                  setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)))
                }
                onMoveQuestion={(idx, dir) => setQuestions((prev) => moveItem(prev, idx, dir))}
                onRemoveQuestion={(idx) => setQuestions((prev) => prev.filter((_, i) => i !== idx))}
                onSubmit={(event) => void handleSaveQuestions(event)}
              />

              {access.capabilities.canReadApplications ? (
                <CandidateInvitationsCard
                  job={detailState.job}
                  status={appsStatus}
                  applications={applications}
                  canWriteCandidates={access.capabilities.canWriteCandidates}
                  canScheduleInterviews={access.capabilities.canScheduleInterviews}
                  candidateName={candidateName}
                  candidateEmail={candidateEmail}
                  candidatePhone={candidatePhone}
                  candidateSubmitting={candidateSubmitting}
                  candidateFormError={candidateFormError}
                  candidateFieldErrors={candidateFieldErrors}
                  pendingActionId={pendingActionId}
                  issuedInvite={issuedInvite}
                  copiedInvite={copiedInvite}
                  listError={appsError}
                  onCandidateNameChange={setCandidateName}
                  onCandidateEmailChange={setCandidateEmail}
                  onCandidatePhoneChange={setCandidatePhone}
                  onCreateCandidate={(event) => void handleCreateCandidate(event)}
                  onScheduleInterview={(appId) => void handleScheduleInterview(appId)}
                  onReissueInvite={(ivId) => void handleReissueInvite(ivId)}
                  onCancelInterview={(ivId) => void handleCancelInterview(ivId)}
                  onCopyInviteUrl={() => void handleCopyInviteUrl()}
                  onDismissInviteUrl={() => setIssuedInvite(null)}
                  onRefresh={() => setReloadAppsNonce((n) => n + 1)}
                />
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
