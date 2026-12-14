-- «موقع المتجر على خرائط قوقل»: the Google Maps link the store pasted, kept when no exact pin can be
-- read from it (a named place shared from the app). The driver opens it as is. Optional, nothing
-- existing is changed (stores keep their lat/lng). stores already has RLS on (migration 0017).
BEGIN;

ALTER TABLE stores
  ADD COLUMN maps_link TEXT,
  ADD CONSTRAINT stores_maps_link_format CHECK (
    maps_link IS NULL OR (maps_link ~ '^https://' AND length(maps_link) BETWEEN 12 AND 2000)
  );

COMMIT;
