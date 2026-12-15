-- «الزوار والضغطات» + «التقرير اليومي» (owner request Dec 2026). Additive only: nothing existing
-- changes. Anonymous by design: a visitor is a random id the app/site makes up on the device —
-- no account, name, phone or IP address is stored with an event.
--   * analytics_visitors — one row per device id: first and last day seen (new vs returning).
--   * analytics_events   — what visitors do (page opened, product/store/look/category viewed,
--     search, banner shown/tapped, added to cart, checkout opened). Kept ANALYTICS_RETENTION_DAYS
--     (default 90) then deleted by the daily clean-up, after being summed into:
--   * analytics_daily        — one row per Libya day for the whole platform (kept for good).
--   * analytics_store_daily  — one row per day and store (store page views, product views, adds).
--   * permissions `analytics.view` (super admin, operations manager: the full report) and
--     `analytics.store` (store owner: their own store's numbers only).
BEGIN;

CREATE TABLE analytics_visitors (
  id             UUID PRIMARY KEY,
  platform       TEXT NOT NULL CHECK (platform IN ('web', 'ios', 'android')),
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX analytics_visitors_first_idx ON analytics_visitors (first_seen_at);
ALTER TABLE analytics_visitors ENABLE ROW LEVEL SECURITY;

CREATE TABLE analytics_events (
  id           BIGSERIAL PRIMARY KEY,
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  visitor_id   UUID NOT NULL,
  session_id   UUID NOT NULL,
  platform     TEXT NOT NULL CHECK (platform IN ('web', 'ios', 'android')),
  kind         TEXT NOT NULL CHECK (kind IN (
                 'page_view', 'product_view', 'store_view', 'look_view', 'category_view', 'search',
                 'banner_view', 'banner_click', 'add_to_cart', 'checkout_start')),
  screen       TEXT CHECK (screen IS NULL OR char_length(screen) <= 40),
  store_id     UUID,
  product_id   UUID,
  look_id      UUID,
  banner_id    UUID,
  category     TEXT CHECK (category IS NULL OR char_length(category) <= 80),
  query        TEXT CHECK (query IS NULL OR char_length(query) <= 60),
  source       TEXT CHECK (source IS NULL OR char_length(source) <= 60),
  signed_in    BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX analytics_events_time_idx ON analytics_events (occurred_at);
CREATE INDEX analytics_events_store_idx ON analytics_events (store_id, occurred_at) WHERE store_id IS NOT NULL;
ALTER TABLE analytics_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE analytics_daily (
  day             DATE PRIMARY KEY,
  visitors        INT NOT NULL DEFAULT 0,
  new_visitors    INT NOT NULL DEFAULT 0,
  sessions        INT NOT NULL DEFAULT 0,
  page_views      INT NOT NULL DEFAULT 0,
  web_visitors    INT NOT NULL DEFAULT 0,
  app_visitors    INT NOT NULL DEFAULT 0,
  signed_in_visitors INT NOT NULL DEFAULT 0,
  product_viewers INT NOT NULL DEFAULT 0,
  product_views   INT NOT NULL DEFAULT 0,
  store_views     INT NOT NULL DEFAULT 0,
  banner_views    INT NOT NULL DEFAULT 0,
  banner_clicks   INT NOT NULL DEFAULT 0,
  cart_adders     INT NOT NULL DEFAULT 0,
  add_to_cart     INT NOT NULL DEFAULT 0,
  checkout_starters INT NOT NULL DEFAULT 0,
  orders          INT NOT NULL DEFAULT 0,
  hourly          INT[] NOT NULL DEFAULT array_fill(0, ARRAY[24]),
  computed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT analytics_daily_hourly CHECK (array_length(hourly, 1) = 24)
);
ALTER TABLE analytics_daily ENABLE ROW LEVEL SECURITY;

CREATE TABLE analytics_store_daily (
  day            DATE NOT NULL,
  store_id       UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  visitors       INT NOT NULL DEFAULT 0,
  store_views    INT NOT NULL DEFAULT 0,
  product_views  INT NOT NULL DEFAULT 0,
  add_to_cart    INT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, store_id)
);
CREATE INDEX analytics_store_daily_store_idx ON analytics_store_daily (store_id, day);
ALTER TABLE analytics_store_daily ENABLE ROW LEVEL SECURITY;

UPDATE staff_roles SET permissions = array_append(permissions, 'analytics.view')
 WHERE key IN ('super_admin', 'operations_manager') AND NOT 'analytics.view' = ANY (permissions);
UPDATE staff_roles SET permissions = array_append(permissions, 'analytics.store')
 WHERE key = 'store_owner' AND NOT 'analytics.store' = ANY (permissions);

COMMIT;
