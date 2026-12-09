/**
 * «إدارة العمليات»: the live operations screen (map points, stages, delays, drivers with custody
 * and position), store pins, the driver app's position updates, and the launch reset tool — which
 * only ever shows its plan through the API and runs only with the exact confirmation phrase.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { placeOnMap } from '../src/lib/geo.js';
import { LAUNCH_RESET_PHRASE, planLaunchReset, runLaunchReset } from '../src/lib/launch-reset.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const GM = '00000000-0000-0000-0000-000000000001';
const OPS = '00000000-0000-0000-0000-000000000006';
const SUPPORT = '00000000-0000-0000-0000-000000000007';
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';
const CUSTOMER = '00000000-0000-0000-0000-000000000004';
const DRIVER = '00000000-0000-0000-0000-000000000011';
const DRIVER_2 = '00000000-0000-0000-0000-000000000013';

let pool: Pool;
let app: FastifyInstance;

const as = (user: string, method: 'GET' | 'PUT' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-user-id': user }, ...(payload === undefined ? {} : { payload: payload as object }) });
const ops = async (user = OPS) => {
  const res = await as(user, 'GET', '/v1/admin/operations');
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
};

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  // The owner's general manager, as seed.ts re-applies it after the dev seed.
  const owner = files.find((f) => f.startsWith('0018_'))!;
  await pool.query(await readFile(`${ROOT}migrations/${owner}`, 'utf8'));
  app = await buildApp({
    pool,
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, AUTH_DEV_HEADER: 'true' }),
    logger: false,
  });
  await pool.query(`UPDATE orders SET placed_at = now() - interval '2 minutes' WHERE status = 'pending'`);
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('operations screen', () => {
  it('only the general manager and operations staff open it', async () => {
    assert.equal((await as(GM, 'GET', '/v1/admin/operations')).statusCode, 200);
    assert.equal((await as(OPS, 'GET', '/v1/admin/operations')).statusCode, 200);
    for (const user of [SUPPORT, LAURA_OWNER, CUSTOMER]) {
      assert.equal((await as(user, 'GET', '/v1/admin/operations')).statusCode, 403, user);
    }
    assert.equal((await app.inject('/v1/admin/operations')).statusCode, 401);
  });

  it('groups live orders by stage, with counts matching the database', async () => {
    const o = await ops();
    const db = (
      await pool.query(`SELECT
        count(*) FILTER (WHERE status = 'pending')::int AS new,
        count(*) FILTER (WHERE status IN ('confirmed','processing') AND driver_id IS NOT NULL)::int AS preparing,
        count(*) FILTER (WHERE status IN ('confirmed','processing') AND driver_id IS NULL)::int AS awaiting,
        count(*) FILTER (WHERE status = 'shipped')::int AS delivering FROM orders`)
    ).rows[0];
    assert.equal(o.counts.new.count, db.new);
    assert.equal(o.counts.preparing.count, db.preparing);
    assert.equal(o.counts.awaiting_driver.count, db.awaiting);
    assert.equal(o.counts.delivering.count, db.delivering);
    assert.deepEqual(o.sla, { pendingMinutes: 15, assignMinutes: 20, deliveryMinutes: 90, driverLocationStaleMinutes: 15 });
    for (const order of o.orders) {
      assert.ok(order.store.name && order.customer.name, 'store + customer shown');
      if (order.address.city === 'طرابلس') assert.ok(order.location?.approx, 'Tripoli orders are on the map (approx.)');
    }
  });

  it('flags late orders with a clear reason', async () => {
    const pending = (await pool.query(`SELECT id FROM orders WHERE status = 'pending' LIMIT 1`)).rows[0].id;
    await pool.query(`UPDATE orders SET placed_at = now() - interval '40 minutes' WHERE id = $1`, [pending]);
    await pool.query(`UPDATE order_status_history SET changed_at = now() - interval '40 minutes' WHERE order_id = $1`, [pending]);
    const shipped = (await pool.query(`SELECT id FROM orders WHERE status = 'shipped' LIMIT 1`)).rows[0]?.id;
    if (shipped) {
      await pool.query(
        `UPDATE order_status_history SET changed_at = now() - interval '2 hours' WHERE order_id = $1 AND to_status = 'shipped'`,
        [shipped],
      );
    }
    const o = await ops();
    const late = o.orders.find((x: { id: string }) => x.id === pending);
    assert.equal(late.late, true);
    assert.match(late.lateReason, /لم يؤكده المتجر منذ (39|40|41) دقيقة/);
    if (shipped) {
      const road = o.orders.find((x: { id: string }) => x.id === shipped);
      assert.equal(road.bucket, 'delivering');
      assert.match(road.lateReason, /في الطريق منذ/);
    }
    assert.ok(o.counts.new.late >= 1);
  });

  it('lists drivers with active orders and the cash in their custody', async () => {
    const o = await ops();
    const d = o.drivers.find((x: { id: string }) => x.id === DRIVER);
    const active = (
      await pool.query(`SELECT count(*)::int AS n FROM orders WHERE driver_id = $1 AND status IN ('confirmed','processing','shipped')`, [DRIVER])
    ).rows[0].n;
    assert.equal(d.activeOrders, active);
    const custody = (await as(GM, 'GET', '/v1/admin/custody')).json();
    const row = custody.items.find((x: { driver: { id: string } }) => x.driver.id === DRIVER);
    assert.equal(d.custody, row?.amount ?? 0);
    assert.equal(d.location, null, 'no position before the app sends one');
  });

  it('shows the served stores, placed by district until staff pin them', async () => {
    const o = await ops();
    assert.ok(o.stores.length > 0);
    assert.ok(o.stores.every((s: { location: { approx: boolean } | null }) => s.location?.approx), 'by district/city');
    const store = o.stores[0];
    assert.equal((await as(OPS, 'PUT', `/v1/admin/stores/${store.id}/location`, { location: { lat: 48.8, lng: 2.3 } })).statusCode, 400);
    assert.equal((await as(SUPPORT, 'PUT', `/v1/admin/stores/${store.id}/location`, { location: { lat: 32.88, lng: 13.19 } })).statusCode, 403);
    const res = await as(OPS, 'PUT', `/v1/admin/stores/${store.id}/location`, { location: { lat: 32.8811, lng: 13.1922 } });
    assert.equal(res.statusCode, 200, res.body);
    const pinned = (await ops()).stores.find((s: { id: string }) => s.id === store.id);
    assert.deepEqual(pinned.location, { lat: 32.8811, lng: 13.1922, approx: false });
  });

  it('district names map to Tripoli neighbourhoods (Arabic spelling variants)', () => {
    const a = placeOnMap({ city: 'طرابلس', district: 'حي الأندلس', seed: 'x' })!;
    const b = placeOnMap({ city: 'طرابلس', district: 'الاندلس', seed: 'x' })!;
    assert.ok(Math.abs(a.lat - 32.874) < 0.01 && Math.abs(a.lng - 13.116) < 0.01);
    assert.deepEqual(a, b);
    const unknown = placeOnMap({ city: 'طرابلس', district: 'مكان غير معروف', seed: 'y' })!;
    assert.ok(Math.abs(unknown.lat - 32.8872) < 0.01, 'falls back to the city centre');
    assert.equal(placeOnMap({ city: 'مدينة مجهولة', district: null, seed: 'z' }), null);
  });
});

describe('driver position', () => {
  it('the driver app sends its position; the map shows it, fresh', async () => {
    assert.equal((await as(DRIVER, 'PUT', '/v1/driver/me/location', { lat: 100, lng: 13 })).statusCode, 400);
    assert.equal((await as(CUSTOMER, 'PUT', '/v1/driver/me/location', { lat: 32.88, lng: 13.19 })).statusCode, 403);
    const res = await as(DRIVER, 'PUT', '/v1/driver/me/location', { lat: 32.8854, lng: 13.1801 });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json(), { saved: true });
    const d = (await ops()).drivers.find((x: { id: string }) => x.id === DRIVER);
    assert.equal(d.location.lat, 32.8854);
    assert.equal(d.location.stale, false);
  });

  it('an order action carries the position too', async () => {
    const order = (
      await pool.query(`SELECT id FROM orders WHERE driver_id = $1 AND status = 'processing' LIMIT 1`, [DRIVER])
    ).rows[0];
    if (!order) return; // seed without a ready order for this driver
    const res = await as(DRIVER, 'POST', `/v1/driver/orders/${order.id}/picked-up`, { location: { lat: 32.871, lng: 13.185 } });
    assert.equal(res.statusCode, 200, res.body);
    const d = (await ops()).drivers.find((x: { id: string }) => x.id === DRIVER);
    assert.equal(d.location.lat, 32.871);
  });

  it('is never stored while the driver is offline', async () => {
    await pool.query(`UPDATE drivers SET status = 'offline' WHERE user_id = $1`, [DRIVER_2]);
    const res = await as(DRIVER_2, 'PUT', '/v1/driver/me/location', { lat: 32.86, lng: 13.2 });
    assert.deepEqual(res.json(), { saved: false });
    const row = (await pool.query(`SELECT last_lat FROM drivers WHERE user_id = $1`, [DRIVER_2])).rows[0];
    assert.equal(row.last_lat, null);
  });
});

describe('launch reset (prepared, not run)', () => {
  it('the API only shows the plan, to the general manager', async () => {
    const before = (await pool.query(`SELECT count(*)::int AS n FROM orders`)).rows[0].n;
    assert.equal((await as(OPS, 'GET', '/v1/admin/launch-reset')).statusCode, 403);
    const res = await as(GM, 'GET', '/v1/admin/launch-reset');
    assert.equal(res.statusCode, 200, res.body);
    const body = res.json();
    assert.equal(body.executed, false);
    assert.equal(body.plan.orders, before);
    assert.match(body.command, new RegExp(LAUNCH_RESET_PHRASE));
    assert.equal((await as(GM, 'POST', '/v1/admin/launch-reset')).statusCode, 404, 'no way to run it from the web');
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM orders`)).rows[0].n, before, 'nothing erased');
  });

  it('refuses without the exact confirmation phrase', async () => {
    const before = await planLaunchReset(pool);
    await assert.rejects(runLaunchReset(pool, { confirm: 'yes' }), /confirmation phrase/);
    assert.deepEqual(await planLaunchReset(pool), before);
  });

  it('with the phrase: erases the activity, restarts the numbers, keeps the catalogue and the owner', async () => {
    const categories = (await pool.query(`SELECT count(*)::int AS n FROM categories`)).rows[0].n;
    const stores = (await pool.query(`SELECT count(*)::int AS n FROM stores`)).rows[0].n;
    // settle nothing: the reset reports open custody but still runs (the CLI warns before).
    await runLaunchReset(pool, { confirm: LAUNCH_RESET_PHRASE });
    const after = await planLaunchReset(pool);
    assert.equal(after.orders, 0);
    assert.equal(after.customers, 0);
    assert.equal(after.guests, 0);
    assert.equal(after.reviews, 0);
    assert.equal(after.openCustody, 0);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM categories`)).rows[0].n, categories);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM stores`)).rows[0].n, stores, 'stores kept without --demo-catalog');
    const owner = await pool.query(`SELECT 1 FROM staff_members sm JOIN users u ON u.id = sm.user_id
                                     WHERE u.phone = '+218913699762' AND sm.role_key = 'super_admin'`);
    assert.equal(owner.rowCount, 1);
    const seq = (await pool.query(`SELECT last_value, is_called FROM ${(await pool.query(`SELECT pg_get_serial_sequence('orders','order_number') AS s`)).rows[0].s}`)).rows[0];
    assert.deepEqual([Number(seq.last_value), seq.is_called], [100001, false]);

    await runLaunchReset(pool, { confirm: LAUNCH_RESET_PHRASE, demoCatalog: true, demoPeople: true });
    const end = await planLaunchReset(pool);
    assert.equal(end.demoStores, 0);
    assert.equal(end.demoProducts, 0);
    assert.equal(end.demoPeople, 0);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM categories`)).rows[0].n, categories);
    assert.equal((await pool.query(`SELECT 1 FROM users WHERE phone = '+218913699762'`)).rowCount, 1);
  });
});

describe('operations: readable delays', () => {
  it('shows minutes, hours or days', async () => {
    const { arabicDuration } = await import('../src/modules/admin/operations.admin.js');
    assert.equal(arabicDuration(25), '25 دقيقة');
    assert.equal(arabicDuration(60), '1 ساعة');
    assert.equal(arabicDuration(190), '3 ساعات و10 دقيقة');
    assert.equal(arabicDuration(3 * 1440), '3 يوم');
  });
});
