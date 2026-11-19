import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export * from "./generated/prisma/client.js";

/**
 * Creates a Prisma client for the runtime app role (DATABASE_URL).
 * Tenant context (`app.org_id`, `app.candidate_account_id`) is set per transaction in B1;
 * do not add queries that bypass that wrapper.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}
