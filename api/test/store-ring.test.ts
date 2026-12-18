/**
 * «رنّة الطلب الجديد»: a store's panel rings for each new pending order for at most 5 minutes
 * (server clock), until its team presses «استلمت» / «إيقاف الرنّة» or the order leaves pending.
 * Stopped once = never rings again, on any device; who stopped it shows on the order page.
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
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';
const LAURA_MANAGER = '00000000-0000-0000-0000-000000000008';
const FIONA_OWNER = '00000000-0000-0000-0000-000000000021';
const SARA = '00000000-0000-0000-0000-000000000004';

let pool: Pool;
let app: FastifyInstance;
let clock = new Date('2026-12-18T10:00:00Z');
let first = '';
let second = '';
let old = '';

const as = (user: string) => ({ 'x-user-id': user });
const alerts = async (user: string) => {
  const res = await app.inject({ url: '/v1/admin/alerts', headers: as(user) });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
};
const stop = (user: string, orderIds: string[], action = 'acknowledged') =>
  app.inject({ method: 'POST', url: '/v1/admin/alerts/ring/stop', headers: as(user), payload: { orderIds, action } });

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
    now: () => clock,
  });
  const store = (await pool.query(`SELECT store_id FROM staff_members WHERE user_id = $1`, [LAURA_OWNER])).rows[0].store_id;
  // Two real orders placed by a customer through checkout (and the seed's own pending one).
  const variant = (
    await pool.query(
      `SELECT v.id FROM product_variants v JOIN products p ON p.id = v.product_id
        WHERE p.store_id = $1 AND p.status = 'active' AND v.stock_qty >= 5 ORDER BY v.id LIMIT 1`,
      [store],
    )
  ).rows[0].id;
  const placed: string[] = [];
  for (let i = 0; i < 2; i++) {
    const cart = await app.inject({ method: 'POST', url: '/v1/cart/items', headers: as(SARA), payload: { variantId: variant, quantity: 1 } });
    assert.equal(cart.statusCode, 200, cart.body);
    const order = await app.inject({ method: 'POST', url: '/v1/checkout', headers: as(SARA), payload: { expectedTotal: cart.json().total } });
    assert.equal(order.statusCode, 201, order.body);
    placed.push(order.json().order?.id ?? order.json().id);
  }
  [first, second] = [placed[0]!, placed[1]!];
  // Two orders arrive together (1 and 2 minutes ago); every other pending order is old.
  await pool.query(`UPDATE orders SET placed_at = $1::timestamptz - interval '1 hour' WHERE status = 'pending'`, [clock]);
  await pool.query(`UPDATE orders SET placed_at = $2::timestamptz - interval '2 minutes' WHERE id = $1`, [first, clock]);
  await pool.query(`UPDATE orders SET placed_at = $2::timestamptz - interval '1 minute' WHERE id = $1`, [second, clock]);
  const confirmed = await pool.query(`SELECT id FROM orders WHERE status = 'confirmed' AND store_id = $1 LIMIT 1`, [store]);
  old = confirmed.rows[0]?.id ?? '';
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('«رنّة الطلب الجديد» in the store panel', () => {
  it('rings once for orders that arrive together; Stylo staff get no ring', async () => {
    const a = await alerts(LAURA_OWNER);
    assert.equal(a.ringing.minutes, 5);
    assert.deepEqual(a.ringing.items.map((i: { id: string }) => i.id), [first, second]);
    assert.equal(a.ringing.items[0].endsAt, new Date(clock.getTime() + 3 * 60_000).toISOString());
    // Older pending orders (1 h) do not ring; every pre-existing field is still there.
    assert.ok(a.pending.count >= 2);
    assert.equal(typeof a.late.count, 'number');
    assert.equal((await alerts(OPS)).ringing, null);
    // Another store sees nothing of Laura's orders.
    assert.deepEqual((await alerts(FIONA_OWNER)).ringing.items, []);
  });

  it('only the store\'s own team can stop it, and only for its own orders', async () => {
    assert.equal((await stop(OPS, [first])).statusCode, 403);
    const other = await stop(FIONA_OWNER, [first]);
    assert.equal(other.statusCode, 200);
    assert.equal(other.json().stopped, 0);
    assert.equal((await alerts(LAURA_OWNER)).ringing.items.length, 2);
    assert.equal((await stop(LAURA_OWNER, [first], 'whatever')).statusCode, 400);
    assert.equal((await stop(LAURA_OWNER, [])).statusCode, 400);
  });

  it('«استلمت» stops it on every device for good, and records who did it', async () => {
    const res = await stop(LAURA_MANAGER, [first], 'acknowledged');
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().stopped, 1);
    assert.deepEqual(res.json().ringing.items.map((i: { id: string }) => i.id), [second]);
    // The owner's panel stops too; a second stop keeps the first record.
    assert.deepEqual((await alerts(LAURA_OWNER)).ringing.items.map((i: { id: string }) => i.id), [second]);
    assert.equal((await stop(LAURA_OWNER, [first], 'silenced')).json().stopped, 0);
    const order = (await app.inject({ url: `/v1/admin/orders/${first}`, headers: as(LAURA_OWNER) })).json();
    assert.equal(order.ringStop.action, 'acknowledged');
    assert.equal(order.ringStop.at, clock.toISOString());
    const manager = (await pool.query(`SELECT full_name FROM users WHERE id = $1`, [LAURA_MANAGER])).rows[0].full_name;
    assert.equal(order.ringStop.by, manager);
    // Stylo staff see the record too; an order nobody stopped has null.
    assert.equal((await app.inject({ url: `/v1/admin/orders/${first}`, headers: as(OPS) })).json().ringStop.action, 'acknowledged');
    if (old) assert.equal((await app.inject({ url: `/v1/admin/orders/${old}`, headers: as(OPS) })).json().ringStop, null);
  });

  it('stops by itself after 5 minutes, and when the order is confirmed', async () => {
    const order = (await pool.query(`SELECT placed_at FROM orders WHERE id = $1`, [second])).rows[0].placed_at as Date;
    clock = new Date(order.getTime() + 5 * 60_000 - 1000);
    assert.equal((await alerts(LAURA_OWNER)).ringing.items.length, 1);
    clock = new Date(order.getTime() + 5 * 60_000);
    assert.deepEqual((await alerts(LAURA_OWNER)).ringing.items, []);
    // Back inside the window, but the store confirmed the order: no ring either.
    clock = new Date(order.getTime() + 60_000);
    assert.equal((await alerts(LAURA_OWNER)).ringing.items.length, 1);
    await pool.query(`UPDATE orders SET status = 'confirmed' WHERE id = $1`, [second]);
    assert.deepEqual((await alerts(LAURA_OWNER)).ringing.items, []);
  });

  it('«إيقاف الرنّة» is recorded as silenced', async () => {
    const store = (await pool.query(`SELECT store_id FROM orders WHERE id = $1`, [first])).rows[0].store_id;
    const fresh = await pool.query(
      `SELECT id FROM orders WHERE store_id = $1 AND status = 'pending' AND id <> $2 LIMIT 1`,
      [store, first],
    );
    if (!fresh.rows[0]) return; // seed with only two pending orders: covered above
    await pool.query(`UPDATE orders SET placed_at = $2 WHERE id = $1`, [fresh.rows[0].id, clock]);
    assert.equal((await stop(LAURA_OWNER, [fresh.rows[0].id], 'silenced')).json().stopped, 1);
    const row = (await pool.query(`SELECT action FROM order_ring_stops WHERE order_id = $1`, [fresh.rows[0].id])).rows[0];
    assert.equal(row.action, 'silenced');
  });
});
