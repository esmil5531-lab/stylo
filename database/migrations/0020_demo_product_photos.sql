-- 0020 — real photos for the demo catalogue (owner request, Dec 2026).
-- Free Unsplash photos (Unsplash License: free for commercial use, no permission needed), served from
-- images.unsplash.com and checked by eye against each product; photos with visible brand logos were left
-- out. Only the seeded demo products (fixed ids 30000000-0000-0000-0000-…, slug must match too) are
-- touched, and only when they have no photos or only the drawn demo pictures (/product/demo/…): a
-- store's own uploads are never replaced. A database without the demo catalogue is unchanged.
-- `seed.ts` runs this file again after loading the demo data.
BEGIN;

CREATE TEMP TABLE demo_photo (slug TEXT, pos INT, photo TEXT) ON COMMIT DROP;
INSERT INTO demo_photo (slug, pos, photo) VALUES
    ('black-abaya', 0, '1772474500365-c2c520545f44'),
    ('black-abaya', 1, '1772474521525-c022114367ce'),
    ('sand-open-abaya', 0, '1762605135012-56a59a059e60'),
    ('sand-open-abaya', 1, '1752794673269-dc356838c5fd'),
    ('burgundy-wrap-dress', 0, '1568252542512-9fe8fe9c87bb'),
    ('navy-midi-dress', 0, '1612878569417-a62601be8d7d'),
    ('satin-evening-dress', 0, '1704775991534-563c1d548f88'),
    ('satin-evening-dress', 1, '1623580674393-edf6eb7090f8'),
    ('emerald-evening-gown', 0, '1765871421513-452fe03d15cc'),
    ('ivory-satin-blouse', 0, '1704775983658-2773a9c0cce2'),
    ('cream-wide-pants', 0, '1594633312681-425c7b97ccd1'),
    ('pleated-midi-skirt', 0, '1762343041454-8f1fdd459811'),
    ('pleated-midi-skirt', 1, '1789110853398-539d78dd63bc'),
    ('camel-wool-coat', 0, '1777448067392-235aec6a10e4'),
    ('cream-knit-cardigan', 0, '1434389677669-e08b4cac3105'),
    ('cream-knit-cardigan', 1, '1579206464424-7e43a81cadc1'),
    ('silk-print-scarf', 0, '1777795530497-205664bbd965'),
    ('silk-print-scarf', 1, '1517472292914-9570a594783b'),
    ('black-cat-eye-sunglasses', 0, '1572635196237-14b3f281503f'),
    ('tortoise-sunglasses', 0, '1511499767150-a48a237f0083'),
    ('crystal-bracelet', 0, '1611591437281-460bfbe1220a'),
    ('gold-earrings', 0, '1535632066927-ab7c9ab60908'),
    ('pearl-necklace', 0, '1515562141207-7a88fb7ce338'),
    ('pearl-necklace', 1, '1599643478518-a784e5dc4c8f'),
    ('black-city-backpack', 0, '1553062407-98eeb64c6a62'),
    ('mini-crossbody', 0, '1566150905458-1bf1fc113f0d'),
    ('satin-clutch', 0, '1761646238176-b480909e6ba6'),
    ('satin-clutch', 1, '1598552105309-9243044d2002'),
    ('beige-tote-bag', 0, '1760624294582-5341f33f9fa4'),
    ('beige-tote-bag', 1, '1544816155-12df9643f363'),
    ('straw-summer-bag', 0, '1524679813234-66a389fe1a42'),
    ('straw-summer-bag', 1, '1641934777532-d277296b111c'),
    ('blush-card-wallet', 0, '1627123424574-724758594e93'),
    ('oud-rose-perfume', 0, '1458538977777-0549b2370168'),
    ('oud-rose-perfume', 1, '1622618991746-fe6004db3a47'),
    ('kids-denim-set', 0, '1519238263530-99bdd11df2ea'),
    ('kids-floral-dress', 0, '1611003967145-fb3960072424'),
    ('kids-floral-dress', 1, '1578897366846-358bb1c2412a'),
    ('chino-pants', 0, '1473966968600-fa801b869a1a'),
    ('beige-chino-pants', 0, '1791573391881-98b6b072e7ff'),
    ('beige-chino-pants', 1, '1473966968600-fa801b869a1a'),
    ('grey-tailored-pants', 0, '1694447814836-c93ab70f7398'),
    ('grey-tailored-pants', 1, '1624378439575-d8705ad7ae80'),
    ('linen-shirt', 0, '1713881587420-113c1c43e28a'),
    ('linen-shirt', 1, '1591357037205-166318b51afd'),
    ('navy-oxford-shirt', 0, '1602810318383-e386cc2a3ccf'),
    ('navy-oxford-shirt', 1, '1617117475026-2eb3e68b63cf'),
    ('white-cotton-tee', 0, '1521572163474-6864f9cf17ab'),
    ('white-polo-shirt', 0, '1671438118097-479e63198629'),
    ('white-polo-shirt', 1, '1720514496268-44bb31c03815'),
    ('navy-men-blazer', 0, '1593030942428-a5451dca4b42'),
    ('navy-men-blazer', 1, '1592878904946-b3cd8ae243d0'),
    ('tan-ballet-flats', 0, '1775297832774-9eb647970c68'),
    ('black-block-heels', 0, '1596703263926-eb0762ee17e4'),
    ('nude-heels', 0, '1515347619252-60a4bf4fff4f'),
    ('leather-loafers', 0, '1533867617858-e7b97e060509'),
    ('leather-loafers', 1, '1614252235316-8c857d38b5f4'),
    ('brown-leather-loafers', 0, '1614252235316-8c857d38b5f4'),
    ('brown-leather-loafers', 1, '1533867617858-e7b97e060509'),
    ('white-sneakers', 0, '1544441892-794166f1e3be'),
    ('steel-men-watch', 0, '1547996160-81dfa63595aa'),
    ('steel-men-watch', 1, '1612817159949-195b6eb9e31a'),
    ('gold-classic-watch', 0, '1541778480-fc1752bbc2a9'),
    ('gold-classic-watch', 1, '1772949400077-914e2887fe9b'),
    ('silver-slim-watch', 0, '1524592094714-0f0654e20314'),
    ('silver-slim-watch', 1, '1523275335684-37898b6baf30'),
    ('nude-lipstick-set', 0, '1773372238338-f26460145162'),
    ('nude-lipstick-set', 1, '1625093742435-6fa192b6fb10'),
    ('red-liquid-lipstick', 0, '1760860992755-c432351d47e9'),
    ('red-liquid-lipstick', 1, '1631214499500-2e34edcaccfe'),
    ('nude-eyeshadow-palette', 0, '1768983224486-b4dcd179b4a5'),
    ('nude-eyeshadow-palette', 1, '1583931537180-7d26921260e4'),
    ('makeup-brush-set', 0, '1596462502278-27bfdc403348'),
    ('makeup-brush-set', 1, '1764333746618-6285bf70db23'),
    ('vitamin-c-serum', 0, '1781346325200-61cef7b29d76'),
    ('vitamin-c-serum', 1, '1781344116880-029945a42b75'),
    ('hyaluronic-serum', 0, '1713768704571-6aeb0d0e5105'),
    ('hyaluronic-serum', 1, '1710410815589-dd83514104d0'),
    ('hydrating-face-cream', 0, '1763503834047-ac85c4105c0b'),
    ('hydrating-face-cream', 1, '1608068811588-3a67006b7489'),
    ('spf50-sunscreen', 0, '1594055103006-7871176f1a7e'),
    ('gentle-face-cleanser', 0, '1619451427882-6aaaded0cc61');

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
