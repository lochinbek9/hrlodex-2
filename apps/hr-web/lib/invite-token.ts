/**
 * Reads the one-time invitation token from the URL fragment and removes it from the address bar
 * right away (history.replaceState), so it does not stay in the URL, the history entry, bookmarks
 * or screenshots. The token is kept only in memory by the caller; it is never written to storage.
 */
export function takeInviteToken(location: Pick<Location, "hash" | "pathname" | "search">, history: Pick<History, "replaceState" | "state">): string | null {
  const params = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : location.hash);
  const token = params.get("token");
  if (location.hash) {
    history.replaceState(history.state, "", `${location.pathname}${location.search}`);
  }
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}
