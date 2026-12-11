-- «صورة اللون»: a product photo can be tagged with the colour it shows (one of the product's
-- variant colours, e.g. «أسود»). Order pieces then show the photo of the ordered colour to the
-- driver and the store (falls back to the main photo). Optional; existing photos stay untagged.
-- No new table (RLS unchanged), nothing deleted.
BEGIN;

ALTER TABLE product_images ADD COLUMN IF NOT EXISTS color_name_ar TEXT;
ALTER TABLE product_images DROP CONSTRAINT IF EXISTS product_images_color_length;
ALTER TABLE product_images ADD CONSTRAINT product_images_color_length
  CHECK (color_name_ar IS NULL OR char_length(color_name_ar) BETWEEN 1 AND 30);

COMMIT;
