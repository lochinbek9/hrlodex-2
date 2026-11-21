import { HttpException, ServiceUnavailableException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { RateLimiter, type RateLimitStore } from "./rate-limiter.js";

function memoryStore(): RateLimitStore & { keys: () => string[] } {
  const counts = new Map<string, number>();
  return {
    keys: () => [...counts.keys()],
    incr: async (key) => {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return next;
    },
    expire: async () => 1,
    ttl: async () => 600,
    del: async (...keys) => {
      keys.forEach((key) => counts.delete(key));
      return keys.length;
    },
  };
}

const rule = { name: "login:email", subject: "a@example.test", limit: 2, windowSeconds: 900 };

describe("RateLimiter", () => {
  it("allows up to the limit, then answers 429 with retry-after", async () => {
    const limiter = new RateLimiter(memoryStore());
    await limiter.consume([rule]);
    await limiter.consume([rule]);
    const error = await limiter.consume([rule]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
  });

  it("reset clears the counter", async () => {
    const limiter = new RateLimiter(memoryStore());
    await limiter.consume([rule]);
    await limiter.consume([rule]);
    await limiter.reset([rule]);
    await expect(limiter.consume([rule])).resolves.toBeUndefined();
  });

  it("never stores the raw subject (no personal data in Redis keys)", async () => {
    const store = memoryStore();
    await new RateLimiter(store).consume([rule]);
    expect(store.keys().join()).not.toContain("example.test");
  });

  it("fails closed when Redis is unavailable", async () => {
    const broken: RateLimitStore = { ...memoryStore(), incr: async () => Promise.reject(new Error("ECONNREFUSED")) };
    await expect(new RateLimiter(broken).consume([rule])).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
