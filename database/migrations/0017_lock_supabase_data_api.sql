-- 0017 — Close Supabase's automatic data API (PostgREST) on every Stylo table.
--
-- Stylo never uses that API: the server talks to PostgreSQL directly through DATABASE_URL as the
-- owner of the tables, and uses SUPABASE_SERVICE_ROLE_KEY only for Storage (photos). But Supabase
-- publishes every table of the `public` schema at https://<ref>.supabase.co/rest/v1/ to its
-- `anon` / `authenticated` roles (advisor warnings rls_disabled_in_public, sensitive_columns_exposed).
--
-- 1. Row-Level Security ON for every table, with NO policy: the API roles see and change nothing.
--    The table owner (our server, migrations, backups) is not subject to RLS (not FORCEd), so the
--    app, the back office, the store panel and driver mode work exactly as before.
-- 2. On Supabase, the API roles also lose every privilege on our tables, sequences and functions,
--    now and for tables created later (default privileges).
-- Safe to run again (e.g. pasted into the Supabase SQL editor), and on plain PostgreSQL (no
-- Supabase roles: step 2 is skipped). New tables in later migrations must also
-- `ALTER TABLE … ENABLE ROW LEVEL SECURITY` (checked by api/test/migrations-status.test.ts).
BEGIN;

DO $$
DECLARE
  t record;
  r text;
BEGIN
  FOR t IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
  END LOOP;

  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;
