import { type DynamicModule, Module } from "@nestjs/common";
import type { ApiEnv } from "@hrlodex/contracts";
import { AuditModule } from "./audit/audit.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { API_ENV } from "./config/env.js";
import { DatabaseModule } from "./database/database.module.js";
import { HealthModule } from "./health/health.module.js";
import { InterviewsModule } from "./interviews/interviews.module.js";
import { JobsModule } from "./jobs/jobs.module.js";
import { MembersModule } from "./members/members.module.js";
import { RedisModule } from "./redis/redis.module.js";

@Module({})
export class AppModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      global: true,
      providers: [{ provide: API_ENV, useValue: env }],
      exports: [API_ENV],
      imports: [
        DatabaseModule,
        RedisModule,
        AuditModule,
        HealthModule,
        AuthModule,
        MembersModule,
        JobsModule,
        InterviewsModule,
      ],
    };
  }
}
