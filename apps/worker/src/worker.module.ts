import { BullModule } from "@nestjs/bullmq";
import { type DynamicModule, Logger, Module } from "@nestjs/common";
import { createOnceReporter, type WorkerEnv } from "@hrlodex/contracts";
import { Redis } from "ioredis";
import { SYSTEM_QUEUE } from "./queues.js";
import { SystemProcessor } from "./system/system.processor.js";

function createRedis(url: string): Redis {
  const logger = new Logger("Redis");
  // BullMQ workers require maxRetriesPerRequest: null on the Redis connection.
  const redis = new Redis(url, { maxRetriesPerRequest: null });
  const reporter = createOnceReporter((message) => logger.warn(`Connection error: ${message}`));
  redis.on("error", reporter.error);
  redis.on("ready", () => {
    reporter.reset();
    logger.log("Connected");
  });
  return redis;
}

@Module({})
export class WorkerModule {
  static forRoot(env: WorkerEnv): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        BullModule.forRoot({
          connection: createRedis(env.REDIS_URL),
        }),
        BullModule.registerQueue({ name: SYSTEM_QUEUE }),
      ],
      providers: [SystemProcessor],
    };
  }
}
