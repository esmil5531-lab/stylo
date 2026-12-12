-- 0030 — «رمز التسليم» removed (owner decision Dec 2026).
-- Delivery is confirmed by the driver with the order number; no 4-digit customer code any more.
-- Drops only the code, its wrong-attempt counter and the generator function (0027). Orders, their
-- history, cash custody and settlements are untouched.
BEGIN;

ALTER TABLE orders ALTER COLUMN delivery_code DROP DEFAULT;
ALTER TABLE orders DROP COLUMN delivery_code, DROP COLUMN delivery_code_attempts;
DROP FUNCTION IF EXISTS stylo_delivery_code();

COMMIT;
