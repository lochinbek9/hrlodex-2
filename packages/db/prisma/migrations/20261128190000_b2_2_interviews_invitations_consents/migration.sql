-- b2_2_interviews_invitations_consents: deterministic interview_questions, online interview
-- lifecycle columns, candidate interview_invitations with SELECT-only token RLS, and strict
-- interview-scoped candidate session columns (B2.2).
-- Runs as hrlodex_migrator.

ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'CREATED';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'INVITED';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'CONSENTED';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'IN_PROGRESS';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'SUBMITTED';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'TRANSCRIBING';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'TRANSCRIBED';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'ASSESSING';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'READY_FOR_REVIEW';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'EXPIRED';
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'PROCESSING_FAILED';

BEGIN;

-- 1. Extend global sessions table for single-interview candidate access.
ALTER TABLE "sessions"
  ADD COLUMN "scoped_organization_id" UUID,
  ADD COLUMN "scoped_interview_id" UUID;

CREATE INDEX "sessions_scoped_interview_id_idx" ON "sessions"("scoped_interview_id");

ALTER TABLE "sessions"
  ADD CONSTRAINT "sessions_scoped_organization_id_fkey"
  FOREIGN KEY ("scoped_organization_id") REFERENCES "organizations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "sessions" DROP CONSTRAINT "sessions_owner_check";
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_owner_check" CHECK (
  (
    "audience" = 'HR'
    AND "user_id" IS NOT NULL
    AND "candidate_account_id" IS NULL
    AND "scoped_organization_id" IS NULL
    AND "scoped_interview_id" IS NULL
  )
  OR (
    "audience" = 'CANDIDATE'
    AND "candidate_account_id" IS NOT NULL
    AND "user_id" IS NULL
    AND "active_organization_id" IS NULL
    AND "scoped_organization_id" IS NOT NULL
    AND "scoped_interview_id" IS NOT NULL
  )
);

-- 2. Extend interviews table for online asynchronous lifecycle.
ALTER TABLE "interviews"
  ALTER COLUMN "scheduled_start_at" DROP NOT NULL,
  ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'uz-Latn',
  ADD COLUMN "current_question_position" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "expires_at" TIMESTAMP(3),
  ADD COLUMN "consented_at" TIMESTAMP(3),
  ADD COLUMN "started_at" TIMESTAMP(3),
  ADD COLUMN "submitted_at" TIMESTAMP(3),
  ADD COLUMN "completed_at" TIMESTAMP(3),
  ADD COLUMN "cancelled_at" TIMESTAMP(3);

-- 3. Create interview_questions table with composite tenant FKs.
CREATE TABLE "interview_questions" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "scorecard_id" UUID NOT NULL,
  "criterion_id" UUID,
  "prompt_text" TEXT NOT NULL,
  "guidance_text" TEXT,
  "max_answer_seconds" INTEGER NOT NULL DEFAULT 120,
  "position" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "interview_questions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "interview_questions_id_organization_id_key" ON "interview_questions"("id", "organization_id");
CREATE UNIQUE INDEX "interview_questions_scorecard_id_position_key" ON "interview_questions"("scorecard_id", "position");
CREATE INDEX "interview_questions_organization_id_scorecard_id_idx" ON "interview_questions"("organization_id", "scorecard_id");

ALTER TABLE "interview_questions"
  ADD CONSTRAINT "interview_questions_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "interview_questions"
  ADD CONSTRAINT "interview_questions_scorecard_id_organization_id_fkey"
  FOREIGN KEY ("scorecard_id", "organization_id") REFERENCES "scorecards"("id", "organization_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "interview_questions"
  ADD CONSTRAINT "interview_questions_criterion_id_organization_id_fkey"
  FOREIGN KEY ("criterion_id", "organization_id") REFERENCES "scorecard_criteria"("id", "organization_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 4. Create interview_invitations table with composite tenant FKs.
CREATE TABLE "interview_invitations" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "interview_id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "claimed_at" TIMESTAMP(3),
  "revoked_at" TIMESTAMP(3),
  "invited_by_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "interview_invitations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "interview_invitations_token_hash_key" ON "interview_invitations"("token_hash");
CREATE UNIQUE INDEX "interview_invitations_id_organization_id_key" ON "interview_invitations"("id", "organization_id");
CREATE INDEX "interview_invitations_organization_id_interview_id_idx" ON "interview_invitations"("organization_id", "interview_id");

ALTER TABLE "interview_invitations"
  ADD CONSTRAINT "interview_invitations_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "interview_invitations"
  ADD CONSTRAINT "interview_invitations_interview_id_organization_id_fkey"
  FOREIGN KEY ("interview_id", "organization_id") REFERENCES "interviews"("id", "organization_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- 5. Enable + Force RLS and add policies on interview_questions and interview_invitations.
ALTER TABLE "interview_questions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "interview_questions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "interview_questions" FOR ALL
  USING (organization_id = app_current_org_id())
  WITH CHECK (organization_id = app_current_org_id());

ALTER TABLE "interview_invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "interview_invitations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "interview_invitations" FOR ALL
  USING (organization_id = app_current_org_id())
  WITH CHECK (organization_id = app_current_org_id());

-- Token-gated SELECT-only policy for candidate interview invitation lookup (no SECURITY DEFINER,
-- active only when app_current_org_id() IS NULL so an org context + foreign token never widens reads).
CREATE FUNCTION app_current_interview_token_hash() RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.interview_token_hash', true), '') $$;

CREATE POLICY interview_invitation_by_token ON "interview_invitations" FOR SELECT
  USING (app_current_org_id() IS NULL AND "token_hash" = app_current_interview_token_hash());

-- 6. Verify every non-global table still has ENABLE + FORCE ROW LEVEL SECURITY before committing.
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
    RAISE EXCEPTION 'b2_2_interviews_invitations_consents: RLS/FORCE missing on %', missing;
  END IF;
END $$;

COMMIT;
