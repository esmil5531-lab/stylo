-- =====================================================================
-- Stylo (ستايلو) — Migration 0032
--   Sign-in codes cost money (Resala SMS): the limits must hold on Vercel,
--   where every function instance has its own memory. The per-IP limit and
--   the daily SMS cap are now counted from otp_codes in the database.
--   * otp_codes.ip_hash: SHA-256 of the caller's IP with the server pepper
--     (the raw IP is never stored); cleaned up with the codes (+1 day).
-- =====================================================================

BEGIN;

ALTER TABLE otp_codes ADD COLUMN ip_hash TEXT;

CREATE INDEX otp_codes_ip_idx ON otp_codes (ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;
CREATE INDEX otp_codes_created_idx ON otp_codes (created_at);

COMMIT;
