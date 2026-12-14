/**
 * «موقع المتجر على خرائط قوقل»: Stylo staff (stores.write) and the store itself (store.profile, its
 * own store only) set the store's exact pin — typed, from the current position, or read from a pasted
 * Google Maps link (POST /admin/maps/locate, nothing saved there). The store list carries it with a
 * Google Maps link, and every driver order shows it as the pick-up point next to the customer's pin.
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
const ADMIN = '00000000-0000-0000-0000-000000000001';
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';
const SUPPORT = '00000000-0000-0000-0000-000000000007';
const DRIVER = '00000000-0000-0000-0000-000000000011';
const LAURA = '10000000-0000-0000-0000-000000000001';
const SHOP = { lat: 32.8872, lng: 13.1913 };
const SHORT = 'https://maps.app.goo.gl/StoreXyz';

let pool: Pool;
let app: FastifyInstance;

async function fakeFetch(url: string): Promise<Response> {
  if (url === SHORT) {
    return new Response(null, {
      status: 302,
      headers: { location: `https://www.google.com/maps/place/Laura/@${SHOP.lat},${SHOP.lng},17z` },
    });
  }
  throw new Error(`unexpected request to ${url}`);
}

const as = (user: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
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
    fetch: fakeFetch,
  });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('store location on Google Maps', () => {
  it('reads a pasted Google Maps link (short or full) without saving anything', async () => {
    const res = await as(LAURA_OWNER, 'POST', '/v1/admin/maps/locate', { link: SHORT });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().location, SHOP);
    const full = await as(ADMIN, 'POST', '/v1/admin/maps/locate', { link: `https://www.google.com/maps?q=${SHOP.lat},${SHOP.lng}` });
    assert.deepEqual(full.json().location, SHOP);
    assert.equal((await as(ADMIN, 'POST', '/v1/admin/maps/locate', { link: 'مرحبا' })).json().error.code, 'location_not_found');
    assert.equal((await as(ADMIN, 'POST', '/v1/admin/maps/locate', { link: '48.85,2.35' })).json().error.code, 'outside_libya');
    // Support can neither edit stores nor has a store of its own.
    assert.equal((await as(SUPPORT, 'POST', '/v1/admin/maps/locate', { link: SHORT })).statusCode, 403);
    const row = (await pool.query(`SELECT lat FROM stores WHERE id = $1`, [LAURA])).rows[0];
    assert.equal(row.lat, null);
  });

  it('the store sets its own location; the store page and the driver see it', async () => {
    const res = await as(LAURA_OWNER, 'PUT', '/v1/admin/my-store/location', { location: SHOP });
    assert.equal(res.statusCode, 200, res.body);
    assert.match(res.json().mapsUrl, /google\.com\/maps.*32\.8872,13\.1913/);
    const mine = (await as(LAURA_OWNER, 'GET', '/v1/admin/my-store')).json().store;
    assert.deepEqual(mine.location, SHOP);
    assert.match(mine.mapsUrl, /google\.com\/maps/);
    // Out of Libya is refused; support has no store.
    assert.equal((await as(LAURA_OWNER, 'PUT', '/v1/admin/my-store/location', { location: { lat: 48.8, lng: 2.3 } })).statusCode, 400);
    assert.equal((await as(SUPPORT, 'PUT', '/v1/admin/my-store/location', { location: SHOP })).statusCode, 403);

    // The driver's orders of this store carry the store pin as the pick-up point.
    await pool.query(
      `UPDATE orders SET store_id = $2 WHERE id = (SELECT id FROM orders WHERE driver_id = $1 AND status IN ('confirmed','processing','shipped') LIMIT 1)`,
      [DRIVER, LAURA],
    );
    const active = (await as(DRIVER, 'GET', '/v1/driver/orders')).json().active as {
      pickup: { storeName: string; lat: number | null; lng: number | null };
      dropoff: { lat: number | null; lng: number | null; mapsUrl: string | null };
    }[];
    const laura = active.filter((o) => o.pickup.lat !== null);
    assert.ok(laura.length >= 1, 'an active order of the pinned store');
    assert.deepEqual({ lat: laura[0]!.pickup.lat, lng: laura[0]!.pickup.lng }, SHOP);
    assert.ok('mapsUrl' in laura[0]!.dropoff && 'lat' in laura[0]!.dropoff);
  });

  it('Stylo staff set any store location; a store cannot touch another store; null clears it', async () => {
    assert.equal((await as(LAURA_OWNER, 'PUT', `/v1/admin/stores/${LAURA}/location`, { location: SHOP })).statusCode, 403);
    const res = await as(ADMIN, 'PUT', `/v1/admin/stores/${LAURA}/location`, { location: { lat: 32.88123456, lng: 13.18 } });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json().location, { lat: 32.881235, lng: 13.18 });
    const listed = (await as(ADMIN, 'GET', '/v1/admin/stores')).json().items.find((s: { id: string }) => s.id === LAURA);
    assert.deepEqual(listed.location, { lat: 32.881235, lng: 13.18 });
    const cleared = await as(LAURA_OWNER, 'PUT', '/v1/admin/my-store/location', { location: null });
    assert.equal(cleared.json().location, null);
    assert.equal((await as(LAURA_OWNER, 'GET', '/v1/admin/my-store')).json().store.mapsUrl, null);
  });
});
