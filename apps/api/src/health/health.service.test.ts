import { describe, expect, it } from "vitest";
import { HealthService, type DatabasePinger, type RedisPinger } from "./health.service.js";

function fakeDb(ok: boolean): DatabasePinger {
  return {
    $queryRaw: (async () => {
      if (!ok) throw new Error("connection refused");
      return [{ "?column?": 1 }];
    }) as unknown as DatabasePinger["$queryRaw"],
  };
}

function fakeRedis(ok: boolean): RedisPinger {
  return {
    status: "ready",
    connect: (async () => undefined) as unknown as RedisPinger["connect"],
    ping: (async () => {
      if (!ok) throw new Error("ECONNREFUSED");
      return "PONG";
    }) as unknown as RedisPinger["ping"],
  };
}

describe("HealthService", () => {
  it("reports ok when database and redis are up", async () => {
    const result = await new HealthService(fakeDb(true), fakeRedis(true)).check();
    expect(result.status).toBe("ok");
    expect(result.checks).toEqual({ database: "up", redis: "up" });
  });

  it("reports degraded and which dependency is down", async () => {
    const result = await new HealthService(fakeDb(false), fakeRedis(true)).check();
    expect(result.status).toBe("degraded");
    expect(result.checks.database).toBe("down");
    expect(result.checks.redis).toBe("up");
  });
});
