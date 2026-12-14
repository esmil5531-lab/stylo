/**
 * Order pieces with their photo (migration 0029):
 * 1. «صورة اللون»: a product photo can be tagged with one of the product's colours (unknown
 *    colours are dropped; an older back office that sends no tags keeps them).
 * 2. The driver's card and the store's order page get, for each piece, the photo of the ordered
 *    colour, else the main photo (800 px + full size); none when the product has no photo.
 * 3. «الخريطة»: the driver gets the store's exact pin when Stylo set one.
 * 4. The customer's order page: each piece's photo + the simple route map (store → address).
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
const OPS = '00000000-0000-0000-0000-000000000006';
const CHIC_OWNER = '00000000-0000-0000-0000-000000000024';
const SALEM = '00000000-0000-0000-0000-000000000013';
const CHIC = '10000000-0000-0000-0000-000000000006';
const MAIN = 'https://images.unsplash.com/photo-main-piece?w=1600&q=80';
const OTHER = 'https://images.unsplash.com/photo-other-piece?w=1600&q=80';

let pool: Pool;
let app: FastifyInstance;
let orderId = '';
let productId = '';
let colour = '';

const as = (user: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-user-id': user }, ...(payload === undefined ? {} : { payload: payload as object }) });

const w = (url: string, width: number) => url.replace('w=1600', `w=${width}`);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function saveProduct(images: string[], imageColors?: Record<string, string | null>): Promise<any> {
  const p = (await as(CHIC_OWNER, 'GET', `/v1/admin/products/${productId}`)).json();
  const body = {
    categoryId: p.categoryId ?? null,
    nameAr: p.nameAr,
    basePrice: p.basePrice,
    status: p.status,
    images,
    ...(imageColors === undefined ? {} : { imageColors }),
    variants: p.variants.map((v: Record<string, unknown>) => ({
      id: v.id,
      size: v.size,
      colorName: v.colorName,
      colorHex: v.colorHex,
      sku: v.sku,
      price: v.price,
      stock: v.stock,
    })),
  };
  const res = await as(CHIC_OWNER, 'PUT', `/v1/admin/products/${productId}`, body);
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}

async function driverPiece() {
  const res = await as(SALEM, 'GET', '/v1/driver/orders');
  assert.equal(res.statusCode, 200, res.body);
  const order = res.json().active.find((o: { id: string }) => o.id === orderId);
  assert.ok(order, 'the assigned order is in driver mode');
  return order;
}

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  const { rows } = await pool.query(
    `SELECT o.id, v.product_id, oi.color_name_ar
       FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN product_variants v ON v.id = oi.variant_id
      WHERE o.store_id = $1 AND o.status = 'confirmed' AND o.driver_id IS NULL AND oi.color_name_ar IS NOT NULL
      LIMIT 1`,
    [CHIC],
  );
  assert.ok(rows[0], 'seed has a confirmed Chic order with a coloured piece');
  orderId = rows[0].id;
  productId = rows[0].product_id;
  colour = rows[0].color_name_ar;
  app = await buildApp({
    pool,
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, AUTH_DEV_HEADER: 'true' }),
    logger: false,
  });
  assert.equal((await as(OPS, 'POST', `/v1/admin/orders/${orderId}/driver`, { driverId: SALEM })).statusCode, 200);
});

after(async () => {
  await app.close();
  await pool.end();
});

describe('order pieces with the photo of the ordered colour', () => {
  it('tags a photo with one of the product colours; unknown colours are dropped; no tags sent = kept', async () => {
    const saved = await saveProduct([MAIN, OTHER], { [OTHER]: colour, [MAIN]: 'لون غير موجود' });
    assert.deepEqual(saved.imageColors, { [OTHER]: colour });
    const again = await saveProduct([OTHER, MAIN]);
    assert.deepEqual(again.images, [OTHER, MAIN]);
    assert.deepEqual(again.imageColors, { [OTHER]: colour });
    await saveProduct([MAIN, OTHER]);
  });

  it('the driver and the store see the photo of the ordered colour (whole size + 800 px)', async () => {
    const order = await driverPiece();
    const piece = order.items[0];
    assert.equal(piece.color, colour);
    assert.equal(piece.imageUrl, w(OTHER, 800));
    assert.equal(piece.imageFullUrl, OTHER);
    assert.equal(typeof piece.quantity, 'number');

    const store = await as(CHIC_OWNER, 'GET', `/v1/admin/orders/${orderId}`);
    assert.equal(store.statusCode, 200);
    const line = store.json().items[0];
    assert.equal(line.imageUrl, w(OTHER, 800));
    assert.equal(line.imageFullUrl, OTHER);
    assert.equal(line.colorName, colour);
  });

  it('falls back to the main photo, then to the photo kept at the order, and to none without any', async () => {
    await saveProduct([MAIN, OTHER], {});
    assert.equal((await driverPiece()).items[0].imageUrl, w(MAIN, 800));
    // All photos removed: the snapshot taken at the order (migration 0033) still shows the piece.
    const SNAP = 'https://images.unsplash.com/photo-snapshot-piece?w=1600&q=80';
    await pool.query(`UPDATE order_items SET image_url = $2 WHERE order_id = $1`, [orderId, SNAP]);
    await saveProduct([], {});
    assert.equal((await driverPiece()).items[0].imageUrl, w(SNAP, 800));
    await pool.query(`UPDATE order_items SET image_url = NULL WHERE order_id = $1`, [orderId]);
    assert.equal((await driverPiece()).items[0].imageUrl, null);
    const store = (await as(CHIC_OWNER, 'GET', `/v1/admin/orders/${orderId}`)).json();
    assert.equal(store.items[0].imageUrl, null);
  });

  it('«الخريطة»: the store pin when Stylo set one, else nothing (the app uses the address)', async () => {
    assert.equal((await driverPiece()).pickup.lat, null);
    await pool.query(`UPDATE stores SET lat = 32.8872, lng = 13.1913 WHERE id = $1`, [CHIC]);
    const order = await driverPiece();
    assert.equal(order.pickup.lat, 32.8872);
    assert.equal(order.pickup.lng, 13.1913);
  });

  it('the customer sees each piece with its photo and a simple route (store pin → address district)', async () => {
    await saveProduct([MAIN], {});
    const { rows } = await pool.query(`SELECT customer_id FROM orders WHERE id = $1`, [orderId]);
    const res = await as(rows[0].customer_id, 'GET', `/v1/orders/${orderId}`);
    assert.equal(res.statusCode, 200, res.body);
    const order = res.json();
    assert.equal(order.items[0].imageUrl, w(MAIN, 800));
    assert.ok(order.route, 'the order can be placed on the map');
    assert.deepEqual([order.route.store.lat, order.route.store.lng], [32.887, 13.191]);
    assert.equal(typeof order.route.home.lat, 'number');
    assert.equal(typeof order.route.home.lng, 'number');
    // Only an illustration: no driver position is ever sent to the customer.
    assert.equal(order.route.driver, undefined);
  });
});
