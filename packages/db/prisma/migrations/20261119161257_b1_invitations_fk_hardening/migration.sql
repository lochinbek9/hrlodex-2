-- b1_invitations_fk_hardening: invitation revocation + token-gated read (B1.5b), composite tenant FKs (B1.7b).
-- Runs as hrlodex_migrator. Prisma Migrate does not wrap PostgreSQL migrations in a
-- transaction by default, so the whole script is one explicit transaction: any error
-- rolls everything back and leaves schema and data unchanged.
BEGIN;

-- 0. FORCE ROW LEVEL SECURITY also binds the table owner (this role). Without a tenant context
-- the owner sees no rows, so both the precheck below and PostgreSQL's own validation of the new
-- foreign keys would silently skip existing rows (verified on a disposable database).
-- Lift FORCE for the tables involved, inside this transaction only: ALTER TABLE takes an
-- ACCESS EXCLUSIVE lock, so no other session can run queries in between. Step 5 restores it.
ALTER TABLE "consents" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "report_scores" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "applications" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "interviews" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "transcript_segments" NO FORCE ROW LEVEL SECURITY;

-- 1. Abort before any change if a cross-organization reference already exists.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "consents" c JOIN "applications" a ON a."id" = c."application_id" WHERE a."organization_id" <> c."organization_id")
     OR EXISTS (SELECT 1 FROM "consents" c JOIN "interviews" i ON i."id" = c."interview_id" WHERE i."organization_id" <> c."organization_id")
     OR EXISTS (SELECT 1 FROM "report_scores" r JOIN "transcript_segments" s ON s."id" = r."segment_id" WHERE s."organization_id" <> r."organization_id")
  THEN
    RAISE EXCEPTION 'b1_invitations_fk_hardening: cross-organization references found; fix the data first';
  END IF;
END $$;

-- 2. B1.5b: invitation revocation.
ALTER TABLE "invitations" ADD COLUMN "revoked_at" TIMESTAMP(3);

-- 3. B1.5b: token-gated read without SECURITY DEFINER.
-- The app sets app.invitation_token_hash (SHA-256 of the 256-bit token) for one transaction.
-- SELECT-only, and only while no organization context is set: permissive policies are OR-ed,
-- so without that condition an org context plus a foreign token would read both. Writes are
-- governed by tenant_isolation alone and therefore always need app.org_id.
CREATE FUNCTION app_current_invitation_token_hash() RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.invitation_token_hash', true), '') $$;

CREATE POLICY invitation_by_token ON "invitations" FOR SELECT
  USING (app_current_org_id() IS NULL AND "token_hash" = app_current_invitation_token_hash());

-- 4. B1.7b: composite keys so a reference can never cross organizations.
-- Names, ON DELETE and ON UPDATE match what Prisma generates for the composite relations.
ALTER TABLE "consents" DROP CONSTRAINT "consents_application_id_fkey";
ALTER TABLE "consents" ADD CONSTRAINT "consents_application_id_organization_id_fkey"
  FOREIGN KEY ("application_id", "organization_id") REFERENCES "applications"("id", "organization_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "consents" DROP CONSTRAINT "consents_interview_id_fkey";
ALTER TABLE "consents" ADD CONSTRAINT "consents_interview_id_organization_id_fkey"
  FOREIGN KEY ("interview_id", "organization_id") REFERENCES "interviews"("id", "organization_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "report_scores" DROP CONSTRAINT "report_scores_segment_id_fkey";
ALTER TABLE "report_scores" ADD CONSTRAINT "report_scores_segment_id_organization_id_fkey"
  FOREIGN KEY ("segment_id", "organization_id") REFERENCES "transcript_segments"("id", "organization_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 5. Restore FORCE and refuse to commit unless every tenant table has ENABLE + FORCE again.
ALTER TABLE "consents" FORCE ROW LEVEL SECURITY;
ALTER TABLE "report_scores" FORCE ROW LEVEL SECURITY;
ALTER TABLE "applications" FORCE ROW LEVEL SECURITY;
ALTER TABLE "interviews" FORCE ROW LEVEL SECURITY;
ALTER TABLE "transcript_segments" FORCE ROW LEVEL SECURITY;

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
    RAISE EXCEPTION 'b1_invitations_fk_hardening: RLS/FORCE missing on %', missing;
  END IF;
END $$;

COMMIT;
