/**
 * Hosting without a lasting process (Vercel): the scheduled jobs behind /v1/internal/cron/*,
 * guarded by CRON_SECRET, and the Vercel-only configuration rules.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { inBackground } from '../src/lib/background.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const SECRET = 'cron-secret-for-tests-0123456789';
let pool: Pool;
let app: FastifyInstance;

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  app = await buildApp({
    pool,
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, CRON_SECRET: SECRET, PENDING_AUTO_CANCEL_MINUTES: '30' }),
    logger: false,
  });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

const cron = (job: string, auth?: string) =>
  app.inject({ method: 'GET', url: `/v1/internal/cron/${job}`, headers: auth ? { authorization: auth } : {} });

describe('scheduled jobs (Vercel Cron)', () => {
  it('refuses calls without the right secret', async () => {
    assert.equal((await cron('daily')).statusCode, 401);
    assert.equal((await cron('daily', 'Bearer wrong-secret-0000000000000000')).statusCode, 401);
    assert.equal((await cron('daily', SECRET)).statusCode, 401); // the «Bearer » prefix is required
  });

  it('runs the daily clean-up', async () => {
    await pool.query(
      `INSERT INTO otp_codes (phone, code_hash, expires_at, created_at)
       VALUES ('+218910009999', 'x', now() - interval '3 days', now() - interval '3 days')`,
    );
    const res = await cron('daily', `Bearer ${SECRET}`);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().ok, true);
    assert.ok(res.json().otpCodes >= 1);
    const left = await pool.query(`SELECT 1 FROM otp_codes WHERE phone = '+218910009999'`);
    assert.equal(left.rowCount, 0);
  });

  it('cancels pending orders older than PENDING_AUTO_CANCEL_MINUTES', async () => {
    const { rows } = await pool.query(
      `UPDATE orders SET placed_at = now() - interval '2 hours'
        WHERE id = (SELECT id FROM orders WHERE status = 'pending' ORDER BY placed_at LIMIT 1) RETURNING id`,
    );
    assert.equal(rows.length, 1, 'the seed has a pending order');
    const res = await cron('auto-cancel', `Bearer ${SECRET}`);
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(res.json().cancelled >= 1);
    const order = await pool.query('SELECT status FROM orders WHERE id = $1', [rows[0].id]);
    assert.equal(order.rows[0].status, 'cancelled');
  });

  it('does not exist without CRON_SECRET', async () => {
    const plain = await buildApp({ pool, config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB }), logger: false });
    try {
      const res = await plain.inject({ method: 'GET', url: '/v1/internal/cron/daily', headers: { authorization: `Bearer ${SECRET}` } });
      assert.equal(res.statusCode, 404);
    } finally {
      await plain.close();
    }
  });
});

describe('Vercel configuration', () => {
  it('needs Supabase Storage for photos and uses a small pool and a 4 MB upload limit', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'development', VERCEL: '1' }), /MEDIA_STORAGE=supabase/);
    const cfg = loadConfig({
      NODE_ENV: 'development',
      VERCEL: '1',
      MEDIA_STORAGE: 'supabase',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-not-real-000',
    });
    assert.equal(cfg.serverless, true);
    assert.equal(cfg.database.poolMax, 3);
    assert.equal(cfg.media.maxBytes, 4 * 1_048_576);
    const server = loadConfig({ NODE_ENV: 'development' });
    assert.equal(server.serverless, false);
    assert.equal(server.database.poolMax, 10);
    assert.equal(server.media.maxBytes, 10 * 1_048_576);
  });

  it('hands background work to Vercel waitUntil when the platform provides it', async () => {
    const kept: Promise<unknown>[] = [];
    const key = Symbol.for('@vercel/request-context');
    (globalThis as Record<symbol, unknown>)[key] = { get: () => ({ waitUntil: (p: Promise<unknown>) => kept.push(p) }) };
    try {
      inBackground(Promise.resolve(1));
      assert.equal(kept.length, 1);
    } finally {
      delete (globalThis as Record<symbol, unknown>)[key];
    }
    inBackground(Promise.resolve(2)); // a normal server: nothing to call, no error
  });
});
