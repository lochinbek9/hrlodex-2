import {
  auditActions,
  auditResourceTypes,
  auditResults,
  type AuditAction,
  type AuditLogItem,
  type AuditResourceType,
  type AuditResult,
  type MembershipRoleName,
} from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { Input, Label } from "@hrlodex/ui/input";
import { cn } from "@hrlodex/ui/utils";
import Link from "next/link";
import {
  AUDIT_ACTION_LABELS,
  AUDIT_RESOURCE_LABELS,
  AUDIT_RESULT_LABELS,
  ROLE_LABELS,
  hasActiveAuditFilters,
  type AuditFilterValues,
} from "../../lib/audit-logs";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-border bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

const RESULT_BADGE_CLASSES: Record<AuditResult, string> = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  denied: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200",
  failure: "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200",
};

export function formatAuditTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatMetadataValue(value: string | number | boolean | null): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

export function AuditAccessDeniedCard({
  reason,
  role,
}: {
  reason: "no-organization" | "forbidden";
  role?: MembershipRoleName;
}) {
  return (
    <Card>
      <CardTitle>{reason === "no-organization" ? "Faol tashkilot tanlanmagan" : "Ruxsat yo'q"}</CardTitle>
      <CardDescription>
        {reason === "no-organization"
          ? "Audit jurnalini ko'rish uchun avval faol tashkilotga ega bo'lishingiz kerak."
          : `Audit jurnalini faqat tashkilot egasi (OWNER) ko'ra oladi. Sizning joriy rolingiz: ${role ? (ROLE_LABELS[role] ?? role) : "noma'lum"}.`}
      </CardDescription>
      <div className="mt-4">
        <Link
          href="/"
          className="inline-flex h-9 items-center justify-center rounded-md border border-border bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Asosiy sahifaga qaytish
        </Link>
      </div>
    </Card>
  );
}

export interface AuditFiltersCardProps {
  filters: AuditFilterValues;
  validationError: string | null;
  refreshing: boolean;
  onChange: (next: AuditFilterValues) => void;
  onReset: () => void;
  onRefresh: () => void;
}

export function AuditFiltersCard({
  filters,
  validationError,
  refreshing,
  onChange,
  onReset,
  onRefresh,
}: AuditFiltersCardProps) {
  const active = hasActiveAuditFilters(filters);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Filtrlar</CardTitle>
          <CardDescription>Audit yozuvlarini amal, resurs turi, natija va vaqt oralig&apos;i bo&apos;yicha saralang.</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {active ? (
            <Button variant="ghost" size="sm" onClick={onReset}>
              Filtrlarni tozalash
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing || validationError !== null}>
            {refreshing ? "Yangilanmoqda..." : "Yangilash"}
          </Button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-filter-action">Amal</Label>
          <select
            id="audit-filter-action"
            className={SELECT_CLASS}
            value={filters.action}
            onChange={(e) => onChange({ ...filters, action: e.target.value as "" | AuditAction })}
          >
            <option value="">Barcha amallar</option>
            {auditActions.map((action) => (
              <option key={action} value={action}>
                {AUDIT_ACTION_LABELS[action]} ({action})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-filter-resource">Resurs turi</Label>
          <select
            id="audit-filter-resource"
            className={SELECT_CLASS}
            value={filters.resourceType}
            onChange={(e) => onChange({ ...filters, resourceType: e.target.value as "" | AuditResourceType })}
          >
            <option value="">Barcha resurslar</option>
            {auditResourceTypes.map((resourceType) => (
              <option key={resourceType} value={resourceType}>
                {AUDIT_RESOURCE_LABELS[resourceType]} ({resourceType})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-filter-result">Natija</Label>
          <select
            id="audit-filter-result"
            className={SELECT_CLASS}
            value={filters.result}
            onChange={(e) => onChange({ ...filters, result: e.target.value as "" | AuditResult })}
          >
            <option value="">Barcha natijalar</option>
            {auditResults.map((result) => (
              <option key={result} value={result}>
                {AUDIT_RESULT_LABELS[result]} ({result})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-filter-from">Boshlanish vaqti</Label>
          <Input
            id="audit-filter-from"
            type="datetime-local"
            value={filters.from}
            aria-invalid={validationError ? true : undefined}
            onChange={(e) => onChange({ ...filters, from: e.target.value })}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="audit-filter-to">Tugash vaqti</Label>
          <Input
            id="audit-filter-to"
            type="datetime-local"
            value={filters.to}
            aria-invalid={validationError ? true : undefined}
            onChange={(e) => onChange({ ...filters, to: e.target.value })}
          />
        </div>
      </div>

      {validationError ? (
        <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {validationError}
        </p>
      ) : null}
    </Card>
  );
}

export interface AuditTableCardProps {
  status: "initial-loading" | "refreshing" | "ready" | "error";
  items: AuditLogItem[];
  nextCursor: string | null;
  pageNumber: number;
  canGoPrevious: boolean;
  hasActiveFilters: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  onResetFilters: () => void;
  onPreviousPage: () => void;
  onNextPage: () => void;
  onSelectEvent: (item: AuditLogItem) => void;
}

export function AuditTableCard({
  status,
  items,
  nextCursor,
  pageNumber,
  canGoPrevious,
  hasActiveFilters,
  errorMessage,
  onRetry,
  onResetFilters,
  onPreviousPage,
  onNextPage,
  onSelectEvent,
}: AuditTableCardProps) {
  const isBusy = status === "initial-loading" || status === "refreshing";

  return (
    <Card className="p-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-6 py-4">
        <div>
          <CardTitle>Audit yozuvlari</CardTitle>
          <CardDescription>Faol tashkilotdagi xavfsizlik va boshqaruv hodisalari tarixi.</CardDescription>
        </div>
        {status === "refreshing" ? (
          <span aria-live="polite" className="text-xs font-medium text-muted-foreground">
            Yangilanmoqda...
          </span>
        ) : null}
      </div>

      {status === "initial-loading" ? (
        <div className="px-6 py-12 text-center text-sm text-muted-foreground">Audit jurnali yuklanmoqda...</div>
      ) : null}

      {status === "error" ? (
        <div className="flex flex-col items-start gap-3 px-6 py-8">
          <p role="alert" className="w-full rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {errorMessage ?? "Audit yozuvlarini yuklab bo'lmadi."}
          </p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Qayta urinish
          </Button>
        </div>
      ) : null}

      {(status === "ready" || status === "refreshing") && items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <p className="text-sm text-muted-foreground">
            {hasActiveFilters
              ? "Tanlangan filtrlar bo'yicha audit yozuvlari topilmadi."
              : "Hozircha audit yozuvlari mavjud emas."}
          </p>
          {hasActiveFilters ? (
            <Button variant="outline" size="sm" onClick={onResetFilters}>
              Filtrlarni tozalash
            </Button>
          ) : null}
        </div>
      ) : null}

      {(status === "ready" || status === "refreshing") && items.length > 0 ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-muted-foreground">
                  <th scope="col" className="px-6 py-3 font-medium">
                    Vaqt
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Amal
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Resurs turi
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Resurs ID
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Natija
                  </th>
                  <th scope="col" className="px-6 py-3 text-right font-medium">
                    Tafsilotlar
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((item) => (
                  <tr key={item.id} className="transition-colors hover:bg-muted/30">
                    <td className="whitespace-nowrap px-6 py-3.5 tabular-nums text-muted-foreground">
                      <time dateTime={item.createdAt}>{formatAuditTimestamp(item.createdAt)}</time>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-medium">{AUDIT_ACTION_LABELS[item.action] ?? item.action}</div>
                      <div className="text-xs text-muted-foreground">{item.action}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <div>{AUDIT_RESOURCE_LABELS[item.resourceType] ?? item.resourceType}</div>
                      <div className="text-xs text-muted-foreground">{item.resourceType}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs text-muted-foreground">
                      {item.resourceId ?? "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span
                        className={cn(
                          "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium",
                          RESULT_BADGE_CLASSES[item.result],
                        )}
                      >
                        {AUDIT_RESULT_LABELS[item.result] ?? item.result}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-6 py-3.5 text-right">
                      <Button variant="ghost" size="sm" onClick={() => onSelectEvent(item)}>
                        Ko&apos;rish
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-3.5 text-sm">
            <div className="text-muted-foreground">
              <span>Sahifa {pageNumber}</span>
              {nextCursor === null ? <span> · Oxirgi sahifa — boshqa yozuvlar yo&apos;q.</span> : null}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={onPreviousPage} disabled={!canGoPrevious || isBusy}>
                Oldingi sahifa
              </Button>
              <Button variant="outline" size="sm" onClick={onNextPage} disabled={nextCursor === null || isBusy}>
                Keyingi sahifa
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </Card>
  );
}

export interface AuditEventDetailModalProps {
  item: AuditLogItem | null;
  onClose: () => void;
}

/**
 * Safely renders the API fields of a single audit event (`id`, `createdAt`, `action`,
 * `resourceType`, `resourceId`, `result`, `metadata`) using plain React text nodes only.
 */
export function AuditEventDetailModal({ item, onClose }: AuditEventDetailModalProps) {
  if (!item) {
    return null;
  }

  const metadataEntries = item.metadata !== null ? Object.entries(item.metadata) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-detail-title"
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-card p-6 text-card-foreground shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="audit-detail-title" className="text-lg font-semibold leading-none">
              Audit hodisasi tafsilotlari
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">{AUDIT_ACTION_LABELS[item.action] ?? item.action}</p>
          </div>
          <Button variant="outline" size="sm" onClick={onClose}>
            Yopish
          </Button>
        </div>

        <dl className="mt-6 divide-y divide-border border-y border-border text-sm">
          <div className="grid grid-cols-3 gap-2 py-2.5">
            <dt className="text-muted-foreground">Hodisa ID</dt>
            <dd className="col-span-2 break-all font-mono text-xs">{item.id}</dd>
          </div>
          <div className="grid grid-cols-3 gap-2 py-2.5">
            <dt className="text-muted-foreground">Vaqt</dt>
            <dd className="col-span-2 tabular-nums">
              <time dateTime={item.createdAt}>{formatAuditTimestamp(item.createdAt)}</time>
              <span className="ml-2 text-xs text-muted-foreground">({item.createdAt})</span>
            </dd>
          </div>
          <div className="grid grid-cols-3 gap-2 py-2.5">
            <dt className="text-muted-foreground">Amal</dt>
            <dd className="col-span-2">
              {AUDIT_ACTION_LABELS[item.action] ?? item.action}{" "}
              <span className="font-mono text-xs text-muted-foreground">({item.action})</span>
            </dd>
          </div>
          <div className="grid grid-cols-3 gap-2 py-2.5">
            <dt className="text-muted-foreground">Resurs turi</dt>
            <dd className="col-span-2">
              {AUDIT_RESOURCE_LABELS[item.resourceType] ?? item.resourceType}{" "}
              <span className="font-mono text-xs text-muted-foreground">({item.resourceType})</span>
            </dd>
          </div>
          <div className="grid grid-cols-3 gap-2 py-2.5">
            <dt className="text-muted-foreground">Resurs ID</dt>
            <dd className="col-span-2 break-all font-mono text-xs">{item.resourceId ?? "—"}</dd>
          </div>
          <div className="grid grid-cols-3 gap-2 py-2.5">
            <dt className="text-muted-foreground">Natija</dt>
            <dd className="col-span-2">
              <span
                className={cn(
                  "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium",
                  RESULT_BADGE_CLASSES[item.result],
                )}
              >
                {AUDIT_RESULT_LABELS[item.result] ?? item.result} ({item.result})
              </span>
            </dd>
          </div>
        </dl>

        <div className="mt-5">
          <h3 className="text-sm font-medium">Qo&apos;shimcha ma&apos;lumotlar (metadata)</h3>
          {metadataEntries === null ? (
            <p className="mt-2 text-sm text-muted-foreground">Qo&apos;shimcha ma&apos;lumot mavjud emas.</p>
          ) : metadataEntries.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Qo&apos;shimcha ma&apos;lumot bo&apos;sh.</p>
          ) : (
            <dl className="mt-3 divide-y divide-border rounded-md border border-border bg-muted/30 px-3 text-sm">
              {metadataEntries.map(([key, value]) => (
                <div key={key} className="grid grid-cols-3 gap-2 py-2">
                  <dt className="break-all font-mono text-xs text-muted-foreground">{key}</dt>
                  <dd className="col-span-2 break-words font-mono text-xs">{formatMetadataValue(value)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </div>
  );
}
