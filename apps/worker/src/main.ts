import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { parseEnv, workerEnvSchema } from "@hrlodex/contracts";
import { WorkerModule } from "./worker.module.js";

async function bootstrap(): Promise<void> {
  const env = parseEnv(workerEnvSchema, process.env);

  // No HTTP server: the worker only consumes BullMQ queues.
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(env));
  app.enableShutdownHooks();
  new Logger("Bootstrap").log(`Worker started (${env.NODE_ENV})`);
}

bootstrap().catch((error: unknown) => {
  console.error("Worker failed to start:", error instanceof Error ? error.message : error);
  process.exit(1);
});
