import type { CandidateInterviewView, SubmitCandidateConsentsRequest } from "@hrlodex/contracts";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

export type CandidateApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; message: string };

interface ErrorBody {
  retryAfterSeconds?: unknown;
}

function mapCandidateError(status: number, body: unknown, context: "claim" | "session" | "consent"): string {
  const parsed = (typeof body === "object" && body !== null ? body : {}) as ErrorBody;
  if (status === 0) {
    return "Serverga ulanib bo'lmadi. Internet aloqasini tekshiring.";
  }
  if (status === 400 && context === "claim") {
    return "Suhbat havolasi yaroqsiz, allaqachon ishlatilgan yoki muddati tugagan.";
  }
  if (status === 400) {
    return "Iltimos, barcha majburiy rozilik bandlarini belgilang.";
  }
  if (status === 401) {
    return "Suhbat sessiyasi topilmadi yoki muddati tugagan. Taklif havolasini xatdan qayta oching.";
  }
  if (status === 403) {
    return "Suhbatni boshlashdan oldin ovoz yozish va AI tahlili bo'yicha rozilik berish shart.";
  }
  if (status === 409) {
    return context === "consent"
      ? "Ushbu suhbat muddati tugagan yoki joriy holatda o'zgartirib bo'lmaydi."
      : "Suhbat holati o'zgargan. Sahifani yangilang.";
  }
  if (status === 429) {
    const minutes =
      typeof parsed.retryAfterSeconds === "number" ? Math.max(1, Math.ceil(parsed.retryAfterSeconds / 60)) : null;
    return minutes
      ? `Juda ko'p urinish. ${minutes} daqiqadan keyin qayta urinib ko'ring.`
      : "Juda ko'p urinish. Keyinroq qayta urinib ko'ring.";
  }
  return "Kutilmagan xato yuz berdi. Keyinroq qayta urinib ko'ring.";
}

async function requestCandidateApi<T>(
  path: string,
  options: { method?: string; body?: unknown; context?: "claim" | "session" | "consent" } = {},
): Promise<CandidateApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? "GET",
      credentials: "include",
      headers: options.body === undefined ? undefined : { "content-type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 0, message: mapCandidateError(0, null, options.context ?? "session") };
  }

  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }

  if (response.ok) {
    return { ok: true, status: response.status, data: parsed as T };
  }
  return {
    ok: false,
    status: response.status,
    message: mapCandidateError(response.status, parsed, options.context ?? "session"),
  };
}

/**
 * Deduplicates concurrent identical token claims within one page load so React StrictMode
 * double-invocations in development never consume the one-time token twice.
 */
const inFlightClaims = new Map<string, Promise<CandidateApiResult<CandidateInterviewView>>>();

export function claimCandidateInterview(token: string): Promise<CandidateApiResult<CandidateInterviewView>> {
  const existing = inFlightClaims.get(token);
  if (existing) {
    return existing;
  }
  const promise = requestCandidateApi<CandidateInterviewView>("/candidate/interviews/claim", {
    method: "POST",
    body: { token },
    context: "claim",
  }).finally(() => {
    inFlightClaims.delete(token);
  });
  inFlightClaims.set(token, promise);
  return promise;
}

export function fetchCurrentCandidateInterview(): Promise<CandidateApiResult<CandidateInterviewView>> {
  return requestCandidateApi<CandidateInterviewView>("/candidate/interviews/current", {
    context: "session",
  });
}

export function submitCandidateInterviewConsents(
  body: SubmitCandidateConsentsRequest,
): Promise<CandidateApiResult<CandidateInterviewView>> {
  return requestCandidateApi<CandidateInterviewView>("/candidate/interviews/current/consents", {
    method: "POST",
    body,
    context: "consent",
  });
}

export function withdrawCandidateInterviewConsents(): Promise<CandidateApiResult<undefined>> {
  return requestCandidateApi<undefined>("/candidate/interviews/current/consents/withdraw", {
    method: "POST",
    context: "consent",
  });
}

export function startCandidateInterview(): Promise<CandidateApiResult<CandidateInterviewView>> {
  return requestCandidateApi<CandidateInterviewView>("/candidate/interviews/current/start", {
    method: "POST",
    context: "consent",
  });
}
