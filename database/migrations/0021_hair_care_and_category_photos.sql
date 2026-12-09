-- 0021 — Hair care becomes a main category, and the main categories get real photos (owner request, Dec 2026).
--   العناية بالشعر → شامبو وبلسم · زيوت وسيروم الشعر · ماسكات الشعر · أدوات وتصفيف
--   «عطور وعناية» keeps perfume and body care; products of its old «عناية بالشعر» sub-category move to
--   the new main category, and that sub-category is removed (only when empty).
--   Order: fashion first (نساء … ساعات), then beauty (مكياج، العناية بالبشرة، العناية بالشعر، عطور وعناية);
--   only the default positions are changed, never an order chosen in the back office.
-- Category photos: free Unsplash photos (Unsplash License), checked by eye, no visible brand logos; set
-- only where the category has no photo yet, so a photo chosen in the back office is never replaced.
-- Demo hair products (seeded demo ids 30000000-…) get their photos with the same rule as 0020.
-- `seed.ts` runs this file again after loading the demo data.
BEGIN;

INSERT INTO categories (id, slug, name_ar, name_en, sort_order, icon, color) VALUES
  ('20000000-0000-0000-0000-000000000011', 'haircare', 'العناية بالشعر', 'Hair care', 10, 'hair-dryer', '#5F6870')
ON CONFLICT DO NOTHING;

INSERT INTO categories (parent_id, slug, name_ar, name_en, sort_order, icon)
SELECT p.id, v.slug, v.name_ar, v.name_en, v.sort_order, v.icon
  FROM (VALUES
    ('haircare-shampoo', 'شامبو وبلسم',        'Shampoo & conditioner', 1, 'water-outline'),
    ('haircare-oils',    'زيوت وسيروم الشعر',  'Hair oils & serums',    2, 'flask-outline'),
    ('haircare-masks',   'ماسكات الشعر',       'Hair masks',            3, 'spa-outline'),
    ('haircare-styling', 'أدوات وتصفيف',       'Styling & tools',       4, 'hair-dryer')
  ) AS v(slug, name_ar, name_en, sort_order, icon)
  JOIN categories p ON p.slug = 'haircare' AND p.parent_id IS NULL
ON CONFLICT DO NOTHING;

-- Products filed under «عطور وعناية › عناية بالشعر» move to «العناية بالشعر».
UPDATE products SET category_id = (SELECT id FROM categories WHERE slug = 'haircare' AND parent_id IS NULL)
 WHERE category_id IN (SELECT id FROM categories WHERE slug = 'care-hair');
DELETE FROM categories c
 WHERE c.slug = 'care-hair'
   AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id)
   AND NOT EXISTS (SELECT 1 FROM categories k WHERE k.parent_id = c.id);

-- Default order (0019 left «ساعات» and «مكياج» both at 8).
UPDATE categories SET sort_order = 7  WHERE slug = 'watches' AND parent_id IS NULL AND sort_order = 8;
UPDATE categories SET sort_order = 11 WHERE slug = 'care'    AND parent_id IS NULL AND sort_order = 10;

-- Real photos for the main categories (cards on «الأقسام»).
UPDATE categories c
   SET image_url = 'https://images.unsplash.com/photo-' || v.photo || '?auto=format&fit=crop&w=1600&q=80'
  FROM (VALUES
    ('women',       '1762605135012-56a59a059e60'),
    ('men',         '1593030942428-a5451dca4b42'),
    ('kids',        '1566454544259-f4b94c3d758c'),
    ('bags',        '1584917865442-de89df76afd3'),
    ('shoes',       '1543163521-1bf539c55dd2'),
    ('accessories', '1511499767150-a48a237f0083'),
    ('watches',     '1524592094714-0f0654e20314'),
    ('makeup',      '1596462502278-27bfdc403348'),
    ('skincare',    '1781346325200-61cef7b29d76'),
    ('haircare',    '1747398690600-ffe8ecda9df1'),
    ('care',        '1622618991746-fe6004db3a47')
  ) AS v(slug, photo)
 WHERE c.slug = v.slug AND c.parent_id IS NULL AND c.image_url IS NULL;

-- Photos for the seeded demo hair products (only the demo ids; only without a store's own photo).
CREATE TEMP TABLE demo_photo21 (slug TEXT, pos INT, photo TEXT) ON COMMIT DROP;
INSERT INTO demo_photo21 (slug, pos, photo) VALUES
    ('hydrating-shampoo',     0, '1704307068094-c2c88c467014'),
    ('argan-hair-oil',        0, '1608571423539-e951b9b3871e'),
    ('scalp-massager-brush',  0, '1767953829433-1e405b6889de'),
    ('scalp-massager-brush',  1, '1747398690600-ffe8ecda9df1');

CREATE TEMP TABLE demo_target21 ON COMMIT DROP AS
SELECT p.id
  FROM products p
 WHERE p.id::text LIKE '30000000-0000-0000-0000-%'
   AND p.slug IN (SELECT slug FROM demo_photo21)
   AND NOT EXISTS (SELECT 1 FROM product_images i
                    WHERE i.product_id = p.id AND i.url NOT LIKE '%/product/demo/%');

DELETE FROM product_images i USING demo_target21 t WHERE i.product_id = t.id;

INSERT INTO product_images (product_id, url, alt_ar, sort_order)
SELECT p.id, 'https://images.unsplash.com/photo-' || d.photo || '?auto=format&fit=crop&w=1600&q=80', p.name_ar, d.pos
  FROM demo_photo21 d
  JOIN products p ON p.slug = d.slug
  JOIN demo_target21 t ON t.id = p.id;

COMMIT;
