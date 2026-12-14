/**
 * Production on Vercel before every outside service is ready:
 *  - `migrate` / `bootstrap` read only the database settings, so a Vercel production build applies
 *    migrations even while WhatsApp, Storage keys… are still missing (the build used to stop there);
 *  - the server starts without a messaging channel, and sign-in codes are refused with a clear
 *    Arabic message instead of crashing the whole site (startup_failed) or pretending a code was sent.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig, loadDatabaseConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const PROD = {
  NODE_ENV: 'production',
  DATABASE_URL: TEST_DB,
  OTP_PEPPER: 'p'.repeat(40),
  PUBLIC_SITE_URL: 'https://stylo.example',
  RATE_LIMITS: 'false',
};

let pool: Pool;
let app: FastifyInstance;

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  app = await buildApp({ pool, config: loadConfig(PROD), logger: false });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('production before WhatsApp is ready', () => {
  it('migrations need only the database settings (Vercel production build)', () => {
    const env = {
      NODE_ENV: 'production',
      VERCEL: '1',
      DATABASE_URL: 'postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:6543/postgres',
      // Incomplete app settings that loadConfig() refuses:
      SUPABASE_SERVICE_ROLE_KEY: 'short',
      MESSAGING_PROVIDER: 'whatsapp',
    };
    assert.throws(() => loadConfig(env));
    assert.deepEqual(loadDatabaseConfig(env), {
      url: env.DATABASE_URL,
      ssl: undefined,
      caFile: undefined,
      poolMax: 3,
    });
    assert.equal(loadDatabaseConfig({ DATABASE_URL: TEST_DB }).poolMax, 10);
  });

  it('the server starts without a messaging channel', () => {
    const cfg = loadConfig(PROD);
    assert.equal(cfg.messaging.provider, 'console');
    assert.equal(cfg.messaging.notConfigured, true);
    assert.equal(loadConfig({ ...PROD, NODE_ENV: 'development' }).messaging.notConfigured, false);
    // The other production guards stay.
    assert.throws(() => loadConfig({ ...PROD, OTP_PEPPER: '' }), /OTP_PEPPER/);
    // Resala balance: 150 sign-in messages a day by default, adjustable, 0 = no cap.
    assert.equal(loadConfig(PROD).auth.smsDailyMax, 150);
    assert.equal(loadConfig({ ...PROD, SMS_DAILY_MAX: '100' }).auth.smsDailyMax, 100);
    assert.equal(loadConfig({ ...PROD, SMS_DAILY_MAX: '0' }).auth.smsDailyMax, 0);
    assert.equal(loadConfig({ ...PROD, NODE_ENV: 'development' }).auth.smsDailyMax, 0);
    assert.throws(() => loadConfig({ ...PROD, PUBLIC_SITE_URL: 'http://stylo.example' }), /PUBLIC_SITE_URL/);
  });

  it('pages and the catalogue answer', async () => {
    const res = await app.inject({ url: '/v1/products' });
    assert.equal(res.statusCode, 200, res.body);
  });

  it('a sign-in code is refused clearly, never shown', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: '0912345678' } });
    assert.equal(res.statusCode, 503, res.body);
    const body = res.json();
    assert.equal(body.error.code, 'messaging_not_configured');
    assert.match(body.error.message, /غير مفعّلة/);
    assert.equal(body.devCode, undefined);
  });
});

// stylo.ly (Dec 2026): Vercel production ran without NODE_ENV, so the server thought it was in
// development and returned the sign-in code to the browser. VERCEL_ENV=production is production now.
describe('Vercel production without NODE_ENV never shows the sign-in code', () => {
  const VERCEL_PROD = {
    VERCEL: '1',
    VERCEL_ENV: 'production',
    DATABASE_URL: TEST_DB,
    PUBLIC_SITE_URL: 'https://stylo.ly',
    MEDIA_STORAGE: 'supabase',
    SUPABASE_URL: 'https://x.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'k'.repeat(40),
    MESSAGING_PROVIDER: 'sms_http',
    SMS_HTTP_URL: 'https://dev.resala.ly/api/v1/pins',
    SMS_HTTP_TOKEN: 'secret',
    RATE_LIMITS: 'false',
  };

  it('is production: no echoed code, no dev header, secure defaults — and it still starts without OTP_PEPPER', () => {
    const c = loadConfig(VERCEL_PROD);
    assert.equal(c.env, 'production');
    assert.equal(c.auth.otpDevEcho, false);
    assert.equal(c.auth.devHeader, false);
    assert.notEqual(c.auth.otpPepper, 'stylo-dev-pepper-not-for-production');
    assert.equal(c.trustProxy, true);
  });

  it('a Vercel preview sending real SMS never echoes the code either', () => {
    const c = loadConfig({ ...VERCEL_PROD, VERCEL_ENV: 'preview' });
    assert.equal(c.auth.otpDevEcho, false);
  });

  it('the code request answers without devCode', async () => {
    const vapp = await buildApp({
      pool,
      config: loadConfig(VERCEL_PROD),
      logger: false,
      fetch: async () => new Response(JSON.stringify({ id: 'p', pin: '246810' }), { status: 201 }),
    });
    try {
      const res = await vapp.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: '0915550001' } });
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(res.json().channel, 'sms');
      assert.ok(!('devCode' in res.json()), res.body);
      assert.ok(!res.body.includes('246810'));
    } finally {
      await vapp.close();
    }
  });
});
