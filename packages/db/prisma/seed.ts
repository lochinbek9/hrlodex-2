/**
 * Synthetic demo data only. Never put real people's data here.
 * Runs as the migration role (table owner), before RLS policies exist.
 * In B1 this script will set the tenant context for each organization.
 *
 * Run:  pnpm --filter @hrlodex/db seed   (requires migrations to be applied)
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  throw new Error("MIGRATION_DATABASE_URL is not set");
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

const DEFAULT_STAGES = ["Yangi", "Saralash", "Intervyu", "Taklif", "Yakunlangan"];

async function seedOrganization(name: string, ownerEmail: string, ownerName: string, jobTitle: string) {
  const owner = await prisma.user.upsert({
    where: { email: ownerEmail },
    update: {},
    create: { email: ownerEmail, fullName: ownerName },
  });

  const org = await prisma.organization.create({ data: { name } });

  await prisma.membership.create({
    data: { organizationId: org.id, userId: owner.id, role: "OWNER" },
  });

  const job = await prisma.job.create({
    data: {
      organizationId: org.id,
      title: jobTitle,
      description: "Sintetik demo vakansiya.",
      status: "PUBLISHED",
      createdById: owner.id,
    },
  });

  await prisma.jobRequirement.createMany({
    data: [
      { organizationId: org.id, jobId: job.id, text: "TypeScript bo'yicha 2+ yillik tajriba", kind: "MANDATORY", weight: 3, position: 1 },
      { organizationId: org.id, jobId: job.id, text: "PostgreSQL bilan ishlash", kind: "MANDATORY", weight: 2, position: 2 },
      { organizationId: org.id, jobId: job.id, text: "Ingliz tili (B2)", kind: "OPTIONAL", weight: 1, position: 3 },
    ],
  });

  await prisma.pipelineStage.createMany({
    data: DEFAULT_STAGES.map((stageName, index) => ({
      organizationId: org.id,
      jobId: job.id,
      name: stageName,
      position: index + 1,
    })),
  });

  return { org, owner, job };
}

async function main() {
  const existing = await prisma.organization.count();
  if (existing > 0) {
    console.warn(`Seed skipped: ${existing} organization(s) already exist.`);
    return;
  }

  await seedOrganization("Demo Kompaniya A", "owner.a@example.test", "Aziza Demo", "Backend dasturchi");
  await seedOrganization("Demo Kompaniya B", "owner.b@example.test", "Bobur Demo", "Frontend dasturchi");
  console.warn("Seed complete: 2 synthetic organizations.");
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
