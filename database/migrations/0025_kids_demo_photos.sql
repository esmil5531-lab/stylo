-- 0025 — real photos for the kids' demo pieces (owner request, Dec 2026).
-- The seven kids' demo products added with «كمّل اللوك» by audience (0024) only had drawn pictures
-- (/product/demo/…). They get free Unsplash photos (Unsplash License), checked by eye: no people's faces,
-- no readable brand names, logos or slogans. Where the photo shows the product slightly differently
-- from the seeded text (analogue watch with a leather strap, plain cotton t-shirt, golden flower clips, yellow cap…), the demo
-- text and the colour of its single variant are aligned with the photo — but only while they still hold
-- the exact seeded values, so anything a store edited stays as it is.
-- Same guard as 0020: only the seeded demo products (fixed ids 30000000-…, slug must match), and only when
-- they have no photos or only drawn demo pictures — a store's own uploads are never replaced. Nothing is
-- deleted except those drawn pictures; a database without the demo catalogue is unchanged.
-- `seed.ts` runs this file again after loading the demo data.
BEGIN;

-- Demo text aligned with the photos (exact old values only).
CREATE TEMP TABLE demo_text (id UUID, slug TEXT, old_name TEXT, new_name TEXT, old_desc TEXT, new_desc TEXT) ON COMMIT DROP;
INSERT INTO demo_text VALUES
    ('30000000-0000-0000-0000-000000000181', 'junior-white-sneakers', 'حذاء رياضي للأطفال', 'حذاء رياضي للأطفال',
     'حذاء رياضي خفيف بلاصق سهل للأطفال.', 'حذاء رياضي أبيض خفيف ومريح للأطفال.'),
    ('30000000-0000-0000-0000-000000000184', 'junior-digital-watch', 'ساعة رقمية للأطفال', 'ساعة يد للأطفال',
     'ساعة رقمية مقاومة للماء بسوار سيليكون.', 'ساعة يد بعقارب وسوار جلد ملوّن.'),
    ('30000000-0000-0000-0000-000000000185', 'girls-sandals', 'صندل بناتي', 'صندل بناتي',
     'صندل مريح للبنات بإبزيم لامع.', 'صندل مريح للبنات بأشرطة لاصقة.'),
    ('30000000-0000-0000-0000-000000000186', 'girls-hair-clips', 'طقم إكسسوارات شعر بناتي', 'طقم إكسسوارات شعر بناتي',
     'ستة مشابك شعر بألوان ناعمة.', 'مشابك شعر ذهبية بأشكال ورود.'),
    ('30000000-0000-0000-0000-000000000187', 'boys-print-tshirt', 'تيشيرت ولادي مطبوع', 'تيشيرت ولادي قطني',
     'تيشيرت قطن للأولاد بطبعة مرحة.', 'تيشيرت قطن ناعم للأولاد بقصة مريحة.');

UPDATE products p SET name_ar = t.new_name
  FROM demo_text t
 WHERE p.id = t.id AND p.slug = t.slug AND p.name_ar = t.old_name AND t.new_name <> t.old_name;

UPDATE products p SET description_ar = t.new_desc
  FROM demo_text t
 WHERE p.id = t.id AND p.slug = t.slug AND p.description_ar = t.old_desc;

CREATE TEMP TABLE demo_colour (sku TEXT, product_id UUID, old_name TEXT, old_hex TEXT, new_name TEXT, new_hex TEXT) ON COMMIT DROP;
INSERT INTO demo_colour VALUES
    ('STY-KBP-NVY',   '30000000-0000-0000-0000-000000000182', 'كحلي',  '#1F2F45', 'رمادي داكن', '#3A3B3E'),
    ('STY-KCP-RED',   '30000000-0000-0000-0000-000000000183', 'أحمر',  '#B23A3A', 'أصفر',       '#E0A526'),
    ('STY-KWT-BLU',   '30000000-0000-0000-0000-000000000184', 'أزرق',  '#2F6DB5', 'فيروزي',     '#4FBFAE'),
    ('STY-GHC-MIX',   '30000000-0000-0000-0000-000000000186', 'ألوان', '#E8C7D0', 'ذهبي',       '#C9A54A'),
    ('STY-BTS-YEL-6', '30000000-0000-0000-0000-000000000187', 'أصفر',  '#E8C547', 'أخضر فاتح',  '#CFE3D2'),
    ('STY-BTS-YEL-8', '30000000-0000-0000-0000-000000000187', 'أصفر',  '#E8C547', 'أخضر فاتح',  '#CFE3D2');

UPDATE product_variants v SET color_name_ar = c.new_name, color_hex = c.new_hex
  FROM demo_colour c
 WHERE v.sku = c.sku AND v.product_id = c.product_id
   AND v.color_name_ar = c.old_name AND upper(v.color_hex) = upper(c.old_hex);

-- Photos.
CREATE TEMP TABLE demo_photo (slug TEXT, pos INT, photo TEXT) ON COMMIT DROP;
INSERT INTO demo_photo (slug, pos, photo) VALUES
    ('junior-white-sneakers', 0, '1664343151236-2b788b177653'),
    ('junior-white-sneakers', 1, '1565430076958-f6579417a6ef'),
    ('school-backpack', 0, '1594299447935-e5b840f54b9b'),
    ('kids-cap', 0, '1645266729222-17cd32e06fd0'),
    ('junior-digital-watch', 0, '1535449425-adc6f5faa71c'),
    ('girls-sandals', 0, '1743591684800-c8cfba557087'),
    ('girls-sandals', 1, '1742390671765-c87aaed67ad8'),
    ('girls-hair-clips', 0, '1758723208952-e5b534af5515'),
    ('girls-hair-clips', 1, '1744177762258-c98418b7a4eb'),
    ('boys-print-tshirt', 0, '1759572095329-1dcf9522762b');

CREATE TEMP TABLE demo_target ON COMMIT DROP AS
SELECT p.id
  FROM products p
 WHERE p.id::text LIKE '30000000-0000-0000-0000-%'
   AND p.slug IN (SELECT slug FROM demo_photo)
   AND NOT EXISTS (SELECT 1 FROM product_images i
                    WHERE i.product_id = p.id AND i.url NOT LIKE '%/product/demo/%');

DELETE FROM product_images i USING demo_target t WHERE i.product_id = t.id;

INSERT INTO product_images (product_id, url, alt_ar, sort_order)
SELECT p.id, 'https://images.unsplash.com/photo-' || d.photo || '?auto=format&fit=crop&w=1600&q=80', p.name_ar, d.pos
  FROM demo_photo d
  JOIN products p ON p.slug = d.slug
  JOIN demo_target t ON t.id = p.id;

COMMIT;
