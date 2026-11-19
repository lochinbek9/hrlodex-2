import { describe, expect, it } from "vitest";
import { apiEnvSchema, parseEnv } from "./env.js";
import { aggregateHealth } from "./health.js";

const validApiEnv = {
  DATABASE_URL: "postgresql://hrlodex_app:pw@localhost:5432/hrlodex",
  REDIS_URL: "redis://localhost:6379",
  HR_WEB_ORIGIN: "http://localhost:3001",
  CANDIDATE_WEB_ORIGIN: "http://localhost:3002",
};

describe("parseEnv", () => {
  it("applies defaults for a valid environment", () => {
    const env = parseEnv(apiEnvSchema, validApiEnv);
    expect(env.API_PORT).toBe(4000);
    expect(env.NODE_ENV).toBe("development");
  });

  it("lists every invalid variable without leaking values", () => {
    const secret = "mysql://user:super-secret@host/db";
    expect(() => parseEnv(apiEnvSchema, { ...validApiEnv, DATABASE_URL: secret, REDIS_URL: undefined })).toThrowError(
      /DATABASE_URL.*REDIS_URL|REDIS_URL.*DATABASE_URL/,
    );
    try {
      parseEnv(apiEnvSchema, { ...validApiEnv, DATABASE_URL: secret });
    } catch (error) {
      expect(String(error)).not.toContain("super-secret");
    }
  });
});

describe("aggregateHealth", () => {
  const now = new Date("2026-01-01T00:00:00.000Z");

  it("is ok only when every dependency is up", () => {
    expect(aggregateHealth("api", { database: "up", redis: "up" }, now).status).toBe("ok");
    expect(aggregateHealth("api", { database: "up", redis: "down" }, now).status).toBe("degraded");
  });
});
