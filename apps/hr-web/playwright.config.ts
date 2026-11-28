import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * E2E tests for the HR Workspace. Always run against a DISPOSABLE PostgreSQL and Redis:
 *   TEST_DATABASE_URL=postgresql://hrlodex_app:...@127.0.0.1:5432/hrlodex \
 *   TEST_REDIS_URL=redis://127.0.0.1:6379/1 \
 *   pnpm --filter @hrlodex/hr-web test:e2e
 *
 * When TEST_DATABASE_URL / E2E_DATABASE_URL and TEST_REDIS_URL / E2E_REDIS_URL are provided
 * (unless E2E_EXTERNAL_SERVERS=1), Playwright starts dedicated API (:4100) and hr-web (:3101)
 * processes automatically and tears them down after the suite finishes.
 * Tests register synthetic users (@example.test); never point them at real data.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3101";
const candidateBaseURL = process.env.E2E_CANDIDATE_BASE_URL ?? "http://localhost:3102";
const apiURL = process.env.E2E_API_URL ?? "http://localhost:4100/api/v1";
const apiPort = new URL(apiURL).port || "4100";
const webPort = new URL(baseURL).port || "3101";
const candidateWebPort = new URL(candidateBaseURL).port || "3102";

const databaseUrl = process.env.E2E_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const redisUrl = process.env.E2E_REDIS_URL ?? process.env.TEST_REDIS_URL;
const manageServers = Boolean(databaseUrl && redisUrl) && process.env.E2E_EXTERNAL_SERVERS !== "1";

const apiEntry = resolve(import.meta.dirname, "../api/dist/main.js");
const candidateWebDir = resolve(import.meta.dirname, "../candidate-web");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: manageServers
    ? [
        {
          command: `node "${apiEntry}"`,
          url: `${apiURL}/health`,
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            NODE_ENV: "test",
            API_PORT: apiPort,
            DATABASE_URL: databaseUrl!,
            REDIS_URL: redisUrl!,
            HR_WEB_ORIGIN: new URL(baseURL).origin,
            CANDIDATE_WEB_ORIGIN: new URL(candidateBaseURL).origin,
          },
        },
        {
          command: `./node_modules/.bin/next build && ./node_modules/.bin/next start --port ${webPort}`,
          cwd: import.meta.dirname,
          url: `${baseURL}/login`,
          reuseExistingServer: false,
          timeout: 120_000,
          env: {
            ...process.env,
            NODE_ENV: "production",
            NEXT_TELEMETRY_DISABLED: "1",
            NEXT_PUBLIC_API_URL: apiURL,
            API_INTERNAL_URL: apiURL,
          },
        },
        {
          command: `./node_modules/.bin/next build && ./node_modules/.bin/next start --port ${candidateWebPort}`,
          cwd: candidateWebDir,
          url: candidateBaseURL,
          reuseExistingServer: false,
          timeout: 120_000,
          env: {
            ...process.env,
            NODE_ENV: "production",
            NEXT_TELEMETRY_DISABLED: "1",
            NEXT_PUBLIC_API_URL: apiURL,
            API_INTERNAL_URL: apiURL,
          },
        },
      ]
    : undefined,
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
