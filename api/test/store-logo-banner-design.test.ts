/**
 * «شعار المتجر» and «مولّد البنرات» (migration 0039): the logo is uploaded whole (never cropped,
 * transparency kept), set by Stylo staff or by the store itself, shown to customers in every store
 * badge; without it nothing changes. Designed banners carry designed = true to the app.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const ADMIN = '00000000-0000-0000-0000-000000000001';
const OPS = '00000000-0000-0000-0000-000000000006';
const SUPPORT = '00000000-0000-0000-0000-000000000007';
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';
const SARA = '00000000-0000-0000-0000-000000000004';
const LAURA = '10000000-0000-0000-0000-000000000001';
const CHIC = '10000000-0000-0000-0000-000000000006';

let pool: Pool;
let app: FastifyInstance;
let uploads: string;

/** A wide transparent PNG wordmark (600×150): too small for a photo, fine for a logo. */
function wideLogo(): Promise<Buffer> {
  return sharp({ create: { width: 600, height: 150, channels: 4, background: { r: 11, g: 31, b: 46, alpha: 0 } } })
    .composite([{ input: Buffer.from('<svg width="400" height="100"><rect width="400" height="100" fill="#0B1F2E"/></svg>'), top: 25, left: 100 }])
    .png()
    .toBuffer();
}

function as(user: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  return app.inject({ method, url, payload: payload as object, headers: { 'x-user-id': user } });
}
function upload(user: string, purpose: string, body: Buffer) {
  return app.inject({
    method: 'POST',
    url: `/v1/admin/uploads?purpose=${purpose}`,
    payload: body,
    headers: { 'x-user-id': user, 'content-type': 'image/png' },
  });
}

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  uploads = mkdtempSync(join(tmpdir(), 'stylo-logo-'));
  app = await buildApp({
    pool,
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, AUTH_DEV_HEADER: 'true', UPLOADS_DIR: uploads }),
    logger: false,
  });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('store logo', () => {
  let logo = '';

  it('stores without a logo keep their written name everywhere', async () => {
    const s = (await as(SARA, 'GET', '/v1/stores/laura')).json();
    assert.equal(s.logoUrl, null);
    assert.ok(s.logoText);
  });

  it('a store owner uploads a wide transparent logo: kept whole, not cropped, transparency kept', async () => {
    const res = await upload(LAURA_OWNER, 'logo', await wideLogo());
    assert.equal(res.statusCode, 201, res.body);
    const img = res.json();
    assert.match(img.url, /^\/uploads\/logo\/\d{4}\/\d{2}\/[0-9a-f-]{36}-1600\.webp$/);
    // 600×150 is never enlarged nor squared: the whole wordmark is there.
    assert.equal(img.width, 600);
    assert.equal(img.height, 150);
    const file = await readFile(join(uploads, img.urls.sm.replace('/uploads/', '')));
    const meta = await sharp(file).metadata();
    assert.equal(meta.hasAlpha, true);
    assert.equal(meta.width, 320);
    assert.equal(meta.height, 80);
    logo = img.url;
  });

  it('the same small picture is refused as a product photo, and staff without store rights cannot upload a logo', async () => {
    assert.equal((await upload(LAURA_OWNER, 'product', await wideLogo())).json().error.code, 'image_too_small');
    assert.equal((await upload(SUPPORT, 'logo', await wideLogo())).statusCode, 403);
  });

  it('the store saves it from «إعدادات متجري»; customers get it in the store, cart and order badges', async () => {
    const r = await as(LAURA_OWNER, 'PATCH', '/v1/admin/my-store', { logoUrl: logo });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().store.logoUrl, logo);
    // Other fields untouched.
    assert.ok(r.json().store.nameAr);

    const s = (await as(SARA, 'GET', '/v1/stores/laura')).json();
    assert.equal(s.logoUrl, logo.replace('-1600.webp', '-320.webp'));
    assert.ok(s.logoText, 'the written name stays as the fallback');

    const orders = (await as(SARA, 'GET', '/v1/orders')).json();
    const lauraOrder = orders.items.find((o: { store: { id: string } }) => o.store.id === LAURA);
    assert.equal(lauraOrder.store.logoUrl, logo.replace('-1600.webp', '-320.webp'));

    const { rows } = await pool.query(
      `SELECT v.id FROM product_variants v JOIN products p ON p.id = v.product_id
        WHERE p.store_id = $1 AND p.status = 'active' AND v.stock_qty > 0 LIMIT 1`,
      [LAURA],
    );
    const cart = await as(SARA, 'POST', '/v1/cart/items', { variantId: rows[0].id, replaceCart: true });
    assert.equal(cart.statusCode, 200, cart.body);
    assert.equal(cart.json().store.logoUrl, logo.replace('-1600.webp', '-320.webp'));
  });

  it('a store cannot set another store\'s logo; Stylo staff set and remove any logo', async () => {
    assert.equal((await as(LAURA_OWNER, 'PATCH', `/v1/admin/stores/${CHIC}`, { logoUrl: logo })).statusCode, 403);
    const set = await as(OPS, 'PATCH', `/v1/admin/stores/${CHIC}`, { logoUrl: logo });
    assert.equal(set.statusCode, 200, set.body);
    assert.equal(set.json().logoUrl, logo);
    const removed = await as(ADMIN, 'PATCH', `/v1/admin/stores/${CHIC}`, { logoUrl: null });
    assert.equal(removed.json().logoUrl, null);
    assert.equal((await as(SARA, 'GET', '/v1/stores/chic')).json().logoUrl, null);
  });

  it('refuses a logo that is not an image link', async () => {
    const r = await as(LAURA_OWNER, 'PATCH', '/v1/admin/my-store', { logoUrl: 'javascript:alert(1)' });
    assert.equal(r.statusCode, 400);
  });
});

describe('designed banners («مولّد البنرات»)', () => {
  let image = '';

  before(async () => {
    const png = await sharp({ create: { width: 1600, height: 800, channels: 3, background: '#0B1F2E' } }).png().toBuffer();
    image = (await upload(OPS, 'banner', png)).json().url;
  });

  it('a designed banner needs its picture and reaches the app with designed = true', async () => {
    const bad = await as(OPS, 'POST', '/v1/admin/banners', { title: 'عرض الشتاء', designed: true });
    assert.equal(bad.json().error.code, 'design_needs_image');

    const r = await as(OPS, 'POST', '/v1/admin/banners', { title: 'عرض الشتاء', imageUrl: image, designed: true, link: '/store/laura' });
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(r.json().designed, true);

    const home = (await as(SARA, 'GET', '/v1/home')).json();
    const b = home.banners.find((x: { id: string }) => x.id === r.json().id);
    assert.ok(b, 'live banner on home');
    assert.equal(b.designed, true);

    // Removing the picture of a designed banner is refused; turning it back into a normal one is fine.
    assert.equal((await as(OPS, 'PATCH', `/v1/admin/banners/${b.id}`, { imageUrl: null })).json().error.code, 'design_needs_image');
    const normal = await as(OPS, 'PATCH', `/v1/admin/banners/${b.id}`, { designed: false });
    assert.equal(normal.json().designed, false);
  });

  it('existing banners stay normal (designed = false)', async () => {
    const list = (await as(OPS, 'GET', '/v1/admin/banners')).json();
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM banners WHERE designed`);
    assert.equal(rows[0].n, 0);
    assert.ok(list.items.every((b: { designed: boolean }) => b.designed === false));
  });
});
