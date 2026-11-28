import {
  auditActions,
  auditResourceTypes,
  auditResults,
  hasPermission,
  permissionScope,
  type AuditAction,
  type AuditResourceType,
  type AuditResult,
  type MeResponse,
  type MembershipRoleName,
} from "@hrlodex/contracts";

export const ROLE_LABELS: Record<MembershipRoleName, string> = {
  OWNER: "Egasi",
  HR_MANAGER: "HR menejer",
  RECRUITER: "Rekruter",
  HIRING_MANAGER: "Bo'lim rahbari",
};

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  "auth.register": "Ro'yxatdan o'tish",
  "auth.login": "Tizimga kirish",
  "auth.logout": "Tizimdan chiqish",
  "org.create": "Tashkilot yaratish",
  "org.switch": "Tashkilot almashtirish",
  "invitation.create": "Taklif yaratish",
  "invitation.accept": "Taklifni qabul qilish",
  "invitation.revoke": "Taklifni bekor qilish",
  "member.role_change": "A'zo rolini o'zgartirish",
  "member.remove": "A'zoni o'chirish",
  "job.create": "Vakansiya yaratish",
  "job.update": "Vakansiyani yangilash",
  "scorecard.upsert": "Baholash mezonlarini saqlash",
  "questions.upsert": "Intervyu savollarini saqlash",
  "candidate.create": "Nomzod profilini yaratish",
  "application.create": "Vakansiyaga nomzod biriktirish",
  "interview.create": "Suhbat sessiyasini yaratish",
  "interview.invite": "Nomzod suhbat havolasini yaratish",
  "interview.access": "Nomzod suhbat havolasini ochishi",
  "interview.consent": "Nomzod roziligini tasdiqlash",
  "consent.withdraw": "Nomzod roziligini qaytarib olish",
  "interview.start": "Suhbatni boshlash",
  "interview.cancel": "Suhbatni bekor qilish",
  "interview.expire": "Suhbat muddati tugashi",
};

export const AUDIT_RESOURCE_LABELS: Record<AuditResourceType, string> = {
  user: "Foydalanuvchi",
  session: "Sessiya",
  organization: "Tashkilot",
  invitation: "Taklif",
  membership: "A'zolik",
  job: "Vakansiya",
  scorecard: "Baholash mezoni",
  candidate: "Nomzod",
  application: "Ariza",
  interview: "Suhbat",
  interview_invitation: "Suhbat taklifi",
  consent: "Rozilik",
};

export const AUDIT_RESULT_LABELS: Record<AuditResult, string> = {
  success: "Muvaffaqiyatli",
  denied: "Rad etilgan",
  failure: "Xatolik",
};

export interface WorkspaceNavItem {
  href: "/" | "/vacancies" | "/team" | "/audit-logs";
  label: string;
}

/** Navigation items visible for the active organization's role, driven strictly by permission helpers. */
export function getWorkspaceNavItems(role: MembershipRoleName | null | undefined): WorkspaceNavItem[] {
  const items: WorkspaceNavItem[] = [{ href: "/", label: "Asosiy" }];
  // Assigned-scope HIRING_MANAGER access is deferred until B2.9 (job_assignments).
  if (permissionScope(role, "jobs.read") === "all") {
    items.push({ href: "/vacancies", label: "Vakansiyalar" });
  }
  if (hasPermission(role, "members.read")) {
    items.push({ href: "/team", label: "Jamoa" });
  }
  if (hasPermission(role, "audit.read")) {
    items.push({ href: "/audit-logs", label: "Audit jurnali" });
  }
  return items;
}

export type AuditPageAccess =
  | { kind: "allowed"; organizationId: string; organizationName: string; role: MembershipRoleName }
  | { kind: "no-organization" }
  | { kind: "forbidden"; role: MembershipRoleName };

/** Evaluates route-level access to /audit-logs from the authenticated /auth/me payload. */
export function resolveAuditPageAccess(me: MeResponse): AuditPageAccess {
  if (!me.activeOrganization) {
    return { kind: "no-organization" };
  }
  const { organizationId, organizationName, role } = me.activeOrganization;
  if (!hasPermission(role, "audit.read")) {
    return { kind: "forbidden", role };
  }
  return { kind: "allowed", organizationId, organizationName, role };
}

export interface AuditFilterValues {
  action: "" | AuditAction;
  resourceType: "" | AuditResourceType;
  result: "" | AuditResult;
  from: string;
  to: string;
}

export const EMPTY_AUDIT_FILTERS: AuditFilterValues = {
  action: "",
  resourceType: "",
  result: "",
  from: "",
  to: "",
};

export function hasActiveAuditFilters(filters: AuditFilterValues): boolean {
  return Boolean(
    filters.action ||
      filters.resourceType ||
      filters.result ||
      filters.from.trim() ||
      filters.to.trim(),
  );
}

/** Converts a non-empty datetime-local or ISO string to a canonical UTC ISO-8601 timestamp, or null if invalid. */
export function toIsoTimestampOrNull(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}

/** Validates filter inputs before calling the API. Returns a user-facing Uzbek message or null when valid. */
export function validateAuditFilters(filters: AuditFilterValues): string | null {
  if (filters.action && !(auditActions as readonly string[]).includes(filters.action)) {
    return "Tanlangan amal noto'g'ri.";
  }
  if (filters.resourceType && !(auditResourceTypes as readonly string[]).includes(filters.resourceType)) {
    return "Tanlangan resurs turi noto'g'ri.";
  }
  if (filters.result && !(auditResults as readonly string[]).includes(filters.result)) {
    return "Tanlangan natija noto'g'ri.";
  }
  const fromIso = filters.from.trim() ? toIsoTimestampOrNull(filters.from) : null;
  if (filters.from.trim() && !fromIso) {
    return "Boshlanish vaqti noto'g'ri.";
  }
  const toIso = filters.to.trim() ? toIsoTimestampOrNull(filters.to) : null;
  if (filters.to.trim() && !toIso) {
    return "Tugash vaqti noto'g'ri.";
  }
  if (fromIso && toIso && new Date(fromIso).getTime() > new Date(toIso).getTime()) {
    return "Boshlanish vaqti tugash vaqtidan keyin bo'lishi mumkin emas.";
  }
  return null;
}

export const DEFAULT_AUDIT_PAGE_SIZE = 25;

/**
 * Serializes GET /audit-logs query parameters.
 * - Omits empty filters instead of sending empty strings.
 * - Passes the API's opaque cursor verbatim without decoding or modifying it.
 * - Never sends `organizationId`.
 */
export function buildAuditLogsPath(
  filters: AuditFilterValues,
  cursor: string | null = null,
  limit: number = DEFAULT_AUDIT_PAGE_SIZE,
): string {
  const params = new URLSearchParams();
  params.set("limit", String(limit));

  if (cursor !== null && cursor.length > 0) {
    params.set("cursor", cursor);
  }
  if (filters.action && (auditActions as readonly string[]).includes(filters.action)) {
    params.set("action", filters.action);
  }
  if (filters.resourceType && (auditResourceTypes as readonly string[]).includes(filters.resourceType)) {
    params.set("resourceType", filters.resourceType);
  }
  if (filters.result && (auditResults as readonly string[]).includes(filters.result)) {
    params.set("result", filters.result);
  }

  const fromIso = toIsoTimestampOrNull(filters.from);
  if (fromIso) {
    params.set("from", fromIso);
  }
  const toIso = toIsoTimestampOrNull(filters.to);
  if (toIso) {
    params.set("to", toIso);
  }

  return `/audit-logs?${params.toString()}`;
}

export interface AuditPaginationState {
  /** Opaque cursor used to load the current page (`null` on page 1). */
  currentCursor: string | null;
  /** Stack of previously visited page cursors (`null` represents page 1). */
  cursorHistory: (string | null)[];
}

export function createInitialPaginationState(): AuditPaginationState {
  return { currentCursor: null, cursorHistory: [] };
}

export function resetPaginationForFilters(): AuditPaginationState {
  return createInitialPaginationState();
}

export function goToNextCursorPage(state: AuditPaginationState, nextCursor: string | null): AuditPaginationState {
  if (!nextCursor) {
    return state;
  }
  return {
    currentCursor: nextCursor,
    cursorHistory: [...state.cursorHistory, state.currentCursor],
  };
}

export function goToPreviousCursorPage(state: AuditPaginationState): AuditPaginationState {
  if (state.cursorHistory.length === 0) {
    return state;
  }
  const previous = state.cursorHistory[state.cursorHistory.length - 1] ?? null;
  return {
    currentCursor: previous,
    cursorHistory: state.cursorHistory.slice(0, -1),
  };
}

/**
 * Cancels superseded in-flight audit requests and guarantees out-of-order responses
 * from rapid filter/page changes never overwrite newer results.
 */
export function createAuditRequestSequencer() {
  let sequence = 0;
  let activeController: AbortController | null = null;

  return {
    begin(): { id: number; signal: AbortSignal } {
      activeController?.abort();
      sequence += 1;
      const controller = new AbortController();
      activeController = controller;
      return { id: sequence, signal: controller.signal };
    },
    isCurrent(id: number): boolean {
      return id === sequence && activeController !== null && !activeController.signal.aborted;
    },
    abortAll(): void {
      activeController?.abort();
      activeController = null;
      sequence += 1;
    },
  };
}
