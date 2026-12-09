/**
 * Migration 0021: «العناية بالشعر» is a main category with its sub-categories, the old «عطور وعناية ›
 * عناية بالشعر» is gone (its products moved), main categories get photos without replacing one chosen
 * in the back office, and the demo hair products get real photos.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const HAIR = `${ROOT}migrations/0021_hair_care_and_category_photos.sql`;
let pool: Pool;
let app: FastifyInstance;

interface Cat { slug: string; name: string; imageUrl: string | null; productCount: number; children: Cat[] }

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  // Everything before 0021, then a product filed under the old sub-category and a photo chosen by staff.
  for (const f of files.filter((x) => x < '0021')) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  await pool.query(`UPDATE products SET category_id = (SELECT id FROM categories WHERE slug = 'care-hair')
                     WHERE id = (SELECT id FROM products WHERE status = 'active' ORDER BY slug LIMIT 1)`);
  await pool.query(`UPDATE categories SET image_url = 'https://example.com/our-bags.jpg' WHERE slug = 'bags'`);
  // Banner buttons with the old feminine wording (0022) and one written in the back office.
  await pool.query(`INSERT INTO banners (title_ar, cta_ar, link, sort_order) VALUES
    ('قديم', 'تسوقي الآن', '/products?feed=offers', 8), ('خاص', 'شوف الجديد', '/categories', 9)`);
  for (const f of files.filter((x) => x >= '0021')) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/demo_tripoli.sql`, 'utf8'));
  await pool.query(await readFile(HAIR, 'utf8')); // as seed.ts does after the demo data
  app = await buildApp({ pool, config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB }), logger: false });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('hair care + category photos (migration 0021)', () => {
  it('makes «العناية بالشعر» a main category and removes the old sub-category', async () => {
    const { rows } = await pool.query<{ slug: string; parent: string | null }>(
      `SELECT c.slug, p.slug AS parent FROM categories c LEFT JOIN categories p ON p.id = c.parent_id
        WHERE c.slug LIKE 'haircare%' OR c.slug = 'care-hair' ORDER BY c.slug`,
    );
    assert.deepEqual(rows, [
      { slug: 'haircare', parent: null },
      { slug: 'haircare-masks', parent: 'haircare' },
      { slug: 'haircare-oils', parent: 'haircare' },
      { slug: 'haircare-shampoo', parent: 'haircare' },
      { slug: 'haircare-styling', parent: 'haircare' },
    ]);
    const main = await pool.query(`SELECT slug FROM categories WHERE parent_id IS NULL ORDER BY sort_order, slug`);
    assert.deepEqual(
      main.rows.map((r) => r.slug),
      ['women', 'men', 'kids', 'bags', 'shoes', 'accessories', 'watches', 'makeup', 'skincare', 'haircare', 'care'],
    );
  });

  it('shows hair care to customers with photos, keeping a photo chosen in the back office', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/categories' });
    assert.equal(res.statusCode, 200);
    const cats = (res.json() as { items: Cat[] }).items;
    const hair = cats.find((c) => c.slug === 'haircare');
    assert.ok(hair, 'haircare listed');
    assert.equal(hair.name, 'العناية بالشعر');
    assert.ok(hair.productCount >= 4, 'moved product + demo hair products');
    assert.ok(hair.children.some((c) => c.slug === 'haircare-shampoo'));
    assert.match(hair.imageUrl ?? '', /^https:\/\/images\.unsplash\.com\/photo-.*w=800/);
    assert.equal(cats.find((c) => c.slug === 'bags')?.imageUrl, 'https://example.com/our-bags.jpg');
    for (const c of cats) assert.ok(c.imageUrl, `${c.slug} has a photo`);
  });

  it('gives the demo hair products real photos', async () => {
    const { rows } = await pool.query<{ slug: string; n: number }>(
      `SELECT p.slug, count(i.*)::int AS n FROM products p
         LEFT JOIN product_images i ON i.product_id = p.id AND i.url LIKE 'https://images.unsplash.com/%'
        WHERE p.slug IN ('hydrating-shampoo', 'argan-hair-oil', 'scalp-massager-brush')
        GROUP BY p.slug ORDER BY p.slug`,
    );
    assert.deepEqual(rows.map((r) => [r.slug, r.n]), [
      ['argan-hair-oil', 1],
      ['hydrating-shampoo', 1],
      ['scalp-massager-brush', 2],
    ]);
  });
});

describe('neutral wording (migration 0022)', () => {
  it('rewrites only the old feminine banner buttons', async () => {
    const { rows } = await pool.query(`SELECT title_ar, cta_ar FROM banners WHERE title_ar IN ('قديم', 'خاص') ORDER BY sort_order`);
    assert.deepEqual(rows, [
      { title_ar: 'قديم', cta_ar: 'تسوّق الآن' },
      { title_ar: 'خاص', cta_ar: 'شوف الجديد' },
    ]);
  });
});
