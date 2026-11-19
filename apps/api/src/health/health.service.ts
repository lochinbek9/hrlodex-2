import { Inject, Injectable, Logger } from "@nestjs/common";
import { aggregateHealth, type DependencyStatus, type HealthResponse } from "@hrlodex/contracts";
import type { PrismaClient } from "@hrlodex/db";
import type { Redis } from "ioredis";
import { PRISMA } from "../database/database.module.js";
import { REDIS } from "../redis/redis.module.js";

/** Minimal interfaces so the service can be unit-tested without real connections. */
export interface DatabasePinger {
  $queryRaw: PrismaClient["$queryRaw"];
}
export interface RedisPinger {
  status: Redis["status"];
  connect: Redis["connect"];
  ping: Redis["ping"];
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    @Inject(PRISMA) private readonly db: DatabasePinger,
    @Inject(REDIS) private readonly redis: RedisPinger,
  ) {}

  async check(): Promise<HealthResponse> {
    const [database, redis] = await Promise.all([this.checkDatabase(), this.checkRedis()]);
    return aggregateHealth("api", { database, redis });
  }

  private async checkDatabase(): Promise<DependencyStatus> {
    try {
      // Infrastructure check only; allowed raw SQL per plan 3.5 (no tenant data touched).
      await this.db.$queryRaw`SELECT 1`;
      return "up";
    } catch (error) {
      this.logger.warn(`Database check failed: ${error instanceof Error ? error.name : "unknown"}`);
      return "down";
    }
  }

  private async checkRedis(): Promise<DependencyStatus> {
    try {
      if (this.redis.status === "wait" || this.redis.status === "end") {
        await this.redis.connect();
      }
      return (await this.redis.ping()) === "PONG" ? "up" : "down";
    } catch (error) {
      this.logger.warn(`Redis check failed: ${error instanceof Error ? error.name : "unknown"}`);
      return "down";
    }
  }
}
