import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { apiEnvSchema, parseEnv } from "@hrlodex/contracts";
import { AppModule } from "./app.module.js";
import { configureApp } from "./app.setup.js";

async function bootstrap(): Promise<void> {
  const env = parseEnv(apiEnvSchema, process.env);

  const app = await NestFactory.create(AppModule.forRoot(env), { bufferLogs: false });
  configureApp(app, env);

  await app.listen(env.API_PORT);
  new Logger("Bootstrap").log(`API listening on port ${env.API_PORT} (${env.NODE_ENV})`);
}

bootstrap().catch((error: unknown) => {
  // Never log the environment itself: it contains connection strings.
  console.error("API failed to start:", error instanceof Error ? error.message : error);
  process.exit(1);
});
