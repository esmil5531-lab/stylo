-- =====================================================================
-- Stylo (ستايلو) — Migration 0031
--   «عنوان جديد» on a map (owner request Dec 2026): the customer drops a pin
--   (GPS, drag, or a pasted Google Maps link) instead of typing a street.
--   * addresses.lat / lng: the exact delivery point (both or none, inside Libya).
--     Orders snapshot it in shipping_address with a Google Maps link, so the
--     driver and the store open it in one tap.
--   * addresses.street becomes optional (a pin replaces it); older addresses keep theirs.
-- =====================================================================

BEGIN;

ALTER TABLE addresses
  ADD COLUMN lat DOUBLE PRECISION,
  ADD COLUMN lng DOUBLE PRECISION;

ALTER TABLE addresses
  ADD CONSTRAINT addresses_location CHECK (
    (lat IS NULL AND lng IS NULL)
    OR (lat BETWEEN 19 AND 34 AND lng BETWEEN 9 AND 26)
  );

ALTER TABLE addresses ALTER COLUMN street DROP NOT NULL;

ALTER TABLE addresses DROP CONSTRAINT addresses_lengths;
ALTER TABLE addresses
  ADD CONSTRAINT addresses_lengths CHECK (
    char_length(recipient_name) BETWEEN 2 AND 80
    AND (street IS NULL OR char_length(street) BETWEEN 2 AND 160)
    AND char_length(city) BETWEEN 2 AND 40
    AND (label IS NULL OR char_length(label) <= 30)
    AND (district IS NULL OR char_length(district) <= 60)
    AND (building IS NULL OR char_length(building) <= 60)
    AND (landmark IS NULL OR char_length(landmark) <= 120)
  );

-- Every address needs either a pin or a written street.
ALTER TABLE addresses
  ADD CONSTRAINT addresses_place CHECK (lat IS NOT NULL OR street IS NOT NULL);

COMMIT;
