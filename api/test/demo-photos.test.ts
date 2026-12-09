/**
 * Migration 0020: the seeded demo products get real (Unsplash) photos, a store's own uploads are kept,
 * and product cards ask Unsplash for the 800 px size.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { mediaVariant } from '../src/lib/media.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const PHOTOS = `${ROOT}migrations/0020_demo_product_photos.sql`;
let pool: Pool;
let app: FastifyInstance;

const imagesOf = async (slug: string) =>
  (
    await pool.query<{ url: string }>(
      `SELECT i.url FROM product_images i JOIN products p ON p.id = i.product_id WHERE p.slug = $1 ORDER BY i.sort_order`,
      [slug],
    )
  ).rows.map((r) => r.url);

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/demo_tripoli.sql`, 'utf8'));
  // A store already uploaded its own photo for one demo product; another only has a drawn picture.
  await pool.query(`INSERT INTO product_images (product_id, url, sort_order)
    SELECT id, '/uploads/product/2026/12/own-1600.webp', 0 FROM products WHERE slug = 'black-abaya'`);
  await pool.query(`INSERT INTO product_images (product_id, url, sort_order)
    SELECT id, '/uploads/product/demo/white-sneakers-1-1600.webp', 0 FROM products WHERE slug = 'white-sneakers'`);
  await pool.query(await readFile(PHOTOS, 'utf8'));
  app = await buildApp({ pool, config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB }), logger: false });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('real demo photos (migration 0020)', () => {
  it('gives demo products Unsplash photos, replacing drawn pictures', async () => {
    const sneakers = await imagesOf('white-sneakers');
    assert.equal(sneakers.length, 1);
    assert.match(sneakers[0]!, /^https:\/\/images\.unsplash\.com\/photo-[\w-]+\?.*w=1600/);
    for (const slug of ['sand-open-abaya', 'navy-men-blazer', 'nude-lipstick-set', 'vitamin-c-serum', 'steel-men-watch']) {
      const urls = await imagesOf(slug);
      assert.ok(urls.length >= 1, slug);
      assert.ok(urls.every((u) => u.startsWith('https://images.unsplash.com/')), slug);
    }
  });

  it("never replaces a store's own upload", async () => {
    assert.deepEqual(await imagesOf('black-abaya'), ['/uploads/product/2026/12/own-1600.webp']);
  });

  it('is safe to run again', async () => {
    const before = (await pool.query('SELECT count(*)::int AS n FROM product_images')).rows[0].n;
    await pool.query(await readFile(PHOTOS, 'utf8'));
    const again = (await pool.query('SELECT count(*)::int AS n FROM product_images')).rows[0].n;
    assert.equal(again, before);
  });

  it('cards ask Unsplash for 800 px; other external links are unchanged', async () => {
    assert.equal(
      mediaVariant('https://images.unsplash.com/photo-1-a?auto=format&fit=crop&w=1600&q=80', 800),
      'https://images.unsplash.com/photo-1-a?auto=format&fit=crop&w=800&q=80',
    );
    assert.equal(mediaVariant('https://example.com/a.jpg?w=1600', 800), 'https://example.com/a.jpg?w=1600');
    const res = await app.inject({ url: '/v1/products?category=skincare' });
    assert.equal(res.statusCode, 200, res.body);
    const items = res.json().items as { slug?: string; imageUrl: string | null }[];
    assert.ok(items.length >= 4);
    assert.ok(items.every((p) => p.imageUrl?.includes('images.unsplash.com') && p.imageUrl.includes('w=800')), res.body);
  });
});
