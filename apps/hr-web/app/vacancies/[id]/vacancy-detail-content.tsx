import {
  jobStatuses,
  requirementKinds,
  type JobDetail,
  type JobRequirementItem,
  type JobStatusName,
  type RequirementKindName,
  type ScorecardDetail,
} from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { Input, Label } from "@hrlodex/ui/input";
import type { FormEvent } from "react";
import {
  JOB_STATUS_LABELS,
  REQUIREMENT_KIND_LABELS,
  type CriterionDraftRow,
  type RequirementDraftRow,
} from "../../../lib/vacancies";
import { statusBadgeClass } from "../vacancies-content";

export interface VacancyRequirementsEditorCardProps {
  job: JobDetail;
  canWrite: boolean;
  title: string;
  description: string;
  status: JobStatusName;
  requirements: readonly RequirementDraftRow[];
  saving: boolean;
  formError: string | null;
  fieldErrors: Record<string, string>;
  onTitleChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onStatusChange: (status: JobStatusName) => void;
  onAddRequirement: () => void;
  onUpdateRequirement: (index: number, patch: Partial<Omit<RequirementDraftRow, "key">>) => void;
  onMoveRequirement: (index: number, direction: -1 | 1) => void;
  onRemoveRequirement: (index: number) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function VacancyRequirementsEditorCard({
  job,
  canWrite,
  title,
  description,
  status,
  requirements,
  saving,
  formError,
  fieldErrors,
  onTitleChange,
  onDescriptionChange,
  onStatusChange,
  onAddRequirement,
  onUpdateRequirement,
  onMoveRequirement,
  onRemoveRequirement,
  onSubmit,
}: VacancyRequirementsEditorCardProps) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Vakansiya va talablar</CardTitle>
          <CardDescription>
            Talablar yoki ularning vazni o&apos;zgarganda vakansiya versiyasi avtomatik yangilanadi.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-medium ${statusBadgeClass(job.status)}`}
          >
            {JOB_STATUS_LABELS[job.status]}
          </span>
          <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium">
            Versiya v{job.version}
          </span>
        </div>
      </div>

      <form className="mt-5 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="flex flex-col gap-2 sm:col-span-2">
            <Label htmlFor="detail-job-title">Lavozim nomi</Label>
            <Input
              id="detail-job-title"
              value={title}
              disabled={!canWrite || saving}
              maxLength={160}
              aria-invalid={fieldErrors.title ? true : undefined}
              onChange={(e) => onTitleChange(e.target.value)}
            />
            {fieldErrors.title ? <p className="text-sm text-red-600">{fieldErrors.title}</p> : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="detail-job-status">Vakansiya holati</Label>
            <select
              id="detail-job-status"
              disabled={!canWrite || saving}
              value={status}
              onChange={(e) => onStatusChange(e.target.value as JobStatusName)}
              className="flex h-9 w-full rounded-md border border-border bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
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
          <Label htmlFor="detail-job-description">Vakansiya tavsifi</Label>
          <textarea
            id="detail-job-description"
            rows={4}
            disabled={!canWrite || saving}
            maxLength={5000}
            value={description}
            aria-invalid={fieldErrors.description ? true : undefined}
            onChange={(e) => onDescriptionChange(e.target.value)}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-invalid:border-red-500"
          />
          {fieldErrors.description ? <p className="text-sm text-red-600">{fieldErrors.description}</p> : null}
        </div>

        <div className="flex flex-col gap-3 rounded-md border border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">Talablar ro&apos;yxati ({requirements.length})</p>
              <p className="text-xs text-muted-foreground">
                AI baholash vaznlarni o&apos;zgartirmaydi — vaznlar faqat HR tomonidan belgilanadi.
              </p>
            </div>
            {canWrite ? (
              <Button type="button" variant="outline" size="sm" onClick={onAddRequirement} disabled={saving}>
                Talab qo&apos;shish
              </Button>
            ) : null}
          </div>

          {requirements.length === 0 ? (
            <p className="text-xs text-muted-foreground">Ushbu vakansiya uchun hali talablar kiritilmagan.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {requirements.map((req, index) => (
                <div key={req.key} className="grid grid-cols-1 gap-2 rounded-md bg-muted/40 p-3 sm:grid-cols-12">
                  <div className="flex flex-col gap-1 sm:col-span-5">
                    <Label htmlFor={`edit-req-text-${index}`}>Talab #{index + 1}</Label>
                    <Input
                      id={`edit-req-text-${index}`}
                      value={req.text}
                      disabled={!canWrite || saving}
                      maxLength={500}
                      aria-invalid={fieldErrors[`requirements.${index}.text`] ? true : undefined}
                      onChange={(e) => onUpdateRequirement(index, { text: e.target.value })}
                    />
                    {fieldErrors[`requirements.${index}.text`] ? (
                      <p className="text-xs text-red-600">{fieldErrors[`requirements.${index}.text`]}</p>
                    ) : null}
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-3">
                    <Label htmlFor={`edit-req-kind-${index}`}>Turi</Label>
                    <select
                      id={`edit-req-kind-${index}`}
                      value={req.kind}
                      disabled={!canWrite || saving}
                      onChange={(e) => onUpdateRequirement(index, { kind: e.target.value as RequirementKindName })}
                      className="flex h-9 w-full rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                    >
                      {requirementKinds.map((kind) => (
                        <option key={kind} value={kind}>
                          {REQUIREMENT_KIND_LABELS[kind]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <Label htmlFor={`edit-req-weight-${index}`}>Vazn (1–10)</Label>
                    <Input
                      id={`edit-req-weight-${index}`}
                      type="number"
                      min={1}
                      max={10}
                      disabled={!canWrite || saving}
                      value={req.weight}
                      aria-invalid={fieldErrors[`requirements.${index}.weight`] ? true : undefined}
                      onChange={(e) => onUpdateRequirement(index, { weight: e.target.value })}
                    />
                    {fieldErrors[`requirements.${index}.weight`] ? (
                      <p className="text-xs text-red-600">{fieldErrors[`requirements.${index}.weight`]}</p>
                    ) : null}
                  </div>

                  {canWrite ? (
                    <div className="flex items-end justify-end gap-1 sm:col-span-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={saving || index === 0}
                        aria-label={`Talab #${index + 1} yuqoriga`}
                        onClick={() => onMoveRequirement(index, -1)}
                      >
                        ↑
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={saving || index === requirements.length - 1}
                        aria-label={`Talab #${index + 1} pastga`}
                        onClick={() => onMoveRequirement(index, 1)}
                      >
                        ↓
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={saving}
                        aria-label={`Talab #${index + 1} o'chirish`}
                        onClick={() => onRemoveRequirement(index)}
                      >
                        O&apos;chirish
                      </Button>
                    </div>
                  ) : null}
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

        {canWrite ? (
          <div>
            <Button type="submit" disabled={saving}>
              {saving ? "Saqlanmoqda..." : "Vakansiyani saqlash"}
            </Button>
          </div>
        ) : null}
      </form>
    </Card>
  );
}

export interface ScorecardEditorCardProps {
  scorecard: ScorecardDetail | null;
  savedRequirements: readonly JobRequirementItem[];
  canWrite: boolean;
  name: string;
  description: string;
  criteria: readonly CriterionDraftRow[];
  saving: boolean;
  formError: string | null;
  fieldErrors: Record<string, string>;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onSeedFromRequirements: () => void;
  onAddCriterion: () => void;
  onUpdateCriterion: (index: number, patch: Partial<Omit<CriterionDraftRow, "key">>) => void;
  onMoveCriterion: (index: number, direction: -1 | 1) => void;
  onRemoveCriterion: (index: number) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function ScorecardEditorCard({
  scorecard,
  savedRequirements,
  canWrite,
  name,
  description,
  criteria,
  saving,
  formError,
  fieldErrors,
  onNameChange,
  onDescriptionChange,
  onSeedFromRequirements,
  onAddCriterion,
  onUpdateCriterion,
  onMoveCriterion,
  onRemoveCriterion,
  onSubmit,
}: ScorecardEditorCardProps) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Intervyu baholash mezonlari</CardTitle>
          <CardDescription>
            Nomzod javoblari ushbu mezonlar (1–5 shkala) va transkript dalillari asosida baholanadi. Yakuniy qarorni HR qabul qiladi.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2 text-xs">
          {scorecard ? (
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-800">
              Mezonlar v{scorecard.version}
            </span>
          ) : (
            <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium text-muted-foreground">
              Hali saqlanmagan
            </span>
          )}
        </div>
      </div>

      {scorecard?.isLocked ? (
        <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Ushbu mezonlar versiyasi (v{scorecard.version}) mavjud intervyuda ishlatilgan. O&apos;zgarishlarni saqlash oldingi natijalarni o&apos;zgartirmasdan yangi versiya (v{scorecard.version + 1}) yaratadi.
        </p>
      ) : null}

      <form className="mt-5 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="scorecard-name">Mezonlar to&apos;plami nomi</Label>
            <Input
              id="scorecard-name"
              value={name}
              disabled={!canWrite || saving}
              maxLength={160}
              aria-invalid={fieldErrors.name ? true : undefined}
              onChange={(e) => onNameChange(e.target.value)}
            />
            {fieldErrors.name ? <p className="text-sm text-red-600">{fieldErrors.name}</p> : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="scorecard-description">Umumiy izoh (ixtiyoriy)</Label>
            <Input
              id="scorecard-description"
              value={description}
              disabled={!canWrite || saving}
              maxLength={1000}
              placeholder="Masalan: Asosiy texnik suhbat mezonlari"
              onChange={(e) => onDescriptionChange(e.target.value)}
            />
          </div>
        </div>

        <div className="flex flex-col gap-3 rounded-md border border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">Mezonlar ({criteria.length})</p>
              <p className="text-xs text-muted-foreground">
                Har bir mezonni saqlangan vakansiya talabiga bog&apos;lashingiz mumkin (shkala: 1 dan 5 gacha).
              </p>
            </div>
            {canWrite ? (
              <div className="flex flex-wrap items-center gap-2">
                {savedRequirements.length > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    onClick={onSeedFromRequirements}
                  >
                    Talablardan mezon yaratish
                  </Button>
                ) : null}
                <Button type="button" variant="outline" size="sm" disabled={saving} onClick={onAddCriterion}>
                  Mezon qo&apos;shish
                </Button>
              </div>
            ) : null}
          </div>

          {fieldErrors.criteria ? <p className="text-sm text-red-600">{fieldErrors.criteria}</p> : null}

          {criteria.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Hozircha baholash mezoni qo&apos;shilmagan. &quot;Mezon qo&apos;shish&quot; yoki &quot;Talablardan mezon yaratish&quot; tugmasidan foydalaning.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {criteria.map((criterion, index) => (
                <div key={criterion.key} className="flex flex-col gap-3 rounded-md bg-muted/40 p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <div className="flex flex-col gap-1 sm:col-span-5">
                      <Label htmlFor={`criterion-name-${index}`}>Mezon #{index + 1} nomi</Label>
                      <Input
                        id={`criterion-name-${index}`}
                        value={criterion.name}
                        disabled={!canWrite || saving}
                        maxLength={160}
                        placeholder="Masalan: PostgreSQL va ma'lumotlar xavfsizligi"
                        aria-invalid={fieldErrors[`criteria.${index}.name`] ? true : undefined}
                        onChange={(e) => onUpdateCriterion(index, { name: e.target.value })}
                      />
                      {fieldErrors[`criteria.${index}.name`] ? (
                        <p className="text-xs text-red-600">{fieldErrors[`criteria.${index}.name`]}</p>
                      ) : null}
                    </div>

                    <div className="flex flex-col gap-1 sm:col-span-4">
                      <Label htmlFor={`criterion-req-${index}`}>Bog&apos;langan talab</Label>
                      <select
                        id={`criterion-req-${index}`}
                        value={criterion.jobRequirementId}
                        disabled={!canWrite || saving}
                        onChange={(e) => onUpdateCriterion(index, { jobRequirementId: e.target.value })}
                        className="flex h-9 w-full rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                      >
                        <option value="">Bog&apos;lanmagan (umumiy mezon)</option>
                        {savedRequirements.map((req) => (
                          <option key={req.id} value={req.id}>
                            [{REQUIREMENT_KIND_LABELS[req.kind]}] {req.text}
                          </option>
                        ))}
                      </select>
                      {fieldErrors[`criteria.${index}.jobRequirementId`] ? (
                        <p className="text-xs text-red-600">{fieldErrors[`criteria.${index}.jobRequirementId`]}</p>
                      ) : null}
                    </div>

                    <div className="flex flex-col gap-1 sm:col-span-2">
                      <Label htmlFor={`criterion-weight-${index}`}>Vazn (1–10)</Label>
                      <Input
                        id={`criterion-weight-${index}`}
                        type="number"
                        min={1}
                        max={10}
                        disabled={!canWrite || saving}
                        value={criterion.weight}
                        aria-invalid={fieldErrors[`criteria.${index}.weight`] ? true : undefined}
                        onChange={(e) => onUpdateCriterion(index, { weight: e.target.value })}
                      />
                      {fieldErrors[`criteria.${index}.weight`] ? (
                        <p className="text-xs text-red-600">{fieldErrors[`criteria.${index}.weight`]}</p>
                      ) : null}
                    </div>

                    <div className="flex items-end justify-end sm:col-span-1">
                      <span className="text-xs text-muted-foreground">1–5 ball</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-1 flex-col gap-1">
                      <Label htmlFor={`criterion-desc-${index}`}>Baholash yo&apos;riqnomasi (ixtiyoriy)</Label>
                      <Input
                        id={`criterion-desc-${index}`}
                        value={criterion.description}
                        disabled={!canWrite || saving}
                        maxLength={1000}
                        placeholder="Nomzod javobida qanday amaliy dalil kutiladi..."
                        onChange={(e) => onUpdateCriterion(index, { description: e.target.value })}
                      />
                    </div>

                    {canWrite ? (
                      <div className="flex items-end gap-1 pt-4">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving || index === 0}
                          aria-label={`Mezon #${index + 1} yuqoriga`}
                          onClick={() => onMoveCriterion(index, -1)}
                        >
                          ↑
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving || index === criteria.length - 1}
                          aria-label={`Mezon #${index + 1} pastga`}
                          onClick={() => onMoveCriterion(index, 1)}
                        >
                          ↓
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving}
                          aria-label={`Mezon #${index + 1} o'chirish`}
                          onClick={() => onRemoveCriterion(index)}
                        >
                          O&apos;chirish
                        </Button>
                      </div>
                    ) : null}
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

        {canWrite ? (
          <div>
            <Button type="submit" disabled={saving}>
              {saving ? "Saqlanmoqda..." : "Mezonlarni saqlash"}
            </Button>
          </div>
        ) : null}
      </form>
    </Card>
  );
}
