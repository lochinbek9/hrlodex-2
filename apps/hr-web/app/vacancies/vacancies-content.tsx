import { jobStatuses, requirementKinds, type JobStatusName, type JobSummary, type MembershipRoleName, type RequirementKindName } from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { Input, Label } from "@hrlodex/ui/input";
import Link from "next/link";
import type { FormEvent } from "react";
import { ROLE_LABELS } from "../../lib/audit-logs";
import { JOB_STATUS_LABELS, REQUIREMENT_KIND_LABELS, type RequirementDraftRow } from "../../lib/vacancies";

export type ResourceStatus = "initial-loading" | "refreshing" | "ready" | "error";

export function statusBadgeClass(status: JobStatusName): string {
  switch (status) {
    case "PUBLISHED":
      return "border-emerald-200 bg-emerald-50 text-emerald-800";
    case "CLOSED":
      return "border-zinc-200 bg-zinc-100 text-zinc-700";
    case "DRAFT":
      return "border-amber-200 bg-amber-50 text-amber-800";
  }
}

export function formatVacancyDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }
  return d.toISOString().slice(0, 10);
}

export function VacanciesAccessDeniedCard({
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
          ? "Vakansiyalar va baholash mezonlarini ko'rish uchun avval faol tashkilotga o'ting."
          : `Sizning joriy rolingiz (${role ? (ROLE_LABELS[role] ?? role) : "noma'lum"}) vakansiyalar bo'limini ochish huquqiga ega emas.`}
      </CardDescription>
      <div className="mt-4">
        <Link
          href="/"
          className="inline-flex h-9 items-center justify-center rounded-md border border-border bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
        >
          Asosiy sahifaga qaytish
        </Link>
      </div>
    </Card>
  );
}

export function VacanciesFeedbackBanner({
  feedback,
  onDismiss,
}: {
  feedback: { kind: "success" | "error"; message: string } | null;
  onDismiss: () => void;
}) {
  if (!feedback) {
    return null;
  }
  const isError = feedback.kind === "error";
  return (
    <div
      role={isError ? "alert" : "status"}
      className={`flex items-center justify-between gap-4 rounded-md border px-4 py-3 text-sm ${
        isError ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"
      }`}
    >
      <span>{feedback.message}</span>
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Yopish
      </Button>
    </div>
  );
}

export interface CreateVacancyCardProps {
  title: string;
  description: string;
  status: JobStatusName;
  requirements: readonly RequirementDraftRow[];
  submitting: boolean;
  formError: string | null;
  fieldErrors: Record<string, string>;
  onTitleChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onStatusChange: (status: JobStatusName) => void;
  onAddRequirement: () => void;
  onUpdateRequirement: (index: number, patch: Partial<Omit<RequirementDraftRow, "key">>) => void;
  onRemoveRequirement: (index: number) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function CreateVacancyCard({
  title,
  description,
  status,
  requirements,
  submitting,
  formError,
  fieldErrors,
  onTitleChange,
  onDescriptionChange,
  onStatusChange,
  onAddRequirement,
  onUpdateRequirement,
  onRemoveRequirement,
  onSubmit,
}: CreateVacancyCardProps) {
  return (
    <Card>
      <CardTitle>Yangi vakansiya yaratish</CardTitle>
      <CardDescription>
        Vakansiya tavsifi va nomzodlarni suhbatda baholash uchun asos bo&apos;ladigan talablarni kiriting.
      </CardDescription>

      <form className="mt-4 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="flex flex-col gap-2 sm:col-span-2">
            <Label htmlFor="vacancy-title">Lavozim nomi</Label>
            <Input
              id="vacancy-title"
              value={title}
              maxLength={160}
              placeholder="Masalan: Backend dasturchi (Node.js)"
              aria-invalid={fieldErrors.title ? true : undefined}
              onChange={(e) => onTitleChange(e.target.value)}
            />
            {fieldErrors.title ? <p className="text-sm text-red-600">{fieldErrors.title}</p> : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="vacancy-status">Holat</Label>
            <select
              id="vacancy-status"
              className="flex h-9 w-full rounded-md border border-border bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={status}
              onChange={(e) => onStatusChange(e.target.value as JobStatusName)}
            >
              {jobStatuses.map((st) => (
                <option key={st} value={st}>
                  {JOB_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="vacancy-description">Vakansiya tavsifi</Label>
          <textarea
            id="vacancy-description"
            rows={3}
            maxLength={5000}
            value={description}
            placeholder="Asosiy vazifalar, texnik muhit va kutilmalar..."
            aria-invalid={fieldErrors.description ? true : undefined}
            onChange={(e) => onDescriptionChange(e.target.value)}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-red-500"
          />
          {fieldErrors.description ? <p className="text-sm text-red-600">{fieldErrors.description}</p> : null}
        </div>

        <div className="flex flex-col gap-3 rounded-md border border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">Vakansiya talablari ({requirements.length})</p>
              <p className="text-xs text-muted-foreground">
                Har bir talab majburiy yoki ixtiyoriy ekanini hamda vaznini (1–10) belgilang.
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={onAddRequirement}>
              Talab qo&apos;shish
            </Button>
          </div>

          {requirements.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Hozircha talab qo&apos;shilmagan. Vakansiyani yaratgach ham talablarni qo&apos;shishingiz mumkin.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {requirements.map((req, index) => (
                <div key={req.key} className="grid grid-cols-1 gap-2 rounded-md bg-muted/40 p-3 sm:grid-cols-12">
                  <div className="flex flex-col gap-1 sm:col-span-6">
                    <Label htmlFor={`new-req-text-${index}`}>Talab #{index + 1}</Label>
                    <Input
                      id={`new-req-text-${index}`}
                      value={req.text}
                      maxLength={500}
                      placeholder="Masalan: PostgreSQL bo'yicha 2+ yillik tajriba"
                      aria-invalid={fieldErrors[`requirements.${index}.text`] ? true : undefined}
                      onChange={(e) => onUpdateRequirement(index, { text: e.target.value })}
                    />
                    {fieldErrors[`requirements.${index}.text`] ? (
                      <p className="text-xs text-red-600">{fieldErrors[`requirements.${index}.text`]}</p>
                    ) : null}
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-3">
                    <Label htmlFor={`new-req-kind-${index}`}>Turi</Label>
                    <select
                      id={`new-req-kind-${index}`}
                      value={req.kind}
                      onChange={(e) => onUpdateRequirement(index, { kind: e.target.value as RequirementKindName })}
                      className="flex h-9 w-full rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {requirementKinds.map((kind) => (
                        <option key={kind} value={kind}>
                          {REQUIREMENT_KIND_LABELS[kind]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <Label htmlFor={`new-req-weight-${index}`}>Vazn (1–10)</Label>
                    <Input
                      id={`new-req-weight-${index}`}
                      type="number"
                      min={1}
                      max={10}
                      value={req.weight}
                      aria-invalid={fieldErrors[`requirements.${index}.weight`] ? true : undefined}
                      onChange={(e) => onUpdateRequirement(index, { weight: e.target.value })}
                    />
                    {fieldErrors[`requirements.${index}.weight`] ? (
                      <p className="text-xs text-red-600">{fieldErrors[`requirements.${index}.weight`]}</p>
                    ) : null}
                  </div>

                  <div className="flex items-end sm:col-span-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Talab #${index + 1} ni o'chirish`}
                      onClick={() => onRemoveRequirement(index)}
                    >
                      O&apos;chirish
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {formError ? (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {formError}
          </p>
        ) : null}

        <div>
          <Button type="submit" disabled={submitting}>
            {submitting ? "Saqlanmoqda..." : "Vakansiya yaratish"}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export interface VacanciesListCardProps {
  status: ResourceStatus;
  items: readonly JobSummary[];
  statusFilter: "" | JobStatusName;
  errorMessage: string | null;
  onStatusFilterChange: (next: "" | JobStatusName) => void;
  onRefresh: () => void;
}

export function VacanciesListCard({
  status,
  items,
  statusFilter,
  errorMessage,
  onStatusFilterChange,
  onRefresh,
}: VacanciesListCardProps) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <CardTitle>Vakansiyalar ro&apos;yxati</CardTitle>
          <CardDescription>
            Tashkilotdagi vakansiyalar, talablar versiyasi va suhbat baholash mezonlari holati.
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>Holat bo&apos;yicha filtr</span>
            <select
              aria-label="Holat bo'yicha filtr"
              value={statusFilter}
              onChange={(e) => onStatusFilterChange(e.target.value as "" | JobStatusName)}
              className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">Barchasi</option>
              {jobStatuses.map((st) => (
                <option key={st} value={st}>
                  {JOB_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </label>
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={status === "initial-loading"}>
            {status === "refreshing" ? "Yangilanmoqda..." : "Yangilash"}
          </Button>
        </div>
      </div>

      {status === "initial-loading" ? (
        <p className="mt-6 text-sm text-muted-foreground">Vakansiyalar yuklanmoqda...</p>
      ) : null}

      {status === "error" ? (
        <div className="mt-6 flex flex-col items-start gap-3">
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {errorMessage ?? "Vakansiyalarni yuklashda xatolik yuz berdi."}
          </p>
          <Button variant="outline" size="sm" onClick={onRefresh}>
            Qayta urinish
          </Button>
        </div>
      ) : null}

      {status === "ready" || status === "refreshing" ? (
        items.length === 0 ? (
          <p className="mt-6 text-sm text-muted-foreground">
            {statusFilter
              ? "Tanlangan holat bo'yicha vakansiyalar topilmadi."
              : "Hozircha tashkilotda vakansiyalar yo'q."}
          </p>
        ) : (
          <div className="mt-6 overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                  <th className="py-2 pr-4 font-medium">Lavozim</th>
                  <th className="py-2 pr-4 font-medium">Holat</th>
                  <th className="py-2 pr-4 font-medium">Talablar</th>
                  <th className="py-2 pr-4 font-medium">Baholash mezoni</th>
                  <th className="py-2 pr-4 font-medium">Yangilangan</th>
                  <th className="py-2 text-right font-medium">Amal</th>
                </tr>
              </thead>
              <tbody>
                {items.map((job) => (
                  <tr key={job.id} className="border-b border-border/60 last:border-b-0">
                    <td className="py-3 pr-4 font-medium">
                      <div>{job.title}</div>
                      <div className="text-xs font-normal text-muted-foreground">Versiya v{job.version}</div>
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${statusBadgeClass(job.status)}`}
                      >
                        {JOB_STATUS_LABELS[job.status]}
                      </span>
                    </td>
                    <td className="py-3 pr-4">{job.requirementCount} ta talab</td>
                    <td className="py-3 pr-4">
                      {job.hasScorecard ? (
                        <span className="text-emerald-700">Sozlangan (v{job.scorecardVersion})</span>
                      ) : (
                        <span className="text-muted-foreground">Kiritilmagan</span>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-muted-foreground">{formatVacancyDate(job.updatedAt)}</td>
                    <td className="py-3 text-right">
                      <Link
                        href={`/vacancies/${job.id}`}
                        className="inline-flex h-8 items-center justify-center rounded-md border border-border bg-background px-3 text-sm font-medium transition-colors hover:bg-muted"
                      >
                        Boshqarish
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
    </Card>
  );
}
