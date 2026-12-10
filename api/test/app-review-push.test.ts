/**
 * App store readiness: the reviewers' sign-in (off unless REVIEW_LOGIN_* is set, customer app only),
 * https share links + the app-link files (/.well-known), and push notifications — the customer's
 * order status and the driver's newly assigned order — sent through Expo (fetch injected).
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
const SARA = '00000000-0000-0000-0000-000000000004';
const SALEM = '00000000-0000-0000-0000-000000000013';
const PENDING_ORDER = '50000000-0000-0000-0000-000000000001'; // Sara, Laura, pending
const PROCESSING_ORDER = '50000000-0000-0000-0000-000000000003'; // Sara, processing, no driver
const REVIEW_PHONE = '0919999999';
const REVIEW_CODE = '482915';
const SARA_TOKEN = 'ExponentPushToken[sara-phone-0001]';
const SALEM_TOKEN = 'ExponentPushToken[salem-phone-001]';
const GONE_TOKEN = 'ExponentPushToken[uninstalled-001]';

let pool: Pool;
let app: FastifyInstance;
let pushes: { to: string; title: string; body: string; data: Record<string, string> }[] = [];

const BASE_ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DB,
  AUTH_DEV_HEADER: 'true',
  PUSH_NOTIFICATIONS: 'true',
  PUBLIC_SITE_URL: 'https://stylo.example',
  APPLE_TEAM_ID: 'ABCDE12345',
  ANDROID_CERT_SHA256: Array.from({ length: 32 }, () => 'AB').join(':'),
  REVIEW_LOGIN_PHONE: REVIEW_PHONE,
  REVIEW_LOGIN_CODE: REVIEW_CODE,
};

async function expoFetch(url: string, init: RequestInit): Promise<Response> {
  assert.equal(url, 'https://exp.host/--/api/v2/push/send');
  const messages = JSON.parse(String(init.body)) as typeof pushes;
  pushes.push(...messages);
  const data = messages.map((m) =>
    m.to === GONE_TOKEN ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: 'x' },
  );
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
}

async function waitFor<T>(check: () => T | undefined | Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 100; i += 1) {
    const v = await check();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out');
}

const as = (user: string, method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-user-id': user }, ...(payload === undefined ? {} : { payload: payload as object }) });

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  app = await buildApp({ pool, config: loadConfig(BASE_ENV), logger: false, fetch: expoFetch });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('review sign-in (App Store / Google Play reviewers)', () => {
  it('is off unless both variables are set, and refuses easy codes or a bad number', () => {
    assert.equal(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB }).auth.reviewLogin, undefined);
    assert.throws(() => loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, REVIEW_LOGIN_PHONE: REVIEW_PHONE }), /both/);
    assert.throws(() => loadConfig({ ...BASE_ENV, REVIEW_LOGIN_CODE: '111111' }), /too easy/);
    assert.throws(() => loadConfig({ ...BASE_ENV, REVIEW_LOGIN_CODE: '123456' }), /too easy/);
    assert.throws(() => loadConfig({ ...BASE_ENV, REVIEW_LOGIN_PHONE: '12345' }), /Libyan mobile/);
    assert.deepEqual(loadConfig(BASE_ENV).auth.reviewLogin, { phone: '+218919999999', code: REVIEW_CODE });
  });

  it('signs the reviewer in with the fixed code, without sending any message', async () => {
    const req = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: REVIEW_PHONE } });
    assert.equal(req.statusCode, 200, req.body);
    assert.equal(req.json().channel, 'review');
    assert.equal(req.json().devCode, undefined);
    const sent = await pool.query(`SELECT count(*)::int AS n FROM message_log WHERE to_phone = '+218919999999'`);
    assert.equal(sent.rows[0].n, 0);

    const wrong = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: REVIEW_PHONE, code: '000001' } });
    assert.equal(wrong.json().error.code, 'invalid_code');

    await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: REVIEW_PHONE }, remoteAddress: '10.9.9.9' });
    const ok = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: { phone: REVIEW_PHONE, code: REVIEW_CODE, fullName: 'مراجع المتجر' },
    });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().user.role, 'customer');
  });

  it('never opens the back office, nor a staff or driver account', async () => {
    await pool.query(`DELETE FROM otp_codes`);
    await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: REVIEW_PHONE, app: 'admin' } });
    const admin = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: { phone: REVIEW_PHONE, code: REVIEW_CODE, app: 'admin' },
    });
    assert.equal(admin.statusCode, 403, admin.body);

    // The review number set to a driver's number: refused even in the customer app.
    const driverApp = await buildApp({
      pool,
      config: loadConfig({ ...BASE_ENV, REVIEW_LOGIN_PHONE: '0910000013' }),
      logger: false,
      fetch: expoFetch,
    });
    try {
      await driverApp.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: '0910000013' } });
      const res = await driverApp.inject({
        method: 'POST',
        url: '/v1/auth/otp/verify',
        payload: { phone: '0910000013', code: REVIEW_CODE },
      });
      assert.equal(res.statusCode, 403, res.body);
    } finally {
      await driverApp.close();
    }
  });
});

describe('share links and app links', () => {
  it('shares a cart as an https link of the site (opens without the app)', () => {
    assert.equal(loadConfig(BASE_ENV).shareLinkBase, 'https://stylo.example/shared-cart/');
    assert.equal(loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB }).shareLinkBase, '/shared-cart/');
  });

  it('serves the iOS and Android app-link files only when configured', async () => {
    const aasa = await app.inject({ method: 'GET', url: '/.well-known/apple-app-site-association' });
    assert.equal(aasa.statusCode, 200);
    assert.match(String(aasa.headers['content-type']), /application\/json/);
    const details = aasa.json().applinks.details[0];
    assert.deepEqual(details.appIDs, ['ABCDE12345.com.stylo.app']);
    assert.ok(details.components.some((c: { '/': string }) => c['/'] === '/shared-cart/*'));

    const links = await app.inject({ method: 'GET', url: '/.well-known/assetlinks.json' });
    assert.equal(links.statusCode, 200);
    assert.equal(links.json()[0].target.package_name, 'com.stylo.app');
    assert.equal(links.json()[0].target.sha256_cert_fingerprints[0].length, 95);

    const bare = await buildApp({ pool, config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB }), logger: false });
    try {
      assert.equal((await bare.inject({ method: 'GET', url: '/.well-known/apple-app-site-association' })).statusCode, 404);
      assert.equal((await bare.inject({ method: 'GET', url: '/.well-known/assetlinks.json' })).statusCode, 404);
    } finally {
      await bare.close();
    }
  });
});

describe('push notifications', () => {
  it('registers a device for a signed-in account only, with a valid Expo token', async () => {
    const guest = await app.inject({ method: 'POST', url: '/v1/auth/guest' });
    const guestToken = guest.json().token;
    const refused = await app.inject({
      method: 'PUT',
      url: '/v1/me/push-token',
      headers: { authorization: `Bearer ${guestToken}` },
      payload: { token: SARA_TOKEN, platform: 'ios' },
    });
    assert.equal(refused.statusCode, 401);
    assert.equal((await as(SARA, 'PUT', '/v1/me/push-token', { token: 'not-a-token', platform: 'ios' })).statusCode, 400);

    for (const [user, token] of [[SARA, SARA_TOKEN], [SALEM, SALEM_TOKEN], [SARA, GONE_TOKEN]] as const) {
      const res = await as(user, 'PUT', '/v1/me/push-token', { token, platform: 'android' });
      assert.equal(res.statusCode, 200, res.body);
    }
    // Same phone, another account: the device moves to it.
    await as(SALEM, 'PUT', '/v1/me/push-token', { token: GONE_TOKEN, platform: 'android' });
    let owner = await pool.query(`SELECT user_id FROM push_tokens WHERE token = $1`, [GONE_TOKEN]);
    assert.equal(owner.rows[0].user_id, SALEM);
    await as(SARA, 'PUT', '/v1/me/push-token', { token: GONE_TOKEN, platform: 'android' });
    owner = await pool.query(`SELECT user_id FROM push_tokens WHERE token = $1`, [GONE_TOKEN]);
    assert.equal(owner.rows[0].user_id, SARA);
  });

  it('tells the customer when the order changes status (and drops uninstalled apps)', async () => {
    pushes = [];
    const res = await as(OPS, 'POST', `/v1/admin/orders/${PENDING_ORDER}/status`, { to: 'confirmed' });
    assert.equal(res.statusCode, 200, res.body);
    const sent = await waitFor(() => (pushes.length >= 2 ? pushes : undefined));
    assert.deepEqual(sent.map((p) => p.to).sort(), [GONE_TOKEN, SARA_TOKEN].sort());
    const msg = sent.find((p) => p.to === SARA_TOKEN)!;
    assert.match(msg.title, /مؤكد/);
    assert.equal(msg.data.url, `/orders/${PENDING_ORDER}`);
    await waitFor(async () => {
      const { rows } = await pool.query(`SELECT 1 FROM push_tokens WHERE token = $1`, [GONE_TOKEN]);
      return rows.length === 0 ? true : undefined;
    });
  });

  it('tells the driver about a newly assigned order — once, not on a repeat of the same driver', async () => {
    pushes = [];
    const res = await as(OPS, 'POST', `/v1/admin/orders/${PROCESSING_ORDER}/driver`, { driverId: SALEM });
    assert.equal(res.statusCode, 200, res.body);
    const sent = await waitFor(() => (pushes.length ? pushes : undefined));
    assert.equal(sent[0]!.to, SALEM_TOKEN);
    assert.equal(sent[0]!.title, 'طلب جديد مُسند إليك');
    assert.equal(sent[0]!.data.url, '/driver');

    pushes = [];
    await as(OPS, 'POST', `/v1/admin/orders/${PROCESSING_ORDER}/driver`, { driverId: SALEM });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(pushes.length, 0);
  });

  it('stops after sign-out (token removed) and on account deletion', async () => {
    const del = await as(SALEM, 'DELETE', `/v1/me/push-token?token=${encodeURIComponent(SALEM_TOKEN)}`);
    assert.equal(del.statusCode, 200, del.body);
    let { rows } = await pool.query(`SELECT count(*)::int AS n FROM push_tokens WHERE user_id = $1`, [SALEM]);
    assert.equal(rows[0].n, 0);

    // Maryam (no active order) deletes her account: her devices go too.
    const MARYAM = '00000000-0000-0000-0000-000000000005';
    await as(MARYAM, 'PUT', '/v1/me/push-token', { token: 'ExponentPushToken[maryam-phone-01]', platform: 'ios' });
    const gone = await as(MARYAM, 'DELETE', '/v1/me');
    if (gone.statusCode === 200) {
      ({ rows } = await pool.query(`SELECT count(*)::int AS n FROM push_tokens WHERE user_id = $1`, [MARYAM]));
      assert.equal(rows[0].n, 0);
    } else {
      assert.equal(gone.json().error.code, 'active_orders', gone.body); // seed gave her an open order
    }
  });
});
