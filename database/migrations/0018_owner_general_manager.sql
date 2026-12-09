-- 0018 — The owner's general manager account (owner request, Dec 2026): the phone +218913699762
-- (typed as 0913699762, 218913699762 or +218913699762 at sign-in — all normalised to this form)
-- signs in to /admin/ as «المدير العام» (super_admin) on every database, production included,
-- without running the bootstrap script by hand. Same rows as api/src/scripts/bootstrap.ts.
-- An existing account with this phone keeps its name and becomes general manager again.
-- RLS: no new table here (migration 0017 rule).
BEGIN;

WITH u AS (
  INSERT INTO users (full_name, phone, role)
  VALUES ('المدير العام', '+218913699762', 'admin')
  ON CONFLICT (phone) DO UPDATE SET role = 'admin', deleted_at = NULL
  RETURNING id
)
INSERT INTO staff_members (user_id, role_key, store_id, job_title, is_active)
SELECT id, 'super_admin', NULL, 'المدير العام', true FROM u
ON CONFLICT (user_id) DO UPDATE SET role_key = 'super_admin', store_id = NULL, is_active = true;

COMMIT;
