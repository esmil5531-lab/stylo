-- 0019 — Makeup and skin care become main categories (owner request, Dec 2026), each with the
-- sub-categories beauty retailers use, instead of two sub-categories of «عناية وجمال»:
--   مكياج           → الوجه · العيون · الشفاه · باليتات وأطقم · أدوات وفرش
--   العناية بالبشرة → منظفات ومزيل مكياج · مرطبات · سيروم وعلاجات · واقي الشمس · ماسكات · محيط العين
--   «عناية وجمال» keeps perfume and hair care, gains body care, and is renamed «عطور وعناية».
-- Products filed under the old «مكياج» / «عناية بالبشرة» sub-categories move to the new main
-- categories; the old sub-categories are then removed (only when empty). Categories keep the
-- two-level rule (trigger categories_two_levels) and RLS (migration 0017).
BEGIN;

INSERT INTO categories (id, slug, name_ar, name_en, sort_order, icon, color) VALUES
  ('20000000-0000-0000-0000-000000000009', 'makeup',   'مكياج',           'Makeup',    8, 'lipstick',      '#A79F8E'),
  ('20000000-0000-0000-0000-000000000010', 'skincare', 'العناية بالبشرة', 'Skin care', 9, 'lotion-outline', '#7C8A8F')
ON CONFLICT DO NOTHING;

-- «عناية وجمال» after the two new ones (only the default name is changed).
UPDATE categories SET sort_order = 10 WHERE slug = 'care' AND parent_id IS NULL;
UPDATE categories SET name_ar = 'عطور وعناية', name_en = 'Fragrance & care'
 WHERE slug = 'care' AND parent_id IS NULL AND name_ar = 'عناية وجمال';

INSERT INTO categories (parent_id, slug, name_ar, name_en, sort_order, icon)
SELECT p.id, v.slug, v.name_ar, v.name_en, v.sort_order, v.icon
  FROM (VALUES
    ('makeup',   'makeup-face',          'الوجه',               'Face',                   1, 'face-woman-shimmer'),
    ('makeup',   'makeup-eyes',          'العيون',              'Eyes',                   2, 'eye-outline'),
    ('makeup',   'makeup-lips',          'الشفاه',              'Lips',                   3, 'lipstick'),
    ('makeup',   'makeup-palettes',      'باليتات وأطقم',       'Palettes & sets',        4, 'palette-outline'),
    ('makeup',   'makeup-tools',         'أدوات وفرش',          'Brushes & tools',        5, 'brush'),
    ('skincare', 'skincare-cleansers',   'منظفات ومزيل مكياج',  'Cleansers & removers',   1, 'hand-wash-outline'),
    ('skincare', 'skincare-moisturizers','مرطبات',              'Moisturisers',           2, 'water-outline'),
    ('skincare', 'skincare-serums',      'سيروم وعلاجات',       'Serums & treatments',    3, 'flask-outline'),
    ('skincare', 'skincare-sun',         'واقي الشمس',          'Sun care',               4, 'white-balance-sunny'),
    ('skincare', 'skincare-masks',       'ماسكات',              'Masks',                  5, 'spa-outline'),
    ('skincare', 'skincare-eye',         'محيط العين',          'Eye care',               6, 'eye-outline'),
    ('care',     'care-body',            'عناية بالجسم',        'Body care',              3, 'lotion-outline')
  ) AS v(parent_slug, slug, name_ar, name_en, sort_order, icon)
  JOIN categories p ON p.slug = v.parent_slug AND p.parent_id IS NULL
ON CONFLICT DO NOTHING;

UPDATE categories SET sort_order = 2 WHERE slug = 'care-hair' AND sort_order = 4;

-- The old sub-categories: their products move to the new main categories, then they go.
UPDATE products SET category_id = (SELECT id FROM categories WHERE slug = 'makeup')
 WHERE category_id = (SELECT id FROM categories WHERE slug = 'care-makeup');
UPDATE products SET category_id = (SELECT id FROM categories WHERE slug = 'skincare')
 WHERE category_id = (SELECT id FROM categories WHERE slug = 'care-skin');
DELETE FROM categories c
 WHERE c.slug IN ('care-makeup', 'care-skin')
   AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id)
   AND NOT EXISTS (SELECT 1 FROM categories s WHERE s.parent_id = c.id);

COMMIT;
