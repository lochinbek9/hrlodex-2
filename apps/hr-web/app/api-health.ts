import { healthResponseSchema, type HealthResponse } from "@hrlodex/contracts";

const API_URL = process.env.API_INTERNAL_URL ?? "http://localhost:4000/api/v1";

/** Server-side only. Returns null when the API is unreachable or answers with an unexpected shape. */
export async function fetchApiHealth(): Promise<HealthResponse | null> {
  try {
    const res = await fetch(`${API_URL}/health`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    const parsed = healthResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
