import { createHash } from "node:crypto";
import { HttpException, HttpStatus, Inject, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { REDIS } from "../redis/redis.module.js";

/** The Redis commands the limiter uses (lets tests pass an in-memory fake). */
export interface RateLimitStore {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  del(...keys: string[]): Promise<number>;
}

export interface RateLimitRule {
  /** Logical bucket, e.g. "login:email". */
  name: string;
  /** Identifier inside the bucket (email, IP). Hashed, so Redis never stores personal data. */
  subject: string;
  limit: number;
  windowSeconds: number;
}

/** Fixed-window counters in Redis. Fails closed: if Redis is unavailable, the request is refused (503). */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);

  constructor(@Inject(REDIS) private readonly store: RateLimitStore) {}

  static key(rule: Pick<RateLimitRule, "name" | "subject">): string {
    const digest = createHash("sha256").update(rule.subject).digest("hex").slice(0, 32);
    return `rl:${rule.name}:${digest}`;
  }

  /** Counts one attempt for every rule; throws 429 if any rule is over its limit. */
  async consume(rules: RateLimitRule[]): Promise<void> {
    let retryAfter = 0;
    try {
      for (const rule of rules) {
        const key = RateLimiter.key(rule);
        const count = await this.store.incr(key);
        if (count === 1) {
          await this.store.expire(key, rule.windowSeconds);
        }
        if (count > rule.limit) {
          retryAfter = Math.max(retryAfter, await this.store.ttl(key), 1);
        }
      }
    } catch (error) {
      this.logger.warn(`Rate limiter unavailable: ${error instanceof Error ? error.name : "unknown"}`);
      throw new ServiceUnavailableException("Service temporarily unavailable");
    }
    if (retryAfter > 0) {
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: "Too many attempts, try again later", retryAfterSeconds: retryAfter },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async reset(rules: Pick<RateLimitRule, "name" | "subject">[]): Promise<void> {
    await this.store.del(...rules.map((rule) => RateLimiter.key(rule))).catch(() => 0);
  }
}
