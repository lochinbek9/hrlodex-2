"use client";

import type { CandidateInterviewView } from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  claimCandidateInterview,
  fetchCurrentCandidateInterview,
  startCandidateInterview,
  submitCandidateInterviewConsents,
  withdrawCandidateInterviewConsents,
} from "../../lib/candidate-api";
import { takeCandidateInviteTokenFromWindow } from "../../lib/invite-token";

type PortalState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "withdrawn" }
  | { kind: "ready"; view: CandidateInterviewView };

export function InterviewPortal() {
  const initialTokenHandledRef = useRef(false);
  const [state, setState] = useState<PortalState>({ kind: "loading" });

  const [recordingChecked, setRecordingChecked] = useState(false);
  const [aiChecked, setAiChecked] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (initialTokenHandledRef.current) {
      return;
    }
    initialTokenHandledRef.current = true;

    const { hadFragment, token } = takeCandidateInviteTokenFromWindow();
    if (hadFragment && !token) {
      setState({
        kind: "error",
        message: "Suhbat havolasi to'liq emas yoki noto'g'ri. Havolani asl xabardan qayta oching.",
      });
      return;
    }

    const request = token ? claimCandidateInterview(token) : fetchCurrentCandidateInterview();
    void request.then((result) => {
      if (result.ok) {
        setState({ kind: "ready", view: result.data });
      } else {
        setState({ kind: "error", message: result.message });
      }
    });
  }, []);

  async function handleConsentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionPending) {
      return;
    }
    if (!recordingChecked || !aiChecked) {
      setActionError("Davom etish uchun ovoz yozish va AI tahlili bo'yicha ikkala rozilik bandini ham belgilang.");
      return;
    }

    setActionPending(true);
    setActionError(null);
    const result = await submitCandidateInterviewConsents({
      recordingConsent: true,
      aiProcessingConsent: true,
      locale: "uz-Latn",
    });
    setActionPending(false);

    if (!result.ok) {
      setActionError(result.message);
      return;
    }
    setState({ kind: "ready", view: result.data });
  }

  async function handleStartInterview() {
    if (actionPending) {
      return;
    }
    setActionPending(true);
    setActionError(null);
    const result = await startCandidateInterview();
    setActionPending(false);

    if (!result.ok) {
      setActionError(result.message);
      return;
    }
    setState({ kind: "ready", view: result.data });
  }

  async function handleWithdrawConsent() {
    if (actionPending) {
      return;
    }
    setActionPending(true);
    setActionError(null);
    const result = await withdrawCandidateInterviewConsents();
    setActionPending(false);

    if (!result.ok) {
      setActionError(result.message);
      return;
    }
    setState({ kind: "withdrawn" });
  }

  if (state.kind === "loading") {
    return (
      <Card>
        <p className="text-sm text-muted-foreground">Suhbat ma&apos;lumotlari tekshirilmoqda...</p>
      </Card>
    );
  }

  if (state.kind === "withdrawn") {
    return (
      <Card>
        <CardTitle>Rozilik qaytarib olindi</CardTitle>
        <CardDescription>
          Sizning roziligingiz bekor qilindi va ushbu onlayn suhbat sessiyasi yopildi.
        </CardDescription>
      </Card>
    );
  }

  if (state.kind === "error") {
    return (
      <Card>
        <CardTitle>Suhbatga kirib bo&apos;lmadi</CardTitle>
        <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.message}
        </p>
      </Card>
    );
  }

  const { view } = state;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardTitle>{view.jobTitle}</CardTitle>
        <CardDescription>
          {view.organizationName} &middot; Jami savollar: {view.questionCount} ta
        </CardDescription>
        {view.expiresAt ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Amal qilish muddati: {new Date(view.expiresAt).toISOString().slice(0, 10)}
          </p>
        ) : null}
      </Card>

      {view.status === "CANCELLED" ? (
        <Card>
          <CardTitle>Suhbat bekor qilingan</CardTitle>
          <CardDescription>Ushbu suhbat sessiyasi yakunlangan yoki bekor qilingan.</CardDescription>
        </Card>
      ) : null}

      {view.status === "EXPIRED" ? (
        <Card>
          <CardTitle>Suhbat muddati tugagan</CardTitle>
          <CardDescription>Taklif havolasining amal qilish muddati yakunlangan. HR vakili bilan bog&apos;laning.</CardDescription>
        </Card>
      ) : null}

      {view.status === "INVITED" ? (
        <Card>
          <CardTitle>Ma&apos;lumotlarni qayta ishlashga rozilik</CardTitle>
          <CardDescription>
            Onlayn suhbatni boshlashdan oldin quyidagi ikkita alohida shart bilan tanishib chiqing va tasdiqlang.
          </CardDescription>

          <form className="mt-5 flex flex-col gap-4" onSubmit={(e) => void handleConsentSubmit(e)} noValidate>
            <label className="flex items-start gap-3 rounded-md border border-border p-3 text-sm">
              <input
                type="checkbox"
                checked={recordingChecked}
                onChange={(e) => setRecordingChecked(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-border"
              />
              <span>
                <strong>Ovoz yozishga rozilik</strong> ({view.consents.recordingRequiredVersion}): Javoblarim ovozli yozib olinishi va vakansiya bo&apos;yicha ko&apos;rib chiqish uchun 30 kungacha maxfiy saqlanishiga roziman.
              </span>
            </label>

            <label className="flex items-start gap-3 rounded-md border border-border p-3 text-sm">
              <input
                type="checkbox"
                checked={aiChecked}
                onChange={(e) => setAiChecked(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-border"
              />
              <span>
                <strong>AI yordamida matnga o&apos;girish va baholashga rozilik</strong> ({view.consents.aiProcessingRequiredVersion}): Javoblarim avtomatik transkripsiya qilinishi va vakansiya mezonlari asosida tahlil qilinishiga roziman. Yakuniy ishga olish qarorini faqat HR mutaxassisi qabul qiladi.
              </span>
            </label>

            {actionError ? (
              <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {actionError}
              </p>
            ) : null}

            <div>
              <Button type="submit" disabled={actionPending}>
                {actionPending ? "Tasdiqlanmoqda..." : "Rozilik berish va davom etish"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {view.status === "CONSENTED" ? (
        <Card>
          <CardTitle>Rozilik tasdiqlandi</CardTitle>
          <CardDescription>
            Ovoz yozish va AI tahlili uchun roziligingiz qabul qilindi. Tayyor bo&apos;lganingizda suhbatni boshlang.
          </CardDescription>

          {actionError ? (
            <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {actionError}
            </p>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button type="button" disabled={actionPending} onClick={() => void handleStartInterview()}>
              {actionPending ? "Yuklanmoqda..." : "Suhbatni boshlash"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={actionPending}
              onClick={() => void handleWithdrawConsent()}
            >
              Rozilikni qaytarib olish
            </Button>
          </div>
        </Card>
      ) : null}

      {view.status === "IN_PROGRESS" && view.currentQuestion ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>
              Savol {view.currentQuestion.position} / {view.questionCount}
            </CardTitle>
            <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium">
              Vaqt limiti: {view.currentQuestion.maxAnswerSeconds} soniya
            </span>
          </div>

          <p className="mt-4 text-base font-medium">{view.currentQuestion.promptText}</p>
          {view.currentQuestion.guidanceText ? (
            <p className="mt-2 text-sm text-muted-foreground">{view.currentQuestion.guidanceText}</p>
          ) : null}

          {actionError ? (
            <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {actionError}
            </p>
          ) : null}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">
              Ovoz yozish moduli navbatdagi bosqichda (B2.3/B2.6) ulanadi.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={actionPending}
              onClick={() => void handleWithdrawConsent()}
            >
              Rozilikni qaytarib olish
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
