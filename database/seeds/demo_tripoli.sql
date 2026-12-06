-- STYLO — extra demo catalogue for the Tripoli stores (development only, never production).
-- Run by `npm run db:seed` after dev_seed.sql; API tests load dev_seed.sql alone, so their
-- counts do not change. Photos are drawn by `npm run db:demo-images` (no people, no real brands).
BEGIN;

INSERT INTO products (id, store_id, category_id, slug, name_ar, brand, description_ar, base_price, compare_at_price, status, is_featured, sold_count, created_at)
SELECT x.id::uuid, s.id, c.id, x.slug, x.name_ar, x.brand, x.description_ar, x.price, x.compare_at, 'active', x.featured, x.sold,
       now() - (x.age_hours || ' hours')::interval
  FROM (VALUES
    -- أزياء لورا
    ('30000000-0000-0000-0000-000000000101', 'laura', 'women-dresses',   'navy-midi-dress',      'فستان ميدي كحلي',         'Laura', 'فستان ميدي بقصة مستقيمة وأكمام ثلاثة أرباع، قماش كريب ناعم.', 239000, 289000, true,  210, 30),
    ('30000000-0000-0000-0000-000000000102', 'laura', 'women-abayas',    'sand-open-abaya',      'عباية مفتوحة رملية',      'Laura', 'عباية خفيفة مفتوحة من الأمام بلون رملي هادئ.',              265000, NULL,   false, 140, 70),
    ('30000000-0000-0000-0000-000000000103', 'laura', 'acc-scarves',     'silk-print-scarf',     'وشاح حرير منقوش',          'Laura', 'وشاح حرير مربع بنقشة هندسية.',                              69000,  85000,  false, 260, 50),
    ('30000000-0000-0000-0000-000000000104', 'laura', 'women-tops',      'ivory-satin-blouse',   'بلوزة ساتان عاجية',        'Laura', 'بلوزة ساتان بياقة ناعمة وأزرار مغطاة.',                     129000, NULL,   false, 180, 12),
    -- متجر فيونا
    ('30000000-0000-0000-0000-000000000111', 'fiona', 'women-outerwear', 'camel-wool-coat',      'معطف صوف جملي',           'Fiona', 'معطف طويل من مزيج الصوف بلون جملي.',                         389000, 450000, true,  75,  40),
    ('30000000-0000-0000-0000-000000000112', 'fiona', 'women-bottoms',   'pleated-midi-skirt',   'تنورة ميدي بكسرات',        'Fiona', 'تنورة ميدي بكسرات وخصر مطاطي.',                             119000, NULL,   false, 130, 90),
    ('30000000-0000-0000-0000-000000000113', 'fiona', 'shoes-flats',     'tan-ballet-flats',     'حذاء باليرينا بني فاتح',   'Fiona', 'حذاء باليرينا من الجلد الناعم بنعل مريح.',                   139000, 165000, false, 95,  26),
    -- ستايلو كولكشن
    ('30000000-0000-0000-0000-000000000121', 'stylo-collection', 'men-shirts',     'navy-oxford-shirt',   'قميص أكسفورد كحلي',     'Stylo', 'قميص قطن أكسفورد بياقة بأزرار.',                    99000,  NULL,   false, 300, 60),
    ('30000000-0000-0000-0000-000000000122', 'stylo-collection', 'men-pants',      'grey-tailored-pants', 'بنطلون رسمي رمادي',     'Stylo', 'بنطلون رسمي بقصة مستقيمة.',                         145000, 175000, false, 150, 100),
    ('30000000-0000-0000-0000-000000000123', 'stylo-collection', 'bags-backpacks', 'black-city-backpack', 'حقيبة ظهر سوداء',       'Stylo', 'حقيبة ظهر خفيفة بجيب للحاسوب.',                      159000, NULL,   true,  220, 20),
    ('30000000-0000-0000-0000-000000000124', 'stylo-collection', 'kids-girls',     'kids-floral-dress',   'فستان بناتي مورّد',     'Stylo', 'فستان قطن للبنات بنقشة ورود صغيرة.',                 79000,  99000,  false, 170, 36),
    ('30000000-0000-0000-0000-000000000125', 'stylo-collection', 'watches-men',    'steel-men-watch',     'ساعة رجالية ستيل',      'Stylo', 'ساعة رجالية بسوار ستيل ومينا كحلية.',                 299000, NULL,   false, 60,  80),
    -- لونا
    ('30000000-0000-0000-0000-000000000131', 'luna', 'women-dresses',    'emerald-evening-gown', 'فستان سهرة زمردي',         'Luna',  'فستان سهرة طويل من الساتان بلون زمردي.',                   480000, 560000, true,  40,  16),
    ('30000000-0000-0000-0000-000000000132', 'luna', 'acc-jewelry',      'crystal-bracelet',     'سوار كريستال',             'Luna',  'سوار رفيع مرصّع بالكريستال.',                               89000,  NULL,   false, 110, 44),
    ('30000000-0000-0000-0000-000000000133', 'luna', 'care-perfume',     'oud-rose-perfume',     'عطر عود وورد',             'Luna',  'عطر شرقي بنفحات العود والورد، 100 مل.',                     210000, 240000, false, 190, 8),
    -- شيك
    ('30000000-0000-0000-0000-000000000141', 'chic', 'shoes-heels',      'black-block-heels',    'كعب عريض أسود',            'Chic',  'حذاء بكعب عريض مريح للمشي.',                                 189000, NULL,   false, 120, 55),
    ('30000000-0000-0000-0000-000000000142', 'chic', 'bags-wallets',     'blush-card-wallet',    'محفظة بطاقات وردية',        'Chic',  'محفظة صغيرة من الجلد للبطاقات.',                             59000,  75000,  false, 160, 33),
    ('30000000-0000-0000-0000-000000000143', 'chic', 'acc-sunglasses',   'tortoise-sunglasses',  'نظارة شمسية صدفية',         'Chic',  'نظارة شمسية بإطار صدفي وحماية كاملة.',                       95000,  NULL,   false, 140, 18)
  ) AS x(id, store_slug, category_slug, slug, name_ar, brand, description_ar, price, compare_at, featured, sold, age_hours)
  JOIN stores s ON s.slug = x.store_slug
  JOIN categories c ON c.slug = x.category_slug;

INSERT INTO product_variants (product_id, sku, size, color_name_ar, color_hex, stock_qty, position)
SELECT x.product_id::uuid, x.sku, x.size, x.color_name, x.color_hex, x.stock, x.pos
  FROM (VALUES
    ('30000000-0000-0000-0000-000000000101', 'LAU-MID-NVY-S', 'S',  'كحلي',     '#1F2F45', 6, 1),
    ('30000000-0000-0000-0000-000000000101', 'LAU-MID-NVY-M', 'M',  'كحلي',     '#1F2F45', 9, 2),
    ('30000000-0000-0000-0000-000000000101', 'LAU-MID-NVY-L', 'L',  'كحلي',     '#1F2F45', 4, 3),
    ('30000000-0000-0000-0000-000000000102', 'LAU-ABY-SND-M', 'M',  'رملي',     '#CDB592', 8, 1),
    ('30000000-0000-0000-0000-000000000102', 'LAU-ABY-SND-L', 'L',  'رملي',     '#CDB592', 5, 2),
    ('30000000-0000-0000-0000-000000000103', 'LAU-SCF-PRT',   NULL, 'متعدد',    '#355E5A', 18, 1),
    ('30000000-0000-0000-0000-000000000104', 'LAU-BLS-IVR-S', 'S',  'عاجي',     '#F1EADB', 7, 1),
    ('30000000-0000-0000-0000-000000000104', 'LAU-BLS-IVR-M', 'M',  'عاجي',     '#F1EADB', 10, 2),
    ('30000000-0000-0000-0000-000000000111', 'FIO-COT-CML-M', 'M',  'جملي',     '#B88A5A', 4, 1),
    ('30000000-0000-0000-0000-000000000111', 'FIO-COT-CML-L', 'L',  'جملي',     '#B88A5A', 3, 2),
    ('30000000-0000-0000-0000-000000000112', 'FIO-SKT-OLV-M', 'M',  'زيتي',     '#6E7350', 8, 1),
    ('30000000-0000-0000-0000-000000000113', 'FIO-FLT-TAN-38', '38', 'بني فاتح', '#C49A6C', 5, 1),
    ('30000000-0000-0000-0000-000000000113', 'FIO-FLT-TAN-39', '39', 'بني فاتح', '#C49A6C', 6, 2),
    ('30000000-0000-0000-0000-000000000121', 'STY-OXF-NVY-M', 'M',  'كحلي',     '#22324A', 14, 1),
    ('30000000-0000-0000-0000-000000000121', 'STY-OXF-NVY-L', 'L',  'كحلي',     '#22324A', 12, 2),
    ('30000000-0000-0000-0000-000000000122', 'STY-PNT-GRY-32', '32', 'رمادي',   '#7A7D82', 8, 1),
    ('30000000-0000-0000-0000-000000000122', 'STY-PNT-GRY-34', '34', 'رمادي',   '#7A7D82', 6, 2),
    ('30000000-0000-0000-0000-000000000123', 'STY-BPK-BLK',   NULL, 'أسود',     '#1C1C1C', 15, 1),
    ('30000000-0000-0000-0000-000000000124', 'STY-KGD-FLR-5', '5Y', 'وردي',     '#E7B7BE', 9, 1),
    ('30000000-0000-0000-0000-000000000125', 'STY-WAT-STL',   NULL, 'فضي',      '#B8BCC2', 6, 1),
    ('30000000-0000-0000-0000-000000000131', 'LUN-GWN-EMR-S', 'S',  'زمردي',    '#1F5E4A', 3, 1),
    ('30000000-0000-0000-0000-000000000131', 'LUN-GWN-EMR-M', 'M',  'زمردي',    '#1F5E4A', 3, 2),
    ('30000000-0000-0000-0000-000000000132', 'LUN-BRC-CRY',   NULL, 'فضي',      '#D6D8DC', 20, 1),
    ('30000000-0000-0000-0000-000000000133', 'LUN-PRF-OUD',   NULL, 'عنبري',    '#9A5B2E', 25, 1),
    ('30000000-0000-0000-0000-000000000141', 'CHC-BLK-HEL-38', '38', 'أسود',    '#151515', 5, 1),
    ('30000000-0000-0000-0000-000000000141', 'CHC-BLK-HEL-39', '39', 'أسود',    '#151515', 4, 2),
    ('30000000-0000-0000-0000-000000000142', 'CHC-WAL-BLS',   NULL, 'وردي',     '#E4B9B0', 16, 1),
    ('30000000-0000-0000-0000-000000000143', 'CHC-SUN-TRT',   NULL, 'صدفي',     '#6B4A2E', 12, 1)
  ) AS x(product_id, sku, size, color_name, color_hex, stock, pos);

COMMIT;
