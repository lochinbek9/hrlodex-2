/**
 * Extracts and immediately removes `#token=...` from the browser address bar so the raw
 * candidate invitation token is never retained in browser history, web storage, or Referer headers.
 */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function parseCandidateFragmentToken(hash: string): string | null {
  if (!hash || !hash.startsWith("#")) {
    return null;
  }
  const params = new URLSearchParams(hash.slice(1));
  const raw = params.get("token");
  if (!raw || !TOKEN_PATTERN.test(raw)) {
    return null;
  }
  return raw;
}

export function takeCandidateInviteTokenFromWindow(): { hadFragment: boolean; token: string | null } {
  if (typeof window === "undefined") {
    return { hadFragment: false, token: null };
  }
  const rawHash = window.location.hash;
  if (!rawHash) {
    return { hadFragment: false, token: null };
  }
  const token = parseCandidateFragmentToken(rawHash);
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return { hadFragment: true, token };
}
