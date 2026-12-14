/**
 * Store stars from product reviews (migration 0034) + detailed daily/weekly reports.
 * 1. A review moves the product's AND the store's stars; hiding it moves both back.
 * 2. GET /v1/stores/:slug/reviews: summary + latest reviews with the piece reviewed.
 * 3. Reports: daily rows carry delivered/cancelled/fees/returns, weekly rows (Saturday weeks) add up
 *    to the daily ones, drivers only for Stylo staff, no commission for anyone but finance.view.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { groupWeeks, weekStart } from '../src/modules/admin/reports.admin.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const ADMIN = '00000000-0000-0000-0000-000000000001';
const OPS = '00000000-0000-0000-0000-000000000006';
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';

let pool: Pool;
let app: FastifyInstance;

const as = (user: string, method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-user-id': user }, ...(payload === undefined ? {} : { payload: payload as object }) });

function* keys(v: unknown): Generator<string> {
  if (Array.isArray(v)) for (const x of v) yield* keys(x);
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      yield k;
      yield* keys(x);
    }
}
const hasCommission = (v: unknown) => [...keys(v)].some((k) => /commission|styloRevenue/i.test(k));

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
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('store stars from its products’ reviews', () => {
  it('a review moves the product and the store; hiding it moves both back', async () => {
    const { rows } = await pool.query(
      `SELECT o.customer_id, v.product_id, s.id AS store_id, s.slug
         FROM orders o JOIN stores s ON s.id = o.store_id AND s.status = 'active'
         JOIN service_cities c ON c.city = s.city
         JOIN order_items oi ON oi.order_id = o.id JOIN product_variants v ON v.id = oi.variant_id
         JOIN products p ON p.id = v.product_id AND p.status = 'active'
        WHERE o.status = 'delivered'
        ORDER BY o.order_number LIMIT 1`,
    );
    assert.ok(rows[0], 'seed has a delivered piece in a served store');
    const { customer_id: customer, product_id: product, store_id: storeId, slug } = rows[0];
    // Start from a clean slate for this store.
    await pool.query(`DELETE FROM reviews r USING products p WHERE p.id = r.product_id AND p.store_id = $1`, [storeId]);
    await pool.query(`UPDATE stores SET rating_avg = 0, rating_count = 0 WHERE id = $1`, [storeId]);

    const put = await as(customer, 'PUT', `/v1/products/${product}/reviews/mine`, { rating: 4, body: 'جودة ممتازة' });
    assert.equal(put.statusCode, 200, put.body);
    const store = (await pool.query(`SELECT rating_avg, rating_count FROM stores WHERE id = $1`, [storeId])).rows[0];
    assert.equal(Number(store.rating_avg), 4);
    assert.equal(store.rating_count, 1);

    const pub = (await app.inject({ method: 'GET', url: `/v1/stores/${slug}` })).json();
    assert.equal(pub.rating, 4);
    assert.equal(pub.ratingCount, 1);

    const list = await app.inject({ method: 'GET', url: `/v1/stores/${slug}/reviews` });
    assert.equal(list.statusCode, 200);
    const body = list.json();
    assert.equal(body.summary.count, 1);
    assert.equal(body.summary.average, 4);
    assert.equal(body.summary.distribution['4'], 1);
    assert.equal(body.items[0].product.id, product);
    assert.equal(body.items[0].body, 'جودة ممتازة');
    assert.equal(JSON.stringify(body).includes('+218'), false, 'never the phone');

    const reviewId = body.items[0].id;
    const hide = await as(ADMIN, 'POST', `/v1/admin/reviews/${reviewId}/visibility`, { hidden: true });
    assert.ok(hide.statusCode < 300, hide.body);
    const back = (await pool.query(`SELECT rating_avg, rating_count FROM stores WHERE id = $1`, [storeId])).rows[0];
    assert.equal(back.rating_count, 0);
    assert.equal(Number(back.rating_avg), 0);
  });

  it('unknown store → 404', async () => {
    assert.equal((await app.inject({ method: 'GET', url: '/v1/stores/no-such-store/reviews' })).statusCode, 404);
  });
});

describe('detailed reports', () => {
  it('weeks start on Saturday and add up to the days', () => {
    assert.equal(weekStart('2026-12-12'), '2026-12-12'); // Saturday
    assert.equal(weekStart('2026-12-18'), '2026-12-12'); // Friday
    assert.equal(weekStart('2026-12-19'), '2026-12-19');
    const day = (d: string, n: number) => ({
      day: d, orders: n, delivered: n, cancelled: 0, sales: n * 1000, commission: n * 100, deliveryFees: 0, returned: 0,
    });
    const weeks = groupWeeks([day('2026-12-11', 1), day('2026-12-12', 2), day('2026-12-14', 3)]);
    assert.equal(weeks.length, 2);
    assert.deepEqual([weeks[0]!.from, weeks[0]!.to, weeks[0]!.days], ['2026-12-11', '2026-12-11', 1]);
    assert.deepEqual([weeks[1]!.week, weeks[1]!.orders, weeks[1]!.sales, weeks[1]!.days], ['2026-12-12', 5, 5000, 2]);
  });

  it('daily + weekly + categories + cancellations + drivers for Stylo staff', async () => {
    const r = (await as(ADMIN, 'GET', '/v1/admin/reports?from=2026-01-01&to=2026-12-31')).json();
    assert.ok(r.daily.length > 300);
    const d0 = r.daily[0];
    for (const k of ['orders', 'delivered', 'cancelled', 'sales', 'commission', 'deliveryFees', 'returned']) assert.ok(k in d0, k);
    const sum = (rows: { sales: number }[]) => rows.reduce((a, x) => a + x.sales, 0);
    assert.equal(sum(r.weekly), sum(r.daily));
    assert.equal(r.weekly.reduce((a: number, w: { days: number }) => a + w.days, 0), r.daily.length);
    assert.ok(Array.isArray(r.byCategory));
    assert.ok(Array.isArray(r.cancellations));
    assert.ok(Array.isArray(r.byDriver));
    assert.ok(r.topProducts.length <= 10);
  });

  it('whole-year default range still works and a store gets no drivers, no commission', async () => {
    const owner = (await as(LAURA_OWNER, 'GET', '/v1/admin/reports')).json();
    assert.equal(owner.byDriver, null);
    assert.equal(hasCommission(owner), false);
    const ops = (await as(OPS, 'GET', '/v1/admin/reports')).json();
    assert.ok(Array.isArray(ops.byDriver));
    assert.equal(hasCommission(ops), false);
    assert.ok(ops.weekly.length >= 1);
  });
});
