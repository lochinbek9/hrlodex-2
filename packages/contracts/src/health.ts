import { z } from "zod";

export const dependencyStatusSchema = z.enum(["up", "down"]);
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.string(),
  checks: z.record(z.string(), dependencyStatusSchema),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/**
 * Combines dependency checks into one health response.
 * The service is "ok" only when every dependency is up.
 */
export function aggregateHealth(
  service: string,
  checks: Record<string, DependencyStatus>,
  now: Date = new Date(),
): HealthResponse {
  const allUp = Object.values(checks).every((s) => s === "up");
  return {
    status: allUp ? "ok" : "degraded",
    service,
    checks,
    timestamp: now.toISOString(),
  };
}
