import type { AuditLogItem, MeResponse } from "@hrlodex/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AuditAccessDeniedCard,
  AuditEventDetailModal,
  AuditTableCard,
} from "../app/audit-logs/audit-logs-content";
import { WorkspaceNav } from "../app/workspace-nav";
import {
  EMPTY_AUDIT_FILTERS,
  buildAuditLogsPath,
  createAuditRequestSequencer,
  createInitialPaginationState,
  getWorkspaceNavItems,
  goToNextCursorPage,
  goToPreviousCursorPage,
  resetPaginationForFilters,
  resolveAuditPageAccess,
  validateAuditFilters,
  type AuditFilterValues,
} from "./audit-logs";

const noop = () => undefined;

const sampleEvent: AuditLogItem = {
  id: "01890000-0000-7000-8000-000000000001",
  action: "member.role_change",
  resourceType: "membership",
  resourceId: "01890000-0000-7000-8000-000000000002",
  result: "success",
  metadata: {
    targetUserId: "01890000-0000-7000-8000-000000000003",
    previousRole: "RECRUITER",
    newRole: "HR_MANAGER",
  },
  createdAt: "2026-11-28T05:30:00.000Z",
};

describe("1. navigation visibility based on audit.read", () => {
  it("includes Audit Logs navigation only for roles holding audit.read", () => {
    expect(getWorkspaceNavItems("OWNER").some((i) => i.href === "/audit-logs")).toBe(true);
    expect(getWorkspaceNavItems("HR_MANAGER").some((i) => i.href === "/audit-logs")).toBe(false);
    expect(getWorkspaceNavItems("RECRUITER").some((i) => i.href === "/audit-logs")).toBe(false);
    expect(getWorkspaceNavItems("HIRING_MANAGER").some((i) => i.href === "/audit-logs")).toBe(false);
    expect(getWorkspaceNavItems(null).some((i) => i.href === "/audit-logs")).toBe(false);

    const ownerMarkup = renderToStaticMarkup(<WorkspaceNav activePath="/" role="OWNER" />);
    expect(ownerMarkup).toContain('href="/audit-logs"');
    expect(ownerMarkup).toContain("Audit jurnali");

    for (const role of ["HR_MANAGER", "RECRUITER", "HIRING_MANAGER", null] as const) {
      const markup = renderToStaticMarkup(<WorkspaceNav activePath="/" role={role} />);
      expect(markup).not.toContain('href="/audit-logs"');
      expect(markup).not.toContain("Audit jurnali");
    }
  });
});

describe("2. route/page access control", () => {
  const baseUser = { id: "01890000-0000-7000-8000-000000000010", email: "u@example.test", fullName: "Test User" };
  const orgId = "01890000-0000-7000-8000-000000000020";

  it("grants access to OWNER and blocks non-OWNER roles and sessions without an active organization", () => {
    const ownerMe: MeResponse = {
      user: baseUser,
      activeOrganization: { organizationId: orgId, organizationName: "Org A", role: "OWNER" },
      memberships: [{ organizationId: orgId, organizationName: "Org A", role: "OWNER" }],
    };
    expect(resolveAuditPageAccess(ownerMe)).toEqual({
      kind: "allowed",
      organizationId: orgId,
      organizationName: "Org A",
      role: "OWNER",
    });

    for (const role of ["HR_MANAGER", "RECRUITER", "HIRING_MANAGER"] as const) {
      const deniedMe: MeResponse = {
        user: baseUser,
        activeOrganization: { organizationId: orgId, organizationName: "Org A", role },
        memberships: [{ organizationId: orgId, organizationName: "Org A", role }],
      };
      expect(resolveAuditPageAccess(deniedMe)).toEqual({ kind: "forbidden", role });
    }

    const noOrgMe: MeResponse = {
      user: baseUser,
      activeOrganization: null,
      memberships: [],
    };
    expect(resolveAuditPageAccess(noOrgMe)).toEqual({ kind: "no-organization" });

    const forbiddenHtml = renderToStaticMarkup(<AuditAccessDeniedCard reason="forbidden" role="HR_MANAGER" />);
    expect(forbiddenHtml).toContain("Ruxsat yo&#x27;q");
    expect(forbiddenHtml).toContain("HR menejer");
    expect(forbiddenHtml).toContain('href="/"');

    const noOrgHtml = renderToStaticMarkup(<AuditAccessDeniedCard reason="no-organization" />);
    expect(noOrgHtml).toContain("Faol tashkilot tanlanmagan");
  });
});

describe("3. API query serialization and filter validation", () => {
  it("omits empty filters, serializes supported filters and ISO dates, preserves opaque cursor, and never sends organizationId", () => {
    const defaultPath = buildAuditLogsPath(EMPTY_AUDIT_FILTERS);
    expect(defaultPath).toBe("/audit-logs?limit=25");
    expect(defaultPath).not.toContain("organizationId");
    expect(defaultPath).not.toContain("cursor=");
    expect(defaultPath).not.toContain("action=");

    const filters: AuditFilterValues = {
      action: "invitation.revoke",
      resourceType: "invitation",
      result: "success",
      from: "2026-11-27T08:00:00.000Z",
      to: "2026-11-28T18:30:00.000Z",
    };
    const opaqueCursor = "eyJjcmVhdGVkQXQiOiIyMDI2LTExLTI4VDA1OjMwOjAwLjAwMFoiLCJpZCI6IjAxODkwMDAwIn0";
    const fullPath = buildAuditLogsPath(filters, opaqueCursor, 50);
    const url = new URL(`http://example.test${fullPath}`);

    expect(url.pathname).toBe("/audit-logs");
    expect(url.searchParams.get("limit")).toBe("50");
    expect(url.searchParams.get("cursor")).toBe(opaqueCursor);
    expect(url.searchParams.get("action")).toBe("invitation.revoke");
    expect(url.searchParams.get("resourceType")).toBe("invitation");
    expect(url.searchParams.get("result")).toBe("success");
    expect(url.searchParams.get("from")).toBe("2026-11-27T08:00:00.000Z");
    expect(url.searchParams.get("to")).toBe("2026-11-28T18:30:00.000Z");
    expect(url.searchParams.has("organizationId")).toBe(false);
  });

  it("validates inverted date ranges before calling the API", () => {
    expect(validateAuditFilters(EMPTY_AUDIT_FILTERS)).toBeNull();
    expect(
      validateAuditFilters({
        ...EMPTY_AUDIT_FILTERS,
        from: "2026-11-29T10:00:00.000Z",
        to: "2026-11-28T10:00:00.000Z",
      }),
    ).toContain("Boshlanish vaqti tugash vaqtidan keyin");
  });
});

describe("4 and 5. pagination state, filter resets, cursor history, and stale-request protection", () => {
  it("preserves active filters across opaque cursor pages, navigates back via cursor history, and resets on filter change", () => {
    const activeFilters: AuditFilterValues = {
      ...EMPTY_AUDIT_FILTERS,
      action: "auth.login",
      result: "success",
    };

    let state = createInitialPaginationState();
    expect(state).toEqual({ currentCursor: null, cursorHistory: [] });
    expect(buildAuditLogsPath(activeFilters, state.currentCursor)).toBe(
      "/audit-logs?limit=25&action=auth.login&result=success",
    );

    // Advance to page 2 using API-returned opaque cursor_1
    state = goToNextCursorPage(state, "opaque_cursor_page_2");
    expect(state).toEqual({ currentCursor: "opaque_cursor_page_2", cursorHistory: [null] });
    expect(buildAuditLogsPath(activeFilters, state.currentCursor)).toBe(
      "/audit-logs?limit=25&cursor=opaque_cursor_page_2&action=auth.login&result=success",
    );

    // Advance to page 3 using API-returned opaque cursor_2
    state = goToNextCursorPage(state, "opaque_cursor_page_3");
    expect(state).toEqual({
      currentCursor: "opaque_cursor_page_3",
      cursorHistory: [null, "opaque_cursor_page_2"],
    });

    // Step back to page 2, then back to page 1
    state = goToPreviousCursorPage(state);
    expect(state.currentCursor).toBe("opaque_cursor_page_2");
    expect(buildAuditLogsPath(activeFilters, state.currentCursor)).toBe(
      "/audit-logs?limit=25&cursor=opaque_cursor_page_2&action=auth.login&result=success",
    );

    state = goToPreviousCursorPage(state);
    expect(state).toEqual({ currentCursor: null, cursorHistory: [] });

    // Changing filters resets cursor and history back to page 1
    const afterNextAgain = goToNextCursorPage(state, "opaque_cursor_page_2");
    expect(afterNextAgain.currentCursor).toBe("opaque_cursor_page_2");
    const reset = resetPaginationForFilters();
    expect(reset).toEqual({ currentCursor: null, cursorHistory: [] });
  });

  it("aborts superseded requests when filters change rapidly so stale results are ignored", () => {
    const sequencer = createAuditRequestSequencer();
    const first = sequencer.begin();
    expect(sequencer.isCurrent(first.id)).toBe(true);
    expect(first.signal.aborted).toBe(false);

    const second = sequencer.begin();
    expect(first.signal.aborted).toBe(true);
    expect(sequencer.isCurrent(first.id)).toBe(false);
    expect(sequencer.isCurrent(second.id)).toBe(true);

    sequencer.abortAll();
    expect(second.signal.aborted).toBe(true);
    expect(sequencer.isCurrent(second.id)).toBe(false);
  });
});

describe("6 and 7. UI states and XSS-safe metadata rendering", () => {
  it("renders initial loading, empty, error with retry, and no-more-pages states without actor columns", () => {
    const loadingHtml = renderToStaticMarkup(
      <AuditTableCard
        status="initial-loading"
        items={[]}
        nextCursor={null}
        pageNumber={1}
        canGoPrevious={false}
        hasActiveFilters={false}
        errorMessage={null}
        onRetry={noop}
        onResetFilters={noop}
        onPreviousPage={noop}
        onNextPage={noop}
        onSelectEvent={noop}
      />,
    );
    expect(loadingHtml).toContain("Audit jurnali yuklanmoqda...");

    const emptyHtml = renderToStaticMarkup(
      <AuditTableCard
        status="ready"
        items={[]}
        nextCursor={null}
        pageNumber={1}
        canGoPrevious={false}
        hasActiveFilters={true}
        errorMessage={null}
        onRetry={noop}
        onResetFilters={noop}
        onPreviousPage={noop}
        onNextPage={noop}
        onSelectEvent={noop}
      />,
    );
    expect(emptyHtml).toContain("Tanlangan filtrlar bo&#x27;yicha audit yozuvlari topilmadi.");
    expect(emptyHtml).toContain("Filtrlarni tozalash");

    const errorHtml = renderToStaticMarkup(
      <AuditTableCard
        status="error"
        items={[]}
        nextCursor={null}
        pageNumber={1}
        canGoPrevious={false}
        hasActiveFilters={false}
        errorMessage="Serverga ulanib bo'lmadi."
        onRetry={noop}
        onResetFilters={noop}
        onPreviousPage={noop}
        onNextPage={noop}
        onSelectEvent={noop}
      />,
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain("Serverga ulanib bo&#x27;lmadi.");
    expect(errorHtml).toContain("Qayta urinish");

    const readyLastPageHtml = renderToStaticMarkup(
      <AuditTableCard
        status="ready"
        items={[sampleEvent]}
        nextCursor={null}
        pageNumber={2}
        canGoPrevious={true}
        hasActiveFilters={false}
        errorMessage={null}
        onRetry={noop}
        onResetFilters={noop}
        onPreviousPage={noop}
        onNextPage={noop}
        onSelectEvent={noop}
      />,
    );
    expect(readyLastPageHtml).toContain("member.role_change");
    expect(readyLastPageHtml).toContain("membership");
    expect(readyLastPageHtml).toContain(sampleEvent.resourceId!);
    expect(readyLastPageHtml).toContain("Oxirgi sahifa");
    expect(readyLastPageHtml).not.toContain("actorUserId");
    expect(readyLastPageHtml).not.toContain("Ijrochi");
  });

  it("renders event metadata safely without raw HTML injection and handles null/empty metadata gracefully", () => {
    const untrustedEvent: AuditLogItem = {
      ...sampleEvent,
      metadata: {
        "<img src=x onerror=alert(1)>": "<script>alert('xss')</script>",
        selfRemoval: false,
        emptyVal: null,
      },
    };
    const modalHtml = renderToStaticMarkup(<AuditEventDetailModal item={untrustedEvent} onClose={noop} />);
    expect(modalHtml).toContain('role="dialog"');
    expect(modalHtml).toContain("&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;");
    expect(modalHtml).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(modalHtml).not.toContain("<script>");
    expect(modalHtml).not.toContain("<img");
    expect(modalHtml).not.toContain("actorUserId");
    expect(modalHtml).not.toContain("organizationId");

    const nullMetaHtml = renderToStaticMarkup(
      <AuditEventDetailModal item={{ ...sampleEvent, metadata: null }} onClose={noop} />,
    );
    expect(nullMetaHtml).toContain("Qo&#x27;shimcha ma&#x27;lumot mavjud emas.");

    const emptyMetaHtml = renderToStaticMarkup(
      <AuditEventDetailModal item={{ ...sampleEvent, metadata: {} }} onClose={noop} />,
    );
    expect(emptyMetaHtml).toContain("Qo&#x27;shimcha ma&#x27;lumot bo&#x27;sh.");
  });
});
