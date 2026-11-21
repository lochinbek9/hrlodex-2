import { describe, expect, it } from "vitest";
import type { HttpRequest } from "../common/http.js";
import { HR_SESSION_COOKIE, clearSessionCookie, generateSessionToken, hashSessionToken, readCookie, sessionCookie } from "./session-token.js";

function request(cookie?: string): HttpRequest {
  return { method: "GET", headers: cookie === undefined ? {} : { cookie } };
}

describe("session tokens", () => {
  it("generates 256-bit url-safe tokens that differ every time", () => {
    const a = generateSessionToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateSessionToken()).not.toBe(a);
  });

  it("stores only a SHA-256 hex digest", () => {
    const token = generateSessionToken();
    const digest = hashSessionToken(token);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).not.toContain(token);
  });

  it("reads the session cookie among others and rejects malformed values", () => {
    const token = generateSessionToken();
    expect(readCookie(request(`a=1; ${HR_SESSION_COOKIE}=${token}; b=2`), HR_SESSION_COOKIE)).toBe(token);
    expect(readCookie(request(`${HR_SESSION_COOKIE}=bad value;`), HR_SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(request(`${HR_SESSION_COOKIE}=' OR 1=1 --`), HR_SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(request(), HR_SESSION_COOKIE)).toBeUndefined();
  });

  it("sets HttpOnly, SameSite=Lax and Secure only when asked", () => {
    const dev = sessionCookie("t".repeat(43), false);
    expect(dev).toContain("HttpOnly");
    expect(dev).toContain("SameSite=Lax");
    expect(dev).not.toContain("Secure");
    expect(sessionCookie("t".repeat(43), true)).toContain("Secure");
    expect(clearSessionCookie(false)).toContain("Max-Age=0");
  });
});
