"use client";

import type { JobDetail, JobListResponse, JobStatusName, JobSummary, MeResponse } from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardTitle } from "@hrlodex/ui/card";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../lib/api-client";
import { ROLE_LABELS, createAuditRequestSequencer } from "../../lib/audit-logs";
import {
  buildCreateJobPayload,
  buildJobsListPath,
  resolveVacanciesPageAccess,
  type RequirementDraftRow,
} from "../../lib/vacancies";
import { WorkspaceNav } from "../workspace-nav";
import {
  CreateVacancyCard,
  VacanciesAccessDeniedCard,
  VacanciesFeedbackBanner,
  VacanciesListCard,
  type ResourceStatus,
} from "./vacancies-content";

type SessionState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; me: MeResponse };

export function VacanciesWorkspace() {
  const router = useRouter();
  const jobsSeqRef = useRef<ReturnType<typeof createAuditRequestSequencer> | null>(null);
  const draftCounterRef = useRef(0);
  if (!jobsSeqRef.current) {
    jobsSeqRef.current = createAuditRequestSequencer();
  }

  const [session, setSession] = useState<SessionState>({ kind: "loading" });

  const [listStatus, setListStatus] = useState<ResourceStatus>("initial-loading");
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"" | JobStatusName>("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const loadedOnceRef = useRef(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [newStatus, setNewStatus] = useState<JobStatusName>("DRAFT");
  const [requirements, setRequirements] = useState<RequirementDraftRow[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);

  const resetOrganizationScopedState = useCallback(() => {
    jobsSeqRef.current?.abortAll();
    loadedOnceRef.current = false;
    setJobs([]);
    setListError(null);
    setListStatus("initial-loading");
    setStatusFilter("");
    setTitle("");
    setDescription("");
    setNewStatus("DRAFT");
    setRequirements([]);
    setSubmitting(false);
    setFormError(null);
    setFieldErrors({});
    setFeedback(null);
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
    const seq = jobsSeqRef.current;
    return () => {
      seq?.abortAll();
    };
  }, [loadSession]);

  const access = session.kind === "ready" ? resolveVacanciesPageAccess(session.me) : null;
  const allowedOrgId = access?.kind === "allowed" ? access.organizationId : null;

  useEffect(() => {
    if (!allowedOrgId) {
      jobsSeqRef.current?.abortAll();
      return;
    }
    const seq = jobsSeqRef.current!;
    const { id, signal } = seq.begin();
    setListError(null);
    setListStatus(loadedOnceRef.current ? "refreshing" : "initial-loading");

    void apiRequest<JobListResponse>(buildJobsListPath(statusFilter), { signal }).then((result) => {
      if (!seq.isCurrent(id)) return;
      if (result.ok) {
        loadedOnceRef.current = true;
        setJobs(result.data.items);
        setListStatus("ready");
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
      setListError(result.error.message);
      setListStatus("error");
    });
  }, [allowedOrgId, statusFilter, reloadNonce, router, loadSession]);

  async function switchTo(organizationId: string) {
    if (session.kind === "ready" && session.me.activeOrganization?.organizationId === organizationId) {
      return;
    }
    resetOrganizationScopedState();
    const result = await apiRequest<MeResponse>("/auth/switch-organization", {
      method: "POST",
      body: { organizationId },
    });
    if (result.ok) {
      setSession({ kind: "ready", me: result.data });
    } else if (result.status === 401) {
      router.replace("/login");
    } else {
      setFeedback({ kind: "error", message: result.error.message });
      await loadSession();
    }
  }

  async function logout() {
    resetOrganizationScopedState();
    await apiRequest("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  function addRequirementRow() {
    draftCounterRef.current += 1;
    setRequirements((prev) => [
      ...prev,
      { key: `draft-req-${draftCounterRef.current}`, text: "", kind: "MANDATORY", weight: "2" },
    ]);
  }

  function updateRequirementRow(index: number, patch: Partial<Omit<RequirementDraftRow, "key">>) {
    setRequirements((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  }

  function removeRequirementRow(index: number) {
    setRequirements((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access?.kind !== "allowed" || submitting) {
      return;
    }

    const validated = buildCreateJobPayload({
      title,
      description,
      status: newStatus,
      requirements,
    });
    if (!validated.ok) {
      setFormError(validated.message);
      setFieldErrors(validated.fields);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setFieldErrors({});
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    const result = await apiRequest<JobDetail>("/jobs", {
      method: "POST",
      body: validated.data,
      context: "vacancy-manage",
    });
    setSubmitting(false);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }

    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setFormError(result.error.message);
      setFieldErrors(result.error.fields);
      return;
    }

    setTitle("");
    setDescription("");
    setNewStatus("DRAFT");
    setRequirements([]);
    setFeedback({
      kind: "success",
      message: `"${result.data.title}" vakansiyasi yaratildi.`,
    });
    setReloadNonce((n) => n + 1);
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

      {access?.kind === "no-organization" ? <VacanciesAccessDeniedCard reason="no-organization" /> : null}
      {access?.kind === "forbidden" ? <VacanciesAccessDeniedCard reason="forbidden" role={access.role} /> : null}

      {access?.kind === "allowed" ? (
        <>
          <VacanciesFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

          {access.capabilities.canWriteJobs ? (
            <CreateVacancyCard
              title={title}
              description={description}
              status={newStatus}
              requirements={requirements}
              submitting={submitting}
              formError={formError}
              fieldErrors={fieldErrors}
              onTitleChange={setTitle}
              onDescriptionChange={setDescription}
              onStatusChange={setNewStatus}
              onAddRequirement={addRequirementRow}
              onUpdateRequirement={updateRequirementRow}
              onRemoveRequirement={removeRequirementRow}
              onSubmit={(event) => void handleCreateSubmit(event)}
            />
          ) : null}

          <VacanciesListCard
            status={listStatus}
            items={jobs}
            statusFilter={statusFilter}
            errorMessage={listError}
            onStatusFilterChange={setStatusFilter}
            onRefresh={() => setReloadNonce((n) => n + 1)}
          />
        </>
      ) : null}
    </div>
  );
}
