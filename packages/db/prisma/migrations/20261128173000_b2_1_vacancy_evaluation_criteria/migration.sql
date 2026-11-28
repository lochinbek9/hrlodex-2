-- b2_1_vacancy_evaluation_criteria: scorecard description + composite tenant FK linking
-- scorecard_criteria to job_requirements (B2.1).
-- Runs as hrlodex_migrator inside one explicit transaction so any error rolls everything back.
BEGIN;

-- 0. Temporarily lift FORCE ROW LEVEL SECURITY inside this ACCESS EXCLUSIVE transaction so
-- PostgreSQL validates the new composite foreign key across all rows, then restore FORCE below.
ALTER TABLE "scorecards" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "scorecard_criteria" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "job_requirements" NO FORCE ROW LEVEL SECURITY;

-- 1. Schema extensions for B2.1 evaluation criteria.
ALTER TABLE "scorecards" ADD COLUMN "description" TEXT;
ALTER TABLE "scorecard_criteria" ADD COLUMN "job_requirement_id" UUID;

CREATE INDEX "scorecards_organization_id_job_id_idx" ON "scorecards"("organization_id", "job_id");
CREATE INDEX "scorecard_criteria_organization_id_scorecard_id_idx" ON "scorecard_criteria"("organization_id", "scorecard_id");

-- 2. Composite tenant foreign key so a scorecard criterion can never point at another organization's requirement.
ALTER TABLE "scorecard_criteria" ADD CONSTRAINT "scorecard_criteria_job_requirement_id_organization_id_fkey"
  FOREIGN KEY ("job_requirement_id", "organization_id") REFERENCES "job_requirements"("id", "organization_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. Restore FORCE ROW LEVEL SECURITY and refuse to commit unless every tenant table still has ENABLE + FORCE.
ALTER TABLE "scorecards" FORCE ROW LEVEL SECURITY;
ALTER TABLE "scorecard_criteria" FORCE ROW LEVEL SECURITY;
ALTER TABLE "job_requirements" FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(relname, ', ') INTO missing
  FROM pg_class
  WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
    AND relname NOT IN ('users', 'candidate_accounts', 'sessions', 'organizations', '_prisma_migrations')
    AND NOT (relrowsecurity AND relforcerowsecurity);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'b2_1_vacancy_evaluation_criteria: RLS/FORCE missing on %', missing;
  END IF;
END $$;

COMMIT;
