-- «شعار المتجر» + «مولّد البنرات» (owner request Dec 2026).
--
-- 1. Store logos: stores.logo_url already exists (0001) and is kept as is; uploads get their own
--    purpose 'logo' (kept whole: resized to fit, never cropped, transparency kept).
-- 2. Banner designs: a banner made with the back-office generator already carries its title,
--    text and button inside the picture, so the app shows it whole (no veil, no text drawn on top).
--    Existing banners keep designed = false = exactly the old look.
-- No existing row is changed.
BEGIN;

ALTER TABLE media DROP CONSTRAINT IF EXISTS media_purpose_check;
ALTER TABLE media ADD CONSTRAINT media_purpose_check
  CHECK (purpose IN ('product', 'banner', 'look', 'category', 'logo'));

ALTER TABLE banners ADD COLUMN designed BOOLEAN NOT NULL DEFAULT false;

COMMIT;
