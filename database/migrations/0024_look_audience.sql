-- 0024 — «كمّل اللوك» by audience (owner request, Dec 2026): men with men, women with women, kids with kids.
--   audience = women | men | kids | unisex («للجميع»: sunglasses, backpacks, perfume…).
--   categories.audience: the default for products filed there (main categories نساء/رجال/أطفال, and
--     sub-categories that only fit one audience: heels, men's shoes, women's watches…). NULL = no default.
--   products.audience: always set. When a product is saved without one (NULL), the trigger guesses it:
--     the main category نساء/رجال/أطفال → that audience; else words in the name (للأطفال، بناتي، ولادي،
--     رجالي، نسائي…); else the category's (sub, then main) default; else unisex. Stores can override it.
--   A look's audience is read from its pieces (api/src/lib/audience.ts) — no column to keep in sync.
BEGIN;

DO $$ BEGIN
  CREATE TYPE audience AS ENUM ('women', 'men', 'kids', 'unisex');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE categories ADD COLUMN IF NOT EXISTS audience audience;

UPDATE categories SET audience = 'women' WHERE audience IS NULL AND slug IN (
  'women', 'makeup', 'shoes-heels', 'shoes-flats', 'watches-women', 'bags-handbags', 'bags-evening', 'acc-jewelry');
UPDATE categories SET audience = 'men' WHERE audience IS NULL AND slug IN ('men', 'shoes-men', 'watches-men');
UPDATE categories SET audience = 'kids' WHERE audience IS NULL AND slug = 'kids';

CREATE OR REPLACE FUNCTION stylo_guess_audience(p_category UUID, p_name TEXT) RETURNS audience
LANGUAGE plpgsql STABLE AS $$
DECLARE
  main_slug TEXT;
  main_aud audience;
  sub_aud audience;
  n TEXT := coalesce(p_name, '');
BEGIN
  SELECT coalesce(m.slug, c.slug),
         CASE WHEN c.parent_id IS NULL THEN c.audience ELSE m.audience END,
         CASE WHEN c.parent_id IS NULL THEN NULL ELSE c.audience END
    INTO main_slug, main_aud, sub_aud
    FROM categories c LEFT JOIN categories m ON m.id = c.parent_id
   WHERE c.id = p_category;

  IF main_slug IN ('women', 'men', 'kids') THEN
    RETURN main_slug::audience;
  END IF;
  IF n ~ '(أطفال|اطفال|بناتي|ولادي|طفل|مواليد|بيبي|مدرسي)' THEN RETURN 'kids'; END IF;
  IF n ~ '(رجالي|للرجال|رجال)' THEN RETURN 'men'; END IF;
  IF n ~ '(نسائي|للنساء|حريمي|بناتية)' THEN RETURN 'women'; END IF;
  RETURN coalesce(sub_aud, main_aud, 'unisex');
END $$;

ALTER TABLE products ADD COLUMN IF NOT EXISTS audience audience;
UPDATE products SET audience = stylo_guess_audience(category_id, name_ar) WHERE audience IS NULL;
ALTER TABLE products ALTER COLUMN audience SET NOT NULL;

-- Saving a product without an audience (NULL) = «تلقائي»: guessed from its category and name.
CREATE OR REPLACE FUNCTION products_default_audience() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.audience IS NULL THEN
    NEW.audience := stylo_guess_audience(NEW.category_id, NEW.name_ar);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS products_default_audience ON products;
CREATE TRIGGER products_default_audience BEFORE INSERT OR UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION products_default_audience();

CREATE INDEX IF NOT EXISTS products_store_audience_idx ON products (store_id, audience) WHERE status = 'active';

COMMIT;
