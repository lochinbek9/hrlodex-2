import { createHash, randomBytes } from "node:crypto";
import { headerValue, type HttpRequest } from "../common/http.js";

export const HR_SESSION_COOKIE = "hrlodex_hr_session";
/** Absolute session lifetime. A new login always issues a new token (no session fixation). */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

/** 256-bit random token. Only its SHA-256 is stored; the raw value lives only in the httpOnly cookie. */
export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function readCookie(request: HttpRequest, name: string): string | undefined {
  const header = headerValue(request, "cookie");
  if (!header) {
    return undefined;
  }
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) {
      continue;
    }
    if (part.slice(0, separator).trim() === name) {
      const value = part.slice(separator + 1).trim();
      // Tokens are base64url; anything else is not ours.
      return /^[A-Za-z0-9_-]{20,100}$/.test(value) ? value : undefined;
    }
  }
  return undefined;
}

export function sessionCookie(token: string, secure: boolean): string {
  const attributes = [
    `${HR_SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (secure) {
    attributes.push("Secure");
  }
  return attributes.join("; ");
}

export function clearSessionCookie(secure: boolean): string {
  return `${HR_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}
