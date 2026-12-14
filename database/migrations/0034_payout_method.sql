-- 0034: how a store payout was paid (owner request Dec 2026: «الحوالة» vs «الكاش").
-- * method: bank_transfer (to the store's IBAN, reference = transfer number, the account it went to
--   is kept in bank_snapshot) or cash (handed to someone at the store: cash_received_by, reference =
--   optional receipt number). Set when the payout becomes paid.
-- * The store confirms it received the money: store_confirmed_at / store_confirmed_by.
-- Payouts paid before this migration keep method NULL («غير محددة») — no existing row is changed.
BEGIN;

CREATE TYPE payout_method AS ENUM ('bank_transfer', 'cash');

ALTER TABLE payouts
  ADD COLUMN method             payout_method,
  ADD COLUMN cash_received_by   TEXT,
  ADD COLUMN bank_snapshot      JSONB,
  ADD COLUMN store_confirmed_at TIMESTAMPTZ,
  ADD COLUMN store_confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT payouts_method_when_paid CHECK (method IS NULL OR status = 'paid'),
  ADD CONSTRAINT payouts_cash_receiver CHECK (
    method IS DISTINCT FROM 'cash' OR char_length(btrim(cash_received_by)) BETWEEN 2 AND 80),
  ADD CONSTRAINT payouts_cash_receiver_only CHECK (cash_received_by IS NULL OR method = 'cash'),
  ADD CONSTRAINT payouts_confirm_when_paid CHECK (store_confirmed_at IS NULL OR status = 'paid');

COMMIT;
