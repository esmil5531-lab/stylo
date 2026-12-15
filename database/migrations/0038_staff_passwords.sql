-- «كلمة مرور الطاقم» (owner request Dec 2026): staff, store owners and drivers set a password at
-- their first sign-in with a code, then sign in with phone + password (no SMS). The code stays the
-- way in for a first sign-in and for «نسيت كلمة المرور؟». Customers never get a password: their
-- sign-in is unchanged. Only a scrypt hash is stored (salted, slow), never the password.
-- Nothing existing is changed or removed: every column below is new and empty.
BEGIN;

-- users.password_hash exists since 0001 and was never used by the code; it is reused as is (any
-- older value is left untouched and ignored: only 'scrypt$…' hashes count as a password).
ALTER TABLE users
  ADD COLUMN password_set_at TIMESTAMPTZ,
  -- Wrong passwords in a row (reset on success) and the lock they cause.
  ADD COLUMN password_failed INT NOT NULL DEFAULT 0 CHECK (password_failed >= 0),
  ADD COLUMN password_locked_until TIMESTAMPTZ,
  -- Last successful sign-in with a one-time code: the general manager must use one every 30 days.
  ADD COLUMN otp_verified_at TIMESTAMPTZ;

-- Back-office sessions slide (30 days from the last use) up to this limit when set
-- (the general manager's sessions end 30 days after the last code).
ALTER TABLE sessions ADD COLUMN absolute_expires_at TIMESTAMPTZ;

COMMIT;
