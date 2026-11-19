-- Local development roles. Runs once, when the postgres volume is first created.
-- Passwords are development-only and match .env.example.
--
-- hrlodex_migrator: owns the schema and tables, used only by Prisma migrations.
-- hrlodex_app:      runtime role for api and worker. Not superuser, not table owner,
--                   NOBYPASSRLS, so FORCE ROW LEVEL SECURITY applies to it (added in B1).

-- CREATEDB only so that `prisma migrate dev` can create its temporary shadow database locally.
CREATE ROLE hrlodex_migrator LOGIN PASSWORD 'dev_migrator_password' NOSUPERUSER NOCREATEROLE CREATEDB NOBYPASSRLS;
CREATE ROLE hrlodex_app      LOGIN PASSWORD 'dev_app_password'      NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS;

ALTER DATABASE hrlodex OWNER TO hrlodex_migrator;

\connect hrlodex

ALTER SCHEMA public OWNER TO hrlodex_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO hrlodex_app;

-- Tables created later by the migrator are readable and writable by the app role.
-- Row access is restricted by RLS policies (B1).
ALTER DEFAULT PRIVILEGES FOR ROLE hrlodex_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hrlodex_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hrlodex_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO hrlodex_app;
