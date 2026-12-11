/**
 * Three launch items:
 * 1. «طلب جديد لمتجرك»: the store's team is told about a new order (Expo push on their phone,
 *    Web Push in the back office) — no one else's store, never the customer for «pending».
 * 2. «رمز التسليم»: the customer sees a 4-digit code; the driver must enter it to deliver
 *    (wrong codes counted and locked after 5); the back office may confirm only with a reason.
 * 3. «مستحق على المندوب»: a custody shortfall stays owed until repaid (or waived by the GM).
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';
import webpush from 'web-push';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const GM = '00000000-0000-0000-0000-000000000001';
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';
const NOVA_OWNER = '00000000-0000-0000-0000-000000000003';
const SARA = '00000000-0000-0000-0000-000000000004';
const OPS = '00000000-0000-0000-0000-000000000006';
const SALEM = '00000000-0000-0000-0000-000000000013';
const LAURA = '10000000-0000-0000-0000-000000000001';
const OWNER_PHONE = 'ExponentPushToken[laura-owner-001]';
const NOVA_PHONE = 'ExponentPushToken[nova-owner-0001]';
const SARA_PHONE = 'ExponentPushToken[sara-phone-0001]';
const BROWSER = 'https://fcm.googleapis.com/fcm/send/laura-owner-browser';

let pool: Pool;
let app: FastifyInstance;
let expo: { to: string; title: string; body: string; data: Record<string, string> }[] = [];
let web: { endpoint: string; payload: { title: string; body: string; url: string } }[] = [];
let orderId = '';
let code = '';

const as = (user: string, method: 'GET' | 'PUT' | 'POST' | 'DELETE' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-user-id': user }, ...(payload === undefined ? {} : { payload: payload as object }) });

async function waitFor<T>(check: () => T | undefined | Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 100; i += 1) {
    const v = await check();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
}

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  const keys = webpush.generateVAPIDKeys();
  app = await buildApp({
    pool,
    config: loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB,
      AUTH_DEV_HEADER: 'true',
      PUSH_NOTIFICATIONS: 'true',
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
    }),
    logger: false,
    fetch: async (_url, init) => {
      const messages = JSON.parse(String(init.body)) as typeof expo;
      expo.push(...messages);
      return new Response(JSON.stringify({ data: messages.map(() => ({ status: 'ok' })) }), { status: 200 });
    },
    webPushSend: async (sub, payload) => {
      web.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
      return 201;
    },
  });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('new order → the store team is notified', () => {
  it('back-office Web Push: keys published, only push-service endpoints accepted', async () => {
    const cfg = (await as(LAURA_OWNER, 'GET', '/v1/admin/push')).json();
    assert.equal(cfg.enabled, true);
    assert.ok(cfg.publicKey.length > 80);
    const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
    const evil = await as(LAURA_OWNER, 'PUT', '/v1/admin/push/subscription', { endpoint: 'https://10.0.0.1/push', keys });
    assert.equal(evil.statusCode, 400);
    const ok = await as(LAURA_OWNER, 'PUT', '/v1/admin/push/subscription', { endpoint: BROWSER, keys });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal((await as(SARA, 'PUT', '/v1/admin/push/subscription', { endpoint: BROWSER, keys })).statusCode, 403);
    for (const [u, t] of [[LAURA_OWNER, OWNER_PHONE], [NOVA_OWNER, NOVA_PHONE], [SARA, SARA_PHONE]] as const) {
      assert.equal((await as(u, 'PUT', '/v1/me/push-token', { token: t, platform: 'android' })).statusCode, 200);
    }
  });

  it('a checkout notifies its store (phone + browser), not other stores nor the customer', async () => {
    const { rows } = await pool.query(
      `SELECT v.id FROM product_variants v JOIN products p ON p.id = v.product_id
        WHERE p.store_id = $1 AND p.status = 'active' AND v.stock_qty > 2 ORDER BY v.id LIMIT 1`,
      [LAURA],
    );
    const add = await as(SARA, 'POST', '/v1/cart/items', { variantId: rows[0].id, replaceCart: true });
    assert.equal(add.statusCode, 200, add.body);
    expo = [];
    web = [];
    const res = await as(SARA, 'POST', '/v1/checkout', {});
    assert.equal(res.statusCode, 201, res.body);
    orderId = res.json().id;

    const sent = await waitFor(() => (expo.length && web.length ? expo : undefined));
    assert.deepEqual(sent.map((m) => m.to), [OWNER_PHONE]);
    assert.match(sent[0]!.title, /^طلب جديد/);
    assert.equal(sent[0]!.data.url, `/admin/orders/${orderId}`);
    assert.equal(web[0]!.endpoint, BROWSER);
    assert.equal(web[0]!.payload.url, `/admin/orders/${orderId}`);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(!expo.some((m) => m.to === NOVA_PHONE || m.to === SARA_PHONE));
  });

  it('a browser the push service forgot (410) is removed', async () => {
    const gone = await buildApp({
      pool,
      config: app.config,
      logger: false,
      webPushSend: async () => 410,
    });
    try {
      await gone.webPusher.sendToUsers([LAURA_OWNER], { title: 't', body: 'b', url: '/admin/' });
      const { rows } = await pool.query(`SELECT 1 FROM web_push_subscriptions WHERE endpoint = $1`, [BROWSER]);
      assert.equal(rows.length, 0);
    } finally {
      await gone.close();
    }
  });
});

describe('delivery code', () => {
  it('the customer gets the code and the driver (name + direct phone) only once the driver picked it up; staff and the driver never receive the code', async () => {
    // Before pick-up: no code, no driver — whatever the status, even with a driver assigned.
    const hidden = async () => {
      const mine = (await as(SARA, 'GET', `/v1/orders/${orderId}`)).json();
      assert.equal(mine.deliveryCode, null);
      assert.equal(mine.driver, null);
      const list = (await as(SARA, 'GET', '/v1/orders')).json();
      const row = (Array.isArray(list) ? list : list.items).find((o: { id: string }) => o.id === orderId);
      assert.equal(row.deliveryCode, null);
    };
    await hidden();
    const staff = await as(OPS, 'GET', `/v1/admin/orders/${orderId}`);
    assert.equal(staff.json().hasDeliveryCode, true);
    assert.ok(!staff.body.includes('deliveryCode') && !staff.body.includes('delivery_code'));

    for (const to of ['confirmed', 'processing']) {
      assert.equal((await as(OPS, 'POST', `/v1/admin/orders/${orderId}/status`, { to })).statusCode, 200);
      await hidden();
    }
    assert.equal((await as(OPS, 'POST', `/v1/admin/orders/${orderId}/driver`, { driverId: SALEM })).statusCode, 200);
    await hidden();
    expo = [];
    const picked = await as(SALEM, 'POST', `/v1/driver/orders/${orderId}/picked-up`);
    assert.equal(picked.json().needsDeliveryCode, true);
    assert.ok(!('deliveryCode' in picked.json()));

    // Picked up = on its way: the code + the driver's name and direct phone appear.
    const onTheWay = (await as(SARA, 'GET', `/v1/orders/${orderId}`)).json();
    assert.match(onTheWay.deliveryCode, /^\d{4}$/);
    code = onTheWay.deliveryCode;
    const salem = (await pool.query(`SELECT full_name, phone FROM users WHERE id = $1`, [SALEM])).rows[0];
    assert.deepEqual(onTheWay.driver, { name: salem.full_name, phone: salem.phone });
    // The «in the way» push tells the customer the code.
    const shipped = await waitFor(() => expo.find((m) => m.to === SARA_PHONE));
    assert.ok(shipped.body.includes(code));
  });

  it('refuses a missing or wrong code (counted), then delivers with the right one', async () => {
    const url = `/v1/driver/orders/${orderId}/delivered`;
    assert.equal((await as(SALEM, 'POST', url, {})).json().error.code, 'delivery_code_required');
    const wrong = String((Number(code) + 1) % 10000).padStart(4, '0');
    const res = await as(SALEM, 'POST', url, { code: wrong });
    assert.equal(res.json().error.code, 'wrong_delivery_code');
    assert.match(res.json().error.message, /4 محاولات/);
    // Arabic-Indic digits are accepted.
    const arabic = code.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)));
    const ok = await as(SALEM, 'POST', url, { code: arabic });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().status, 'delivered');
    const done = (await as(SARA, 'GET', `/v1/orders/${orderId}`)).json();
    assert.equal(done.deliveryCode, null);
    assert.equal(done.driver, null);
  });

  it('locks after 5 wrong codes; old orders without a code deliver as before', async () => {
    const { rows } = await pool.query(
      `SELECT id FROM orders WHERE status = 'shipped' AND driver_id IS NOT NULL ORDER BY order_number LIMIT 1`,
    );
    const id = rows[0].id as string;
    const driver = (await pool.query(`SELECT driver_id FROM orders WHERE id = $1`, [id])).rows[0].driver_id;
    const real = (await pool.query(`SELECT delivery_code FROM orders WHERE id = $1`, [id])).rows[0].delivery_code;
    await pool.query(`UPDATE orders SET delivery_code_attempts = 5 WHERE id = $1`, [id]);
    const locked = await as(driver, 'POST', `/v1/driver/orders/${id}/delivered`, { code: real });
    assert.equal(locked.statusCode, 429);
    assert.equal(locked.json().error.code, 'delivery_code_locked');

    await pool.query(`UPDATE orders SET delivery_code = NULL WHERE id = $1`, [id]);
    const old = await as(driver, 'POST', `/v1/driver/orders/${id}/delivered`, {});
    assert.equal(old.statusCode, 200, old.body);
  });
});

describe('driver debt from custody shortfalls', () => {
  const owedOf = async () => (await as(OPS, 'GET', `/v1/admin/custody/${SALEM}/debt`)).json().owed as number;

  it('a shortfall at settlement becomes what the driver owes (back office + driver app)', async () => {
    const c = (await as(OPS, 'GET', `/v1/admin/custody/${SALEM}`)).json();
    assert.ok(c.totals.amount > 5000);
    assert.equal(c.debt.owed, 0);
    const settle = await as(OPS, 'POST', `/v1/admin/custody/${SALEM}/settle`, {
      amountReceived: c.totals.amount - 5000,
      expectedAmount: c.totals.amount,
      note: 'نقص 5 د.ل',
    });
    assert.equal(settle.statusCode, 201, settle.body);
    assert.equal(await owedOf(), 5000);
    const list = (await as(OPS, 'GET', '/v1/admin/custody')).json();
    assert.equal(list.items.find((i: { driver: { id: string } }) => i.driver.id === SALEM).owed, 5000);
    assert.ok(list.totalOwed >= 5000);
    assert.equal((await as(SALEM, 'GET', '/v1/driver/me')).json().debt.owed, 5000);
  });

  it('records repayments, never more than owed, refuses a stale screen', async () => {
    const url = `/v1/admin/custody/${SALEM}/debt/payments`;
    assert.equal((await as(OPS, 'POST', url, { kind: 'payment', amount: 6000 })).json().error.code, 'amount_exceeds_debt');
    assert.equal(
      (await as(OPS, 'POST', url, { kind: 'payment', amount: 1000, expectedOwed: 4000 })).json().error.code,
      'debt_changed',
    );
    const paid = await as(OPS, 'POST', url, { kind: 'payment', amount: 2000, expectedOwed: 5000, note: 'سدّد نقداً' });
    assert.equal(paid.statusCode, 201, paid.body);
    assert.equal(paid.json().owed, 3000);
    assert.deepEqual(
      paid.json().history.map((h: { type: string; amount: number }) => [h.type, h.amount]),
      [['payment', -2000], ['settlement', 5000]],
    );
    // Store owners / support cannot record payments.
    assert.equal((await as(LAURA_OWNER, 'POST', url, { kind: 'payment', amount: 1000 })).statusCode, 403);
  });

  it('only the general manager waives, with a reason; then nothing is owed', async () => {
    const url = `/v1/admin/custody/${SALEM}/debt/payments`;
    assert.equal((await as(OPS, 'POST', url, { kind: 'waiver', amount: 3000, note: 'x' })).statusCode, 403);
    assert.equal((await as(GM, 'POST', url, { kind: 'waiver', amount: 3000 })).json().error.code, 'note_required');
    const waived = await as(GM, 'POST', url, { kind: 'waiver', amount: 3000, note: 'خطأ في العدّ' });
    assert.equal(waived.statusCode, 201, waived.body);
    assert.equal(waived.json().owed, 0);
    assert.equal((await as(OPS, 'POST', url, { kind: 'payment', amount: 1000 })).json().error.code, 'no_debt');
    assert.equal((await as(SALEM, 'GET', '/v1/driver/me')).json().debt.owed, 0);
  });
});
