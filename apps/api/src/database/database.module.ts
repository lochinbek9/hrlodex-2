import { Global, Inject, Module, type OnModuleDestroy } from "@nestjs/common";
import { createPrismaClient, type PrismaClient } from "@hrlodex/db";
import type { ApiEnv } from "@hrlodex/contracts";
import { API_ENV } from "../config/env.js";

export const PRISMA = Symbol("PRISMA");

/**
 * Provides the Prisma client for the runtime app role.
 * B1 adds a tenant-scoped transaction wrapper; feature modules must use that wrapper,
 * not this client directly.
 */
@Global()
@Module({
  providers: [
    {
      provide: PRISMA,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): PrismaClient => createPrismaClient(env.DATABASE_URL),
    },
  ],
  exports: [PRISMA],
})
export class DatabaseModule implements OnModuleDestroy {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async onModuleDestroy(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
