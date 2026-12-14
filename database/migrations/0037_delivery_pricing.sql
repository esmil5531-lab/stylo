-- «رسوم التوصيل: السقف والعروض» (owner request Dec 2026). Additive only: no existing row changes
-- price; with no cap and no offer every store keeps charging its own delivery_fee as before.
--   * service_cities.max_delivery_fee — the most a customer pays for delivery in that city
--     (NULL = no cap). Only طرابلس is served today; another city gets its own cap when opened.
--   * delivery_offers — a lower delivery price for one store (store_id) or every store (NULL)
--     between starts_at and ends_at: a special fee (fixed), a percentage off (percent) or free,
--     optionally only from a cart subtotal (min_subtotal). Stopped with is_active = false (kept).
--     Stylo covers the difference (delivery fees are Stylo's revenue); store payouts are untouched.
--   * orders.base_shipping_fee / delivery_offer_id / delivery_offer_title — snapshot of the price
--     before the offer and which offer applied (NULL on older orders).
--   * permission `delivery.pricing` (super admin, operations manager).
BEGIN;

ALTER TABLE service_cities
  ADD COLUMN max_delivery_fee BIGINT CHECK (max_delivery_fee IS NULL OR max_delivery_fee >= 0);

CREATE TABLE delivery_offers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id      UUID REFERENCES stores(id) ON DELETE CASCADE,
  title_ar      TEXT NOT NULL CHECK (char_length(btrim(title_ar)) BETWEEN 2 AND 60),
  kind          TEXT NOT NULL CHECK (kind IN ('fixed', 'percent', 'free')),
  value         BIGINT NOT NULL DEFAULT 0 CHECK (value >= 0),
  min_subtotal  BIGINT CHECK (min_subtotal IS NULL OR min_subtotal > 0),
  starts_at     TIMESTAMPTZ NOT NULL,
  ends_at       TIMESTAMPTZ NOT NULL,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT delivery_offers_window CHECK (ends_at > starts_at),
  CONSTRAINT delivery_offers_percent CHECK (kind <> 'percent' OR value BETWEEN 1 AND 100)
);
CREATE INDEX delivery_offers_live_idx ON delivery_offers (store_id, ends_at) WHERE is_active;
ALTER TABLE delivery_offers ENABLE ROW LEVEL SECURITY;

ALTER TABLE orders
  ADD COLUMN base_shipping_fee BIGINT CHECK (base_shipping_fee IS NULL OR base_shipping_fee >= 0),
  ADD COLUMN delivery_offer_id UUID REFERENCES delivery_offers(id) ON DELETE SET NULL,
  ADD COLUMN delivery_offer_title TEXT;

UPDATE staff_roles SET permissions = array_append(permissions, 'delivery.pricing')
 WHERE key IN ('super_admin', 'operations_manager') AND NOT 'delivery.pricing' = ANY (permissions);

COMMIT;
