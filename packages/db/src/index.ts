import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export * from "./generated/prisma/client.js";
export * from "./tenant.js";

/**
 * Creates a Prisma client for the runtime app role (DATABASE_URL).
 * Tenant tables are readable only through `withTenantContext` (RLS); global tables
 * (users, candidate_accounts, sessions, organizations) are not row-protected, so code
 * touching them must filter by the authenticated identity itself.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}
