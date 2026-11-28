import {
  jobStatuses,
  requirementKinds,
  type ApplicationItem,
  type JobDetail,
  type JobRequirementItem,
  type JobStatusName,
  type RequirementKindName,
  type ScorecardCriterionItem,
  type ScorecardDetail,
} from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { Input, Label } from "@hrlodex/ui/input";
import type { FormEvent } from "react";
import {
  INTERVIEW_STATUS_LABELS,
  JOB_STATUS_LABELS,
  REQUIREMENT_KIND_LABELS,
  type CriterionDraftRow,
  type QuestionDraftRow,
  type RequirementDraftRow,
} from "../../../lib/vacancies";
import { statusBadgeClass, type ResourceStatus } from "../vacancies-content";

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

export interface QuestionsEditorCardProps {
  scorecard: ScorecardDetail | null;
  savedCriteria: readonly ScorecardCriterionItem[];
  canWrite: boolean;
  questions: readonly QuestionDraftRow[];
  saving: boolean;
  formError: string | null;
  fieldErrors: Record<string, string>;
  onAddQuestion: () => void;
  onUpdateQuestion: (index: number, patch: Partial<Omit<QuestionDraftRow, "key">>) => void;
  onMoveQuestion: (index: number, direction: -1 | 1) => void;
  onRemoveQuestion: (index: number) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function QuestionsEditorCard({
  scorecard,
  savedCriteria,
  canWrite,
  questions,
  saving,
  formError,
  fieldErrors,
  onAddQuestion,
  onUpdateQuestion,
  onMoveQuestion,
  onRemoveQuestion,
  onSubmit,
}: QuestionsEditorCardProps) {
  const hasScorecard = scorecard !== null;

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Intervyu savollari</CardTitle>
          <CardDescription>
            Nomzodlarga aynan shu tartibda beriladigan deterministik savollar ro&apos;yxati (jonli improvizatsiyasiz).
          </CardDescription>
        </div>
        {scorecard ? (
          <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium">
            {scorecard.questions.length} ta saqlangan savol (v{scorecard.version})
          </span>
        ) : null}
      </div>

      {!hasScorecard ? (
        <p className="mt-4 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          Intervyu savollarini kiritishdan oldin yuqorida kamida bitta baholash mezonini saqlang.
        </p>
      ) : (
        <form className="mt-5 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          <div className="flex flex-col gap-3 rounded-md border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">Savollar ketma-ketligi ({questions.length})</p>
              {canWrite ? (
                <Button type="button" variant="outline" size="sm" disabled={saving} onClick={onAddQuestion}>
                  Savol qo&apos;shish
                </Button>
              ) : null}
            </div>

            {questions.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Hozircha savollar kiritilmagan. Suhbat taklifini yuborish uchun kamida bitta savol saqlang.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {questions.map((question, index) => (
                  <div key={question.key} className="flex flex-col gap-3 rounded-md bg-muted/40 p-3">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`question-prompt-${index}`}>Savol #{index + 1} matni</Label>
                      <textarea
                        id={`question-prompt-${index}`}
                        rows={2}
                        maxLength={1000}
                        disabled={!canWrite || saving}
                        value={question.promptText}
                        placeholder="Masalan: PostgreSQL RLS siyosatlarini loyihada qanday tekshirgansiz?"
                        aria-invalid={fieldErrors[`questions.${index}.promptText`] ? true : undefined}
                        onChange={(e) => onUpdateQuestion(index, { promptText: e.target.value })}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-invalid:border-red-500"
                      />
                      {fieldErrors[`questions.${index}.promptText`] ? (
                        <p className="text-xs text-red-600">{fieldErrors[`questions.${index}.promptText`]}</p>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <div className="flex flex-col gap-1 sm:col-span-5">
                        <Label htmlFor={`question-guidance-${index}`}>Nomzod uchun izoh (ixtiyoriy)</Label>
                        <Input
                          id={`question-guidance-${index}`}
                          value={question.guidanceText}
                          disabled={!canWrite || saving}
                          maxLength={500}
                          placeholder="Masalan: Aniq arxitektura misolini keltiring"
                          onChange={(e) => onUpdateQuestion(index, { guidanceText: e.target.value })}
                        />
                      </div>

                      <div className="flex flex-col gap-1 sm:col-span-4">
                        <Label htmlFor={`question-criterion-${index}`}>Asosiy mezon (ixtiyoriy)</Label>
                        <select
                          id={`question-criterion-${index}`}
                          value={question.criterionId}
                          disabled={!canWrite || saving}
                          onChange={(e) => onUpdateQuestion(index, { criterionId: e.target.value })}
                          className="flex h-9 w-full rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                        >
                          <option value="">Umumiy savol</option>
                          {savedCriteria.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex flex-col gap-1 sm:col-span-3">
                        <Label htmlFor={`question-seconds-${index}`}>Vaqt limiti (30–300 s)</Label>
                        <Input
                          id={`question-seconds-${index}`}
                          type="number"
                          min={30}
                          max={300}
                          disabled={!canWrite || saving}
                          value={question.maxAnswerSeconds}
                          aria-invalid={fieldErrors[`questions.${index}.maxAnswerSeconds`] ? true : undefined}
                          onChange={(e) => onUpdateQuestion(index, { maxAnswerSeconds: e.target.value })}
                        />
                        {fieldErrors[`questions.${index}.maxAnswerSeconds`] ? (
                          <p className="text-xs text-red-600">{fieldErrors[`questions.${index}.maxAnswerSeconds`]}</p>
                        ) : null}
                      </div>
                    </div>

                    {canWrite ? (
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving || index === 0}
                          aria-label={`Savol #${index + 1} yuqoriga`}
                          onClick={() => onMoveQuestion(index, -1)}
                        >
                          ↑
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving || index === questions.length - 1}
                          aria-label={`Savol #${index + 1} pastga`}
                          onClick={() => onMoveQuestion(index, 1)}
                        >
                          ↓
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving}
                          aria-label={`Savol #${index + 1} o'chirish`}
                          onClick={() => onRemoveQuestion(index)}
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
                {saving ? "Saqlanmoqda..." : "Savollarni saqlash"}
              </Button>
            </div>
          ) : null}
        </form>
      )}
    </Card>
  );
}

export interface CandidateInvitationsCardProps {
  job: JobDetail;
  status: ResourceStatus;
  applications: readonly ApplicationItem[];
  canWriteCandidates: boolean;
  canScheduleInterviews: boolean;
  candidateName: string;
  candidateEmail: string;
  candidatePhone: string;
  candidateSubmitting: boolean;
  candidateFormError: string | null;
  candidateFieldErrors: Record<string, string>;
  pendingActionId: string | null;
  issuedInvite: { candidateEmail: string; inviteUrl: string } | null;
  copiedInvite: boolean;
  listError: string | null;
  onCandidateNameChange: (value: string) => void;
  onCandidateEmailChange: (value: string) => void;
  onCandidatePhoneChange: (value: string) => void;
  onCreateCandidate: (event: FormEvent<HTMLFormElement>) => void;
  onScheduleInterview: (applicationId: string) => void;
  onReissueInvite: (interviewId: string) => void;
  onCancelInterview: (interviewId: string) => void;
  onCopyInviteUrl: () => void;
  onDismissInviteUrl: () => void;
  onRefresh: () => void;
}

export function CandidateInvitationsCard({
  job,
  status,
  applications,
  canWriteCandidates,
  canScheduleInterviews,
  candidateName,
  candidateEmail,
  candidatePhone,
  candidateSubmitting,
  candidateFormError,
  candidateFieldErrors,
  pendingActionId,
  issuedInvite,
  copiedInvite,
  listError,
  onCandidateNameChange,
  onCandidateEmailChange,
  onCandidatePhoneChange,
  onCreateCandidate,
  onScheduleInterview,
  onReissueInvite,
  onCancelInterview,
  onCopyInviteUrl,
  onDismissInviteUrl,
  onRefresh,
}: CandidateInvitationsCardProps) {
  const readyToSchedule =
    job.status === "PUBLISHED" &&
    job.scorecard !== null &&
    job.scorecard.criteria.length > 0 &&
    job.scorecard.questions.length > 0;

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Nomzodlar va suhbat takliflari</CardTitle>
          <CardDescription>
            Nomzodni vakansiyaga biriktiring va bir martalik xavfsiz suhbat havolasini nusxalab yuboring.
          </CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={onRefresh} disabled={status === "initial-loading"}>
          {status === "refreshing" ? "Yangilanmoqda..." : "Yangilash"}
        </Button>
      </div>

      {!readyToSchedule ? (
        <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Suhbat havolasini yaratish uchun vakansiya <strong>E&apos;lon qilingan</strong> bo&apos;lishi hamda kamida bitta mezon va bitta intervyu savoli saqlangan bo&apos;lishi shart.
        </p>
      ) : null}

      {issuedInvite ? (
        <div className="mt-4 flex flex-col gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-4">
          <p className="text-sm font-medium text-emerald-900">
            {issuedInvite.candidateEmail} uchun bir martalik suhbat havolasi tayyor (faqat hozir ko&apos;rsatiladi):
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Bir martalik nomzod suhbat havolasi"
              readOnly
              value={issuedInvite.inviteUrl}
              className="flex-1 bg-background font-mono text-xs"
            />
            <Button type="button" size="sm" variant="outline" onClick={onCopyInviteUrl}>
              {copiedInvite ? "Nusxalandi" : "Nusxalash"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onDismissInviteUrl}>
              Yopish
            </Button>
          </div>
        </div>
      ) : null}

      {canWriteCandidates ? (
        <form className="mt-5 flex flex-col gap-3 rounded-md border border-border p-4" onSubmit={onCreateCandidate} noValidate>
          <p className="text-sm font-medium">Yangi nomzod qo&apos;shish</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="cand-full-name">Nomzod ism va familiyasi</Label>
              <Input
                id="cand-full-name"
                value={candidateName}
                maxLength={120}
                disabled={candidateSubmitting}
                aria-invalid={candidateFieldErrors.fullName ? true : undefined}
                onChange={(e) => onCandidateNameChange(e.target.value)}
              />
              {candidateFieldErrors.fullName ? (
                <p className="text-xs text-red-600">{candidateFieldErrors.fullName}</p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1">
              <Label htmlFor="cand-email">Nomzod emaili</Label>
              <Input
                id="cand-email"
                type="email"
                value={candidateEmail}
                maxLength={254}
                disabled={candidateSubmitting}
                aria-invalid={candidateFieldErrors.email ? true : undefined}
                onChange={(e) => onCandidateEmailChange(e.target.value)}
              />
              {candidateFieldErrors.email ? <p className="text-xs text-red-600">{candidateFieldErrors.email}</p> : null}
            </div>

            <div className="flex flex-col gap-1">
              <Label htmlFor="cand-phone">Telefon (ixtiyoriy)</Label>
              <Input
                id="cand-phone"
                value={candidatePhone}
                maxLength={40}
                disabled={candidateSubmitting}
                placeholder="+998..."
                aria-invalid={candidateFieldErrors.phone ? true : undefined}
                onChange={(e) => onCandidatePhoneChange(e.target.value)}
              />
              {candidateFieldErrors.phone ? <p className="text-xs text-red-600">{candidateFieldErrors.phone}</p> : null}
            </div>
          </div>

          {candidateFormError ? (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {candidateFormError}
            </p>
          ) : null}

          <div>
            <Button type="submit" size="sm" disabled={candidateSubmitting}>
              {candidateSubmitting ? "Qo'shilmoqda..." : "Nomzodni qo'shish"}
            </Button>
          </div>
        </form>
      ) : null}

      {status === "initial-loading" ? (
        <p className="mt-5 text-sm text-muted-foreground">Nomzodlar ro&apos;yxati yuklanmoqda...</p>
      ) : null}

      {status === "error" ? (
        <div className="mt-5 flex flex-col items-start gap-2">
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {listError ?? "Nomzodlarni yuklashda xatolik yuz berdi."}
          </p>
          <Button size="sm" variant="outline" onClick={onRefresh}>
            Qayta urinish
          </Button>
        </div>
      ) : null}

      {status === "ready" || status === "refreshing" ? (
        applications.length === 0 ? (
          <p className="mt-5 text-sm text-muted-foreground">Ushbu vakansiya uchun hali nomzodlar qo&apos;shilmagan.</p>
        ) : (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                  <th className="py-2 pr-4 font-medium">Nomzod</th>
                  <th className="py-2 pr-4 font-medium">Suhbat holati</th>
                  <th className="py-2 text-right font-medium">Amallar</th>
                </tr>
              </thead>
              <tbody>
                {applications.map((app) => {
                  const latest = app.latestInterview;
                  const canCreateNewSession =
                    !latest || latest.status === "CANCELLED" || latest.status === "EXPIRED";
                  const canReissue =
                    latest !== null &&
                    (latest.status === "CREATED" ||
                      latest.status === "INVITED" ||
                      latest.status === "CONSENTED" ||
                      latest.status === "EXPIRED");
                  const canCancel =
                    latest !== null && latest.status !== "CANCELLED" && latest.status !== "COMPLETED";

                  return (
                    <tr key={app.id} className="border-b border-border/60 last:border-b-0">
                      <td className="py-3 pr-4">
                        <div className="font-medium">{app.candidate.fullName}</div>
                        <div className="text-xs text-muted-foreground">{app.candidate.email}</div>
                      </td>
                      <td className="py-3 pr-4">
                        {latest ? (
                          <span className="inline-flex items-center rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium">
                            {INTERVIEW_STATUS_LABELS[latest.status] ?? latest.status} (v{latest.scorecardVersion})
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Suhbat yaratilmagan</span>
                        )}
                      </td>
                      <td className="py-3 text-right">
                        {canScheduleInterviews ? (
                          <div className="flex flex-wrap justify-end gap-2">
                            {canCreateNewSession ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={!readyToSchedule || pendingActionId !== null}
                                onClick={() => onScheduleInterview(app.id)}
                              >
                                Suhbat yaratish
                              </Button>
                            ) : null}
                            {latest && !canCreateNewSession && canReissue ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={pendingActionId !== null}
                                onClick={() => onReissueInvite(latest.id)}
                              >
                                Yangi havola
                              </Button>
                            ) : null}
                            {latest && canCancel ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={pendingActionId !== null}
                                onClick={() => onCancelInterview(latest.id)}
                              >
                                Bekor qilish
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : null}
    </Card>
  );
}
