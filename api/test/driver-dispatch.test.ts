/**
 * Dispatching an order to a driver:
 * 1. «واتساب للمندوب»: dispatch staff get a ready WhatsApp link for the order's driver (order
 *    number, store name/address/phone, the customer's district, cash to collect, a link to driver
 *    mode) — never the delivery code, never for store teams.
 * 2. Assigning returns that link at once (the back office offers «أرسل له واتساب؟»).
 * 3. «شاهد الطلب»: the driver's app reports the orders it showed; staff see when; reassigning clears it.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { driverWhatsApp } from '../src/modules/admin/driver-contact.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const OPS = '00000000-0000-0000-0000-000000000006';
const SARA = '00000000-0000-0000-0000-000000000004';
const CHIC_OWNER = '00000000-0000-0000-0000-000000000024';
const ALI = '00000000-0000-0000-0000-000000000012';
const SALEM = '00000000-0000-0000-0000-000000000013';
const CHIC = '10000000-0000-0000-0000-000000000006';
const CODE = '7391';

let pool: Pool;
let app: FastifyInstance;
let orderId = '';
let orderNumber = 0;

const as = (user: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-user-id': user }, ...(payload === undefined ? {} : { payload: payload as object }) });

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  await pool.query(
    `UPDATE stores SET phone = '+218912345670', district = 'قرقارش', address_line = 'شارع النصر' WHERE id = $1`,
    [CHIC],
  );
  const { rows } = await pool.query(
    `UPDATE orders SET delivery_code = $2 WHERE store_id = $1 AND status = 'confirmed' AND driver_id IS NULL
      RETURNING id, order_number`,
    [CHIC, CODE],
  );
  orderId = rows[0].id;
  orderNumber = Number(rows[0].order_number);
  app = await buildApp({
    pool,
    config: loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB,
      AUTH_DEV_HEADER: 'true',
      PUBLIC_SITE_URL: 'https://stylo.example',
    }),
    logger: false,
  });
});

after(async () => {
  await app.close();
  await pool.end();
});

describe('driver dispatch: WhatsApp message and «شاهد الطلب»', () => {
  it('assigning returns a WhatsApp link with everything the driver needs, never the delivery code', async () => {
    const res = await as(OPS, 'POST', `/v1/admin/orders/${orderId}/driver`, { driverId: SALEM });
    assert.equal(res.statusCode, 200);
    const order = res.json();
    assert.equal(order.driver.id, SALEM);
    assert.equal(order.driver.seenAt, null);
    const contact = order.driverContact;
    assert.ok(contact.whatsappUrl.startsWith('https://wa.me/218910000013?text='));
    const text = decodeURIComponent(contact.whatsappUrl.split('?text=')[1]);
    assert.equal(text, contact.text);
    assert.match(text, new RegExp(`#${orderNumber}`));
    assert.match(text, /المتجر: شيك/);
    assert.match(text, /عنوان المتجر: قرقارش، شارع النصر، طرابلس/);
    assert.match(text, /هاتف المتجر: 0912345670/);
    assert.match(text, /التوصيل إلى: \S/);
    assert.match(text, new RegExp(`المبلغ المطلوب تحصيله: ${order.total / 1000} د\\.ل`));
    assert.match(text, new RegExp(`https://stylo\\.example/driver\\?order=${orderId}`));
    assert.doesNotMatch(text, new RegExp(CODE));
    assert.doesNotMatch(text, /رمز/);
    // Nor the customer's name or phone (the driver sees them in the app).
    assert.doesNotMatch(text, /\+21891000000|سارة/);
  });

  it('the order page and the operations screen carry it for dispatch staff, not for the store', async () => {
    const page = (await as(OPS, 'GET', `/v1/admin/orders/${orderId}`)).json();
    assert.ok(page.driverContact.whatsappUrl.startsWith('https://wa.me/'));
    const ops = (await as(OPS, 'GET', '/v1/admin/operations')).json();
    const row = ops.orders.find((o: { id: string }) => o.id === orderId);
    assert.ok(row.driver.whatsappUrl.startsWith('https://wa.me/218910000013'));
    assert.equal(row.driver.seenAt, null);

    const store = await as(CHIC_OWNER, 'GET', `/v1/admin/orders/${orderId}`);
    assert.equal(store.statusCode, 200);
    assert.equal(store.json().driverContact, null);
    assert.equal(store.json().driver.seenAt, null);
  });

  it('«شاهد الطلب»: set once when the driver app shows the order; other drivers cannot set it', async () => {
    const before = (await as(SALEM, 'GET', '/v1/driver/orders')).json();
    assert.equal(before.active.find((o: { id: string }) => o.id === orderId).seen, false);

    assert.deepEqual((await as(ALI, 'POST', '/v1/driver/orders/seen', { ids: [orderId] })).json(), { marked: 0 });
    assert.equal((await as(SARA, 'POST', '/v1/driver/orders/seen', { ids: [orderId] })).statusCode, 403);
    assert.equal((await as(SALEM, 'POST', '/v1/driver/orders/seen', { ids: [] })).statusCode, 400);

    assert.deepEqual((await as(SALEM, 'POST', '/v1/driver/orders/seen', { ids: [orderId] })).json(), { marked: 1 });
    const first = (await pool.query(`SELECT driver_seen_at FROM orders WHERE id = $1`, [orderId])).rows[0].driver_seen_at;
    assert.ok(first);
    assert.deepEqual((await as(SALEM, 'POST', '/v1/driver/orders/seen', { ids: [orderId] })).json(), { marked: 0 });

    const page = (await as(OPS, 'GET', `/v1/admin/orders/${orderId}`)).json();
    assert.equal(page.driver.seenAt, (first as Date).toISOString());
    const ops = (await as(OPS, 'GET', '/v1/admin/operations')).json();
    assert.ok(ops.orders.find((o: { id: string }) => o.id === orderId).driver.seenAt);
    const after = (await as(SALEM, 'GET', '/v1/driver/orders')).json();
    assert.equal(after.active.find((o: { id: string }) => o.id === orderId).seen, true);
  });

  it('reassigning to another driver clears «شاهد الطلب» and addresses the new driver', async () => {
    const res = await as(OPS, 'POST', `/v1/admin/orders/${orderId}/driver`, { driverId: ALI });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().driver.seenAt, null);
    assert.ok(res.json().driverContact.whatsappUrl.startsWith('https://wa.me/218920000012?text='));
    // Same driver again: nothing changes.
    await as(ALI, 'POST', '/v1/driver/orders/seen', { ids: [orderId] });
    const again = await as(OPS, 'POST', `/v1/admin/orders/${orderId}/driver`, { driverId: ALI });
    assert.ok(again.json().driver.seenAt);
  });

  it('a paid order says there is nothing to collect; no phone = no link', () => {
    const base = {
      orderNumber: 100123,
      storeName: 'لورا',
      storeAddress: null,
      storePhone: null,
      customerArea: 'حي الأندلس، طرابلس',
      link: 'https://stylo.example/driver?order=x',
    };
    const paid = driverWhatsApp({ ...base, collect: 0, driverPhone: '+218910000013' });
    assert.match(paid!.text, /لا تحصيل نقدي/);
    assert.doesNotMatch(paid!.text, /هاتف المتجر|عنوان المتجر/);
    assert.equal(driverWhatsApp({ ...base, collect: 5000, driverPhone: null }), null);
  });
});
