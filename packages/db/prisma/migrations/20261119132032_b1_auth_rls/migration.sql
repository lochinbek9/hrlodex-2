-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "active_organization_id" UUID;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_active_organization_id_fkey" FOREIGN KEY ("active_organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- B1: session ownership, tenant context functions, Row Level Security.
-- Hand-written below this line. Runs as hrlodex_migrator (table owner).
-- ---------------------------------------------------------------------------

-- An HR session belongs to a user, a candidate session to a candidate account, never both.
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_owner_check" CHECK (
  ("audience" = 'HR' AND "user_id" IS NOT NULL AND "candidate_account_id" IS NULL)
  OR ("audience" = 'CANDIDATE' AND "candidate_account_id" IS NOT NULL AND "user_id" IS NULL AND "active_organization_id" IS NULL)
);

-- Tenant context. Set only with set_config(..., true), i.e. local to one transaction,
-- so a pooled connection never carries one request's context into another.
-- Unset or empty -> NULL -> every policy below evaluates to false (no rows).
CREATE FUNCTION app_current_org_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;

CREATE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

-- Every tenant table: ENABLE + FORCE (FORCE also binds the table owner, e.g. the seed script).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'memberships', 'invitations', 'jobs', 'job_requirements', 'pipeline_stages',
    'candidates', 'applications', 'stage_changes', 'notes', 'files', 'cv_documents',
    'match_results', 'match_summaries', 'consents', 'scorecards', 'scorecard_criteria',
    'interviews', 'interview_participants', 'recordings', 'transcripts',
    'transcript_segments', 'interview_reports', 'report_scores', 'ai_jobs', 'audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF t <> 'audit_logs' THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I FOR ALL '
        'USING (organization_id = app_current_org_id()) '
        'WITH CHECK (organization_id = app_current_org_id())', t);
    END IF;
  END LOOP;
END $$;

-- A user may list their own memberships in every organization (organization switcher).
-- Writes still require the organization context (tenant_isolation above).
CREATE POLICY membership_self_read ON "memberships" FOR SELECT
  USING ("user_id" = app_current_user_id());

-- Audit log is append-only for the app role: read and insert within the organization only.
CREATE POLICY audit_read ON "audit_logs" FOR SELECT
  USING ("organization_id" = app_current_org_id());
CREATE POLICY audit_insert ON "audit_logs" FOR INSERT
  WITH CHECK ("organization_id" = app_current_org_id());
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM hrlodex_app;

-- The runtime role must not read or rewrite migration history
-- (it received privileges through the default privileges of 01-roles.sql).
REVOKE ALL ON "_prisma_migrations" FROM hrlodex_app;
