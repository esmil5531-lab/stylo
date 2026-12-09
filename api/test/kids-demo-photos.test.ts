/**
 * Migration 0025: the kids' demo pieces swap their drawn pictures for real (Unsplash) photos; demo text and
 * colours follow the photo only while they still hold the seeded values; a store's own uploads/edits stay.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import { createPool, type Pool } from '../src/db.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const KIDS = `${ROOT}migrations/0025_kids_demo_photos.sql`;
const SLUGS = [
  'junior-white-sneakers', 'school-backpack', 'kids-cap', 'junior-digital-watch',
  'girls-sandals', 'girls-hair-clips', 'boys-print-tshirt',
];
let pool: Pool;

const imagesOf = async (slug: string) =>
  (
    await pool.query<{ url: string }>(
      `SELECT i.url FROM product_images i JOIN products p ON p.id = i.product_id WHERE p.slug = $1 ORDER BY i.sort_order`,
      [slug],
    )
  ).rows.map((r) => r.url);

const product = async (slug: string) =>
  (
    await pool.query<{ name_ar: string; description_ar: string; colors: string[] }>(
      `SELECT p.name_ar, p.description_ar,
              array_agg(v.color_name_ar || ' ' || v.color_hex ORDER BY v.position) AS colors
         FROM products p JOIN product_variants v ON v.product_id = p.id
        WHERE p.slug = $1 GROUP BY p.id`,
      [slug],
    )
  ).rows[0]!;

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/demo_tripoli.sql`, 'utf8'));
  // A database seeded before this change: the old demo text/colours and drawn pictures.
  await pool.query(`UPDATE products SET name_ar = 'تيشيرت ولادي مطبوع', description_ar = 'تيشيرت قطن للأولاد بطبعة مرحة.'
                     WHERE slug = 'boys-print-tshirt'`);
  await pool.query(`UPDATE product_variants SET color_name_ar = 'أصفر', color_hex = '#E8C547'
                     WHERE sku LIKE 'STY-BTS-YEL-%'`);
  await pool.query(`UPDATE product_variants SET color_name_ar = 'أحمر', color_hex = '#B23A3A' WHERE sku = 'STY-KCP-RED'`);
  // …but the store already renamed its watch and changed the backpack colour: kept.
  await pool.query(`UPDATE products SET name_ar = 'ساعة أطفال من المتجر' WHERE slug = 'junior-digital-watch'`);
  await pool.query(`UPDATE product_variants SET color_name_ar = 'أزرق سماوي', color_hex = '#5AA9E6' WHERE sku = 'STY-KBP-NVY'`);
  for (const slug of SLUGS) {
    await pool.query(
      `INSERT INTO product_images (product_id, url, sort_order)
       SELECT id, '/uploads/product/demo/' || slug || '-' || n || '-1600.webp', n - 1
         FROM products, generate_series(1, 2) n WHERE slug = $1`,
      [slug],
    );
  }
  // The store uploaded its own photo for the cap.
  await pool.query(`DELETE FROM product_images WHERE product_id = (SELECT id FROM products WHERE slug = 'kids-cap')`);
  await pool.query(`INSERT INTO product_images (product_id, url, sort_order)
    SELECT id, '/uploads/product/2026/12/cap-1600.webp', 0 FROM products WHERE slug = 'kids-cap'`);
  await pool.query(await readFile(KIDS, 'utf8'));
});

after(async () => {
  await pool?.end();
});

describe('real photos for the kids’ demo pieces (migration 0025)', () => {
  it('replaces every drawn picture with Unsplash photos', async () => {
    for (const slug of SLUGS.filter((s) => s !== 'kids-cap')) {
      const urls = await imagesOf(slug);
      assert.ok(urls.length >= 1, slug);
      for (const u of urls) assert.match(u, /^https:\/\/images\.unsplash\.com\/photo-[\w-]+\?.*w=1600/, slug);
    }
    const left = await pool.query(`SELECT count(*)::int AS n FROM product_images WHERE url LIKE '%/product/demo/%'`);
    assert.equal(left.rows[0].n, 0);
  });

  it("never replaces a store's own upload", async () => {
    assert.deepEqual(await imagesOf('kids-cap'), ['/uploads/product/2026/12/cap-1600.webp']);
  });

  it('aligns untouched demo text and colours with the photo', async () => {
    const tee = await product('boys-print-tshirt');
    assert.equal(tee.name_ar, 'تيشيرت ولادي قطني');
    assert.equal(tee.description_ar, 'تيشيرت قطن ناعم للأولاد بقصة مريحة.');
    assert.deepEqual(tee.colors, ['أخضر فاتح #CFE3D2', 'أخضر فاتح #CFE3D2']);
    assert.deepEqual((await product('kids-cap')).colors, ['أصفر #E0A526']);
  });

  it("keeps what the store edited", async () => {
    assert.equal((await product('junior-digital-watch')).name_ar, 'ساعة أطفال من المتجر');
    assert.deepEqual((await product('school-backpack')).colors, ['أزرق سماوي #5AA9E6']);
  });

  it('is safe to run again', async () => {
    const before = (await pool.query('SELECT count(*)::int AS n FROM product_images')).rows[0].n;
    await pool.query(await readFile(KIDS, 'utf8'));
    const again = (await pool.query('SELECT count(*)::int AS n FROM product_images')).rows[0].n;
    assert.equal(again, before);
  });
});
