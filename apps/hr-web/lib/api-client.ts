/**
 * Browser-side API client. The session lives in an HttpOnly cookie set by the API, so this code
 * never sees or stores a token; it only sends requests with `credentials: "include"`.
 */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

export type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: ApiError };

export interface ApiError {
  /** Message for the user, in Uzbek. */
  message: string;
  /** Field-level messages from validation errors, keyed by field name. */
  fields: Record<string, string>;
}

export type ApiContext =
  | "login"
  | "register"
  | "invite"
  | "member-manage"
  | "invite-create"
  | "invite-revoke"
  | "vacancy-manage"
  | "scorecard-manage"
  | "questions-manage"
  | "interview-manage"
  | "default";

interface ErrorBody {
  message?: unknown;
  issues?: { path?: unknown; message?: unknown }[];
  retryAfterSeconds?: unknown;
}

const FIELD_MESSAGES: Record<string, string> = {
  email: "Email manzil noto'g'ri.",
  password: "Parol kamida 10 ta belgidan iborat bo'lishi kerak.",
  fullName: "Ismingizni kiriting.",
  organizationName: "Tashkilot nomini kiriting.",
  title: "Lavozim nomini to'g'ri kiriting (kamida 2 ta belgi).",
  description: "Vakansiya tavsifini kiriting.",
  requirements: "Vakansiya talablari noto'g'ri kiritilgan.",
  name: "Mezonlar to'plami nomini to'g'ri kiriting.",
  criteria: "Kamida bitta to'g'ri baholash mezoni kiriting.",
  questions: "Intervyu savollarini tekshiring.",
  phone: "Telefon raqami noto'g'ri.",
};

/** Maps an API error response to a user-facing message. Never echoes server internals. */
export function describeApiError(status: number, body: unknown, context: ApiContext = "default"): ApiError {
  const parsed = (typeof body === "object" && body !== null ? body : {}) as ErrorBody;
  const fields: Record<string, string> = {};
  if (status === 400 && Array.isArray(parsed.issues)) {
    for (const issue of parsed.issues) {
      const field = typeof issue.path === "string" ? issue.path : "";
      if (field && !fields[field]) {
        fields[field] = FIELD_MESSAGES[field] ?? "Qiymat noto'g'ri.";
      }
    }
  }
  if (status === 0) return { message: "Serverga ulanib bo'lmadi. Internet yoki API holatini tekshiring.", fields };
  if (status === 400) {
    if (context === "invite" && Object.keys(fields).length === 0) {
      return { message: "Taklif yaroqsiz yoki muddati o'tgan. Taklif yuborgan odamdan yangi havola so'rang.", fields };
    }
    return { message: "Ma'lumotlarni tekshiring.", fields };
  }
  if (status === 401) {
    if (context === "invite") return { message: "Bu email bilan akkaunt bor. Avval tizimga kiring.", fields };
    return { message: context === "login" ? "Email yoki parol noto'g'ri." : "Tizimga qayta kiring.", fields };
  }
  if (status === 403) {
    if (context === "invite") return { message: "Bu taklif boshqa email uchun yuborilgan.", fields };
    if (context === "member-manage") return { message: "Bu a'zoni boshqarish yoki ushbu rolni berish uchun ruxsat yo'q.", fields };
    if (context === "invite-create") return { message: "Ushbu rol bilan taklif yuborish uchun ruxsat yo'q.", fields };
    if (context === "invite-revoke") return { message: "Ushbu taklifni bekor qilish uchun ruxsat yo'q.", fields };
    if (context === "vacancy-manage" || context === "scorecard-manage" || context === "questions-manage") {
      return { message: "Vakansiya, mezonlar yoki savollarni boshqarish uchun ruxsat yo'q.", fields };
    }
    if (context === "interview-manage") {
      return { message: "Nomzodlar va suhbatlarni boshqarish uchun ruxsat yo'q.", fields };
    }
    return { message: "Bu amal uchun ruxsat yo'q.", fields };
  }
  if (status === 404) {
    if (context === "member-manage") return { message: "A'zo topilmadi yoki allaqachon o'chirilgan.", fields };
    if (context === "invite-revoke") return { message: "Taklif topilmadi.", fields };
    if (context === "vacancy-manage" || context === "scorecard-manage" || context === "questions-manage") {
      return { message: "Vakansiya topilmadi.", fields };
    }
    if (context === "interview-manage") {
      return { message: "Ariza yoki suhbat topilmadi.", fields };
    }
    return { message: "Topilmadi.", fields };
  }
  if (status === 409) {
    if (context === "invite") return { message: "Siz allaqachon a'zosiz yoki bu email bilan akkaunt yaratilgan. Kiring va qayta urinib ko'ring.", fields };
    if (context === "register") return { message: "Bu email bilan akkaunt allaqachon mavjud.", fields };
    if (context === "member-manage") return { message: "Tashkilotda kamida bitta egasi (OWNER) qolishi shart.", fields };
    if (context === "invite-create") {
      if (typeof parsed.message === "string" && parsed.message.toLowerCase().includes("already a member")) {
        return { message: "Bu email egasi allaqachon tashkilot a'zosi.", fields };
      }
      if (typeof parsed.message === "string" && parsed.message.toLowerCase().includes("pending invitation")) {
        return { message: "Bu email uchun faol taklif allaqachon mavjud.", fields };
      }
      return { message: "Bu email allaqachon a'zo yoki faol taklifga ega.", fields };
    }
    if (context === "invite-revoke") {
      return { message: "Taklif allaqachon qabul qilingan, bekor qilingan yoki muddati tugagan.", fields };
    }
    if (context === "questions-manage") {
      return { message: "Intervyu savollarini saqlashdan oldin baholash mezonlarini yarating.", fields };
    }
    if (context === "interview-manage") {
      const lower = typeof parsed.message === "string" ? parsed.message.toLowerCase() : "";
      if (lower.includes("already has an application")) {
        return { message: "Ushbu nomzod bu vakansiyaga allaqachon qo'shilgan.", fields };
      }
      if (lower.includes("published")) {
        return { message: "Suhbat yaratish uchun vakansiya 'E'lon qilingan' holatda bo'lishi kerak.", fields };
      }
      if (lower.includes("criterion") || lower.includes("question")) {
        return { message: "Suhbat yaratishdan oldin kamida bitta mezon va bitta savol saqlang.", fields };
      }
      if (lower.includes("active interview")) {
        return { message: "Ushbu nomzod uchun faol suhbat allaqachon mavjud.", fields };
      }
      return { message: "Joriy holatda bu amalni bajarib bo'lmaydi.", fields };
    }
    return { message: "Ziddiyat: bu yozuv allaqachon mavjud.", fields };
  }
  if (status === 429) {
    const minutes = typeof parsed.retryAfterSeconds === "number" ? Math.max(1, Math.ceil(parsed.retryAfterSeconds / 60)) : null;
    return {
      message: minutes ? `Juda ko'p urinish. ${minutes} daqiqadan keyin qayta urinib ko'ring.` : "Juda ko'p urinish. Keyinroq qayta urinib ko'ring.",
      fields,
    };
  }
  return { message: "Kutilmagan xato. Keyinroq qayta urinib ko'ring.", fields };
}

export async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown; context?: ApiContext; signal?: AbortSignal } = {},
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? "GET",
      credentials: "include",
      headers: options.body === undefined ? undefined : { "content-type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
      signal: options.signal,
    });
  } catch {
    return { ok: false, status: 0, error: describeApiError(0, null, options.context) };
  }
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (response.ok) {
    return { ok: true, status: response.status, data: body as T };
  }
  return { ok: false, status: response.status, error: describeApiError(response.status, body, options.context) };
}
