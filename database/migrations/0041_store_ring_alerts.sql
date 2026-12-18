-- «رنّة الطلب الجديد» (owner request Dec 2026): the store panel rings for up to 5 minutes for each
-- new order until the store's team presses «استلمت» or «إيقاف الرنّة», or the order leaves
-- «قيد الانتظار». One row per order records who stopped it, how and when; once stopped an order
-- never rings again, on any device. Addition only: no existing row or table is changed.
BEGIN;

CREATE TABLE order_ring_stops (
  order_id   UUID PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  store_id   UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  action     TEXT NOT NULL CHECK (action IN ('acknowledged', 'silenced')),
  stopped_by UUID REFERENCES users(id) ON DELETE SET NULL,
  stopped_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_ring_stops_store_idx ON order_ring_stops (store_id, stopped_at DESC);

ALTER TABLE order_ring_stops ENABLE ROW LEVEL SECURITY;

COMMIT;
