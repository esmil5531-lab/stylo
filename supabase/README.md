# supabase/

Not the schema: Stylo's tables come from `database/migrations/` (applied by `npm run db:migrate` and by
every Vercel production build, see `docs/VERCEL.md`).

`migrations/20261209000000_lock_supabase_data_api.sql` is an exact copy of
`database/migrations/0017_lock_supabase_data_api.sql` (checked by `api/test/migrations-status.test.ts`),
so that Supabase's GitHub integration also closes its public data API on the project: Row-Level
Security on every table, no privileges for `anon` / `authenticated`. Safe to run any number of times.
