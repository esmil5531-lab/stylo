-- «صورة القطعة» always present (owner request Dec 2026): every order piece keeps the product it
-- came from and a snapshot of its photo at the time of the order, so the customer, the store,
-- Stylo staff and the driver still see what was bought after the store edits its sizes/colours
-- (deleting a variant sets order_items.variant_id to NULL) or replaces its photos.
-- Live photos are still preferred (lib/order-item-image.ts); the snapshot is the fallback.
-- No new table (RLS unchanged), nothing deleted: existing pieces are filled in from the catalogue.
BEGIN;

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS product_id UUID REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_image_length;
ALTER TABLE order_items ADD CONSTRAINT order_items_image_length
  CHECK (image_url IS NULL OR char_length(image_url) BETWEEN 1 AND 2000);

-- The photo of the piece: the product photo tagged with its colour, else the main photo.
CREATE OR REPLACE FUNCTION stylo_order_item_photo(p_product UUID, p_color TEXT) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT i.url FROM product_images i
   WHERE i.product_id = p_product
   ORDER BY (i.color_name_ar = p_color) IS TRUE DESC, i.sort_order
   LIMIT 1
$$;

-- Filled automatically on insert (checkout, seeds), whatever the caller sends.
CREATE OR REPLACE FUNCTION stylo_order_item_snapshot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.product_id IS NULL AND NEW.variant_id IS NOT NULL THEN
    SELECT product_id INTO NEW.product_id FROM product_variants WHERE id = NEW.variant_id;
  END IF;
  IF NEW.image_url IS NULL AND NEW.product_id IS NOT NULL THEN
    NEW.image_url := stylo_order_item_photo(NEW.product_id, NEW.color_name_ar);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS order_items_snapshot ON order_items;
CREATE TRIGGER order_items_snapshot BEFORE INSERT ON order_items
  FOR EACH ROW EXECUTE FUNCTION stylo_order_item_snapshot();

-- Existing pieces.
UPDATE order_items oi SET product_id = v.product_id
  FROM product_variants v
 WHERE v.id = oi.variant_id AND oi.product_id IS NULL;
UPDATE order_items oi SET image_url = stylo_order_item_photo(oi.product_id, oi.color_name_ar)
 WHERE oi.image_url IS NULL AND oi.product_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS order_items_product_idx ON order_items (product_id);

COMMIT;
