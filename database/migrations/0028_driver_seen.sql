-- «شاهد الطلب»: when the assigned driver first opened the order in driver mode.
-- Cleared whenever the order is (re)assigned, so it always refers to the current driver.
-- No new table (RLS unchanged); existing rows stay NULL = not seen yet.
BEGIN;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS driver_seen_at TIMESTAMPTZ;

COMMIT;
