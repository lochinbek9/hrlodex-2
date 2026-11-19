import { Global, Inject, Logger, Module, type OnModuleDestroy } from "@nestjs/common";
import { Redis } from "ioredis";
import { createOnceReporter, type ApiEnv } from "@hrlodex/contracts";
import { API_ENV } from "../config/env.js";

export const REDIS = Symbol("REDIS");

function createRedis(env: ApiEnv): Redis {
  const logger = new Logger("Redis");
  const redis = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
  });
  // Without an error listener ioredis prints every reconnect failure as "Unhandled error event".
  const reporter = createOnceReporter((message) => logger.warn(`Connection error: ${message}`));
  redis.on("error", reporter.error);
  redis.on("ready", () => {
    reporter.reset();
    logger.log("Connected");
  });
  return redis;
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [API_ENV],
      useFactory: createRedis,
    },
  ],
  exports: [REDIS],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onModuleDestroy(): Promise<void> {
    this.redis.disconnect();
  }
}
