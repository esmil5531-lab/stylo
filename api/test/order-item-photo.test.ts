/**
 * «صورة القطعة» always present (migration 0033):
 * 1. Every new order piece keeps its product and a snapshot of its photo (filled by the database).
 * 2. When the store deletes the ordered size/colour, the piece still shows the product's photo
 *    (customer, store, driver) — and the snapshot when the product has no photo left.
 * 3. Order lists carry the pieces' photos: the customer's «طلباتي», the back office / store
 *    orders list and the operations screen.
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
const SALEM = '00000000-0000-0000-0000-000000000013';
const PHOTO = 'https://images.unsplash.com/photo-order-item-test?w=1600&q=80';
const w = (url: string, width: number) => url.replace('w=1600', `w=${width}`);

let pool: Pool;
let app: FastifyInstance;
let orderId = '';
let customerId = '';
let storeOwner = '';
let productId = '';

const as = (user: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-user-id': user }, ...(payload === undefined ? {} : { payload: payload as object }) });

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  app = await buildApp({
    pool,
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, AUTH_DEV_HEADER: 'true' }),
    logger: false,
  });
  // A confirmed order of a served store, with one piece.
  const { rows } = await pool.query(
    `SELECT o.id, o.customer_id, s.owner_id, v.product_id
       FROM orders o JOIN stores s ON s.id = o.store_id
       JOIN order_items oi ON oi.order_id = o.id JOIN product_variants v ON v.id = oi.variant_id
      WHERE o.status = 'confirmed' AND o.driver_id IS NULL AND s.city = 'طرابلس'
        AND (SELECT count(*) FROM order_items x WHERE x.order_id = o.id) = 1
      LIMIT 1`,
  );
  assert.ok(rows[0], 'seed has a confirmed one-piece order');
  ({ id: orderId, customer_id: customerId, owner_id: storeOwner, product_id: productId } = rows[0]);
  await pool.query(`DELETE FROM product_images WHERE product_id = $1`, [productId]);
  await pool.query(`INSERT INTO product_images (product_id, url, sort_order) VALUES ($1, $2, 0)`, [productId, PHOTO]);
  assert.equal((await as(OPS, 'POST', `/v1/admin/orders/${orderId}/driver`, { driverId: SALEM })).statusCode, 200);
});

after(async () => {
  await app.close();
  await pool.end();
});

describe('the photo of an order piece is always there', () => {
  it('a new piece keeps its product and a snapshot of its photo', async () => {
    const { rows: v } = await pool.query(`SELECT id FROM product_variants WHERE product_id = $1 LIMIT 1`, [productId]);
    const { rows } = await pool.query(
      `INSERT INTO order_items (order_id, variant_id, product_name_ar, sku, unit_price, quantity)
       VALUES ($1, $2, 'قطعة اختبار', 'TST-1', 1000, 1) RETURNING product_id, image_url`,
      [orderId, v[0].id],
    );
    assert.equal(rows[0].product_id, productId);
    assert.equal(rows[0].image_url, PHOTO);
    await pool.query(`DELETE FROM order_items WHERE order_id = $1 AND sku = 'TST-1'`, [orderId]);
  });

  it('existing pieces were filled in by the migration', async () => {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM order_items WHERE variant_id IS NOT NULL AND product_id IS NULL`,
    );
    assert.equal(rows[0].n, 0);
  });

  it('order lists carry the photos: customer, store, Stylo staff, operations', async () => {
    const mine = await as(customerId, 'GET', '/v1/orders');
    assert.equal(mine.statusCode, 200, mine.body);
    assert.deepEqual(mine.json().items.find((o: { id: string }) => o.id === orderId).thumbs, [w(PHOTO, 320)]);

    for (const user of [storeOwner, OPS]) {
      const list = await as(user, 'GET', '/v1/admin/orders?limit=100');
      assert.equal(list.statusCode, 200, list.body);
      assert.deepEqual(list.json().items.find((o: { id: string }) => o.id === orderId).thumbs, [w(PHOTO, 320)]);
    }

    const ops = await as(OPS, 'GET', '/v1/admin/operations');
    assert.equal(ops.statusCode, 200, ops.body);
    assert.deepEqual(ops.json().orders.find((o: { id: string }) => o.id === orderId).thumbs, [w(PHOTO, 320)]);
  });

  it('the store deletes the ordered size/colour: every screen still shows the piece', async () => {
    const { rows } = await pool.query(`SELECT variant_id FROM order_items WHERE order_id = $1`, [orderId]);
    // Past orders keep their snapshot; the variant row may go (ON DELETE SET NULL).
    await pool.query(`DELETE FROM cart_items WHERE variant_id = $1`, [rows[0].variant_id]);
    await pool.query(`DELETE FROM product_variants WHERE id = $1`, [rows[0].variant_id]);
    const { rows: after } = await pool.query(`SELECT variant_id, product_id FROM order_items WHERE order_id = $1`, [orderId]);
    assert.equal(after[0].variant_id, null);
    assert.equal(after[0].product_id, productId);

    const customer = (await as(customerId, 'GET', `/v1/orders/${orderId}`)).json();
    assert.equal(customer.items[0].imageUrl, w(PHOTO, 800));
    const store = (await as(storeOwner, 'GET', `/v1/admin/orders/${orderId}`)).json();
    assert.equal(store.items[0].imageUrl, w(PHOTO, 800));
    const driver = (await as(SALEM, 'GET', '/v1/driver/orders')).json();
    assert.equal(driver.active.find((o: { id: string }) => o.id === orderId).items[0].imageUrl, w(PHOTO, 800));
  });

  it('the product has no photo left: the snapshot taken at the order is shown', async () => {
    await pool.query(`UPDATE order_items SET image_url = $2 WHERE order_id = $1`, [orderId, PHOTO]);
    await pool.query(`DELETE FROM product_images WHERE product_id = $1`, [productId]);
    const store = (await as(storeOwner, 'GET', `/v1/admin/orders/${orderId}`)).json();
    assert.equal(store.items[0].imageUrl, w(PHOTO, 800));
    const mine = (await as(customerId, 'GET', '/v1/orders')).json().items;
    assert.deepEqual(mine.find((o: { id: string }) => o.id === orderId).thumbs, [w(PHOTO, 320)]);
  });
});
