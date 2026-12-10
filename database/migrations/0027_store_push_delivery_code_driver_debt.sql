-- 1. Store alerts on new orders: browser push subscriptions of the back office (Web Push).
-- 2. «رمز التسليم»: 4 digits the customer gives the driver at the door (new orders only —
--    existing orders keep NULL and are delivered as before).
-- 3. «مستحق على المندوب»: custody shortfalls become a balance the driver owes, reduced by
--    repayments (or a waiver by the general manager).
BEGIN;

-- 1 ---------------------------------------------------------------- web push (back office)
CREATE TABLE web_push_subscriptions (
  endpoint     TEXT PRIMARY KEY CHECK (endpoint ~ '^https://' AND length(endpoint) <= 1000),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh       TEXT NOT NULL CHECK (length(p256dh) BETWEEN 20 AND 200),
  auth         TEXT NOT NULL CHECK (length(auth) BETWEEN 8 AND 100),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX web_push_subscriptions_user_idx ON web_push_subscriptions (user_id);
ALTER TABLE web_push_subscriptions ENABLE ROW LEVEL SECURITY;

-- 2 ---------------------------------------------------------------- delivery code
CREATE FUNCTION stylo_delivery_code() RETURNS TEXT LANGUAGE sql VOLATILE AS $$
  SELECT lpad(((get_byte(b, 0) * 256 + get_byte(b, 1)) % 10000)::text, 4, '0')
    FROM (SELECT gen_random_bytes(2) AS b) x
$$;
REVOKE EXECUTE ON FUNCTION stylo_delivery_code() FROM PUBLIC;

ALTER TABLE orders
  ADD COLUMN delivery_code TEXT CHECK (delivery_code ~ '^[0-9]{4}$'),
  ADD COLUMN delivery_code_attempts SMALLINT NOT NULL DEFAULT 0;
-- Set after the column exists: rows already there stay NULL (no code asked for them).
ALTER TABLE orders ALTER COLUMN delivery_code SET DEFAULT stylo_delivery_code();

-- 3 ---------------------------------------------------------------- driver debt
CREATE TYPE driver_debt_kind AS ENUM ('payment', 'waiver');

CREATE TABLE driver_debt_payments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id   UUID NOT NULL REFERENCES users(id),
  kind        driver_debt_kind NOT NULL,
  amount      BIGINT NOT NULL CHECK (amount > 0),
  currency    CHAR(3) NOT NULL DEFAULT 'LYD',
  note        TEXT CHECK (length(note) <= 300),
  recorded_by UUID NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT driver_debt_waiver_note CHECK (kind = 'payment' OR length(trim(coalesce(note, ''))) > 0)
);
CREATE INDEX driver_debt_payments_driver_idx ON driver_debt_payments (driver_id, created_at DESC);
ALTER TABLE driver_debt_payments ENABLE ROW LEVEL SECURITY;

COMMIT;
