import { defineConfig, devices } from "@playwright/test";

/**
 * E2E tests for the HR Workspace. They need a running hr-web and API on a DISPOSABLE stack:
 *   E2E_BASE_URL=http://localhost:3101 pnpm --filter @hrlodex/hr-web test:e2e
 * They register synthetic users (@example.test); never point them at real data.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3101",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
