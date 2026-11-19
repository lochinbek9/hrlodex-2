/**
 * Returns a reporter that forwards the first error of each kind and then stays silent
 * until `reset()` is called (for example when the connection is ready again).
 * Used to keep Redis reconnect loops from flooding the logs.
 */
export function createOnceReporter(report: (message: string) => void): {
  error: (error: unknown) => void;
  reset: () => void;
} {
  let reported = false;
  return {
    error(error: unknown) {
      if (reported) return;
      reported = true;
      const code =
        typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
      const name = error instanceof Error ? error.name : "UnknownError";
      report(`${name}${code ? ` (${code})` : ""}; further errors suppressed until reconnect`);
    },
    reset() {
      reported = false;
    },
  };
}
