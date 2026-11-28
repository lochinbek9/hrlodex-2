"use client";

import type { AuditLogItem, AuditLogListResponse, MeResponse } from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardTitle } from "@hrlodex/ui/card";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../lib/api-client";
import {
  EMPTY_AUDIT_FILTERS,
  ROLE_LABELS,
  buildAuditLogsPath,
  createAuditRequestSequencer,
  createInitialPaginationState,
  goToNextCursorPage,
  goToPreviousCursorPage,
  hasActiveAuditFilters,
  resetPaginationForFilters,
  resolveAuditPageAccess,
  validateAuditFilters,
  type AuditFilterValues,
  type AuditPaginationState,
} from "../../lib/audit-logs";
import { WorkspaceNav } from "../workspace-nav";
import {
  AuditAccessDeniedCard,
  AuditEventDetailModal,
  AuditFiltersCard,
  AuditTableCard,
} from "./audit-logs-content";

type SessionState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; me: MeResponse };

type ListStatus = "initial-loading" | "refreshing" | "ready" | "error";

export function AuditLogsWorkspace() {
  const router = useRouter();
  const sequencerRef = useRef<ReturnType<typeof createAuditRequestSequencer> | null>(null);
  if (!sequencerRef.current) {
    sequencerRef.current = createAuditRequestSequencer();
  }

  const [session, setSession] = useState<SessionState>({ kind: "loading" });
  const [filters, setFilters] = useState<AuditFilterValues>(EMPTY_AUDIT_FILTERS);
  const [pagination, setPagination] = useState<AuditPaginationState>(createInitialPaginationState);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [listStatus, setListStatus] = useState<ListStatus>("initial-loading");
  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<AuditLogItem | null>(null);
  const hasLoadedOnceRef = useRef(false);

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
    const sequencer = sequencerRef.current;
    return () => {
      sequencer?.abortAll();
    };
  }, [loadSession]);

  const access = session.kind === "ready" ? resolveAuditPageAccess(session.me) : null;
  const allowedOrgId = access?.kind === "allowed" ? access.organizationId : null;
  const validationError = validateAuditFilters(filters);

  useEffect(() => {
    if (!allowedOrgId) {
      sequencerRef.current?.abortAll();
      return;
    }
    if (validationError !== null) {
      sequencerRef.current?.abortAll();
      return;
    }

    const sequencer = sequencerRef.current!;
    const { id, signal } = sequencer.begin();
    const path = buildAuditLogsPath(filters, pagination.currentCursor);

    setListError(null);
    setListStatus(hasLoadedOnceRef.current ? "refreshing" : "initial-loading");

    void apiRequest<AuditLogListResponse>(path, { signal }).then((result) => {
      if (!sequencer.isCurrent(id)) {
        return;
      }
      if (result.ok) {
        hasLoadedOnceRef.current = true;
        setItems(result.data.items);
        setNextCursor(result.data.nextCursor);
        setListStatus("ready");
        return;
      }
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      if (result.status === 403) {
        // Role or membership changed since /auth/me loaded: refresh session state to show access guard.
        void loadSession();
        return;
      }
      setListError(result.error.message);
      setListStatus("error");
    });
  }, [allowedOrgId, filters, pagination.currentCursor, reloadNonce, validationError, router, loadSession]);

  useEffect(() => {
    if (!selectedEvent) {
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelectedEvent(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedEvent]);

  async function switchTo(organizationId: string) {
    const result = await apiRequest<MeResponse>("/auth/switch-organization", {
      method: "POST",
      body: { organizationId },
    });
    if (result.ok) {
      hasLoadedOnceRef.current = false;
      setItems([]);
      setNextCursor(null);
      setSelectedEvent(null);
      setPagination(createInitialPaginationState());
      setSession({ kind: "ready", me: result.data });
    } else if (result.status === 401) {
      router.replace("/login");
    } else {
      setListError(result.error.message);
      setListStatus("error");
    }
  }

  async function logout() {
    sequencerRef.current?.abortAll();
    await apiRequest("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  function handleFiltersChange(nextFilters: AuditFilterValues) {
    setSelectedEvent(null);
    setFilters(nextFilters);
    setPagination(resetPaginationForFilters());
  }

  function handleResetFilters() {
    setSelectedEvent(null);
    setFilters(EMPTY_AUDIT_FILTERS);
    setPagination(resetPaginationForFilters());
  }

  function handleRefresh() {
    setReloadNonce((n) => n + 1);
  }

  function handleNextPage() {
    setSelectedEvent(null);
    setPagination((prev) => goToNextCursorPage(prev, nextCursor));
  }

  function handlePreviousPage() {
    setSelectedEvent(null);
    setPagination((prev) => goToPreviousCursorPage(prev));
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

      <WorkspaceNav activePath="/audit-logs" role={me.activeOrganization?.role ?? null} />

      {access?.kind === "no-organization" ? <AuditAccessDeniedCard reason="no-organization" /> : null}
      {access?.kind === "forbidden" ? <AuditAccessDeniedCard reason="forbidden" role={access.role} /> : null}

      {access?.kind === "allowed" ? (
        <>
          <AuditFiltersCard
            filters={filters}
            validationError={validationError}
            refreshing={listStatus === "refreshing"}
            onChange={handleFiltersChange}
            onReset={handleResetFilters}
            onRefresh={handleRefresh}
          />

          <AuditTableCard
            status={listStatus}
            items={items}
            nextCursor={nextCursor}
            pageNumber={pagination.cursorHistory.length + 1}
            canGoPrevious={pagination.cursorHistory.length > 0}
            hasActiveFilters={hasActiveAuditFilters(filters)}
            errorMessage={listError}
            onRetry={handleRefresh}
            onResetFilters={handleResetFilters}
            onPreviousPage={handlePreviousPage}
            onNextPage={handleNextPage}
            onSelectEvent={setSelectedEvent}
          />

          <AuditEventDetailModal item={selectedEvent} onClose={() => setSelectedEvent(null)} />
        </>
      ) : null}
    </div>
  );
}
