import type { INestApplication } from "@nestjs/common";
import type { ApiEnv } from "@hrlodex/contracts";

interface ExpressLike {
  disable(setting: string): unknown;
}

/** HTTP settings shared by main.ts and the integration tests, so tests run the real configuration. */
export function configureApp(app: INestApplication, env: ApiEnv): void {
  (app.getHttpAdapter().getInstance() as ExpressLike).disable("x-powered-by");
  app.setGlobalPrefix("api/v1");
  app.enableCors({
    // Only the two first-party frontends. Cookies are sent cross-origin only to these.
    origin: [env.HR_WEB_ORIGIN, env.CANDIDATE_WEB_ORIGIN],
    credentials: true,
  });
  app.enableShutdownHooks();
}
