/**
 * «كلمة مرور الطاقم» (migration 0038): staff, store owners and drivers set a password after their
 * first code sign-in and then sign in without SMS; customers never get one; wrong passwords lock
 * the account (a code still works); «نسيت كلمة المرور؟» = code + new password, other devices out;
 * back-office sessions last 30 days from their last use; the general manager needs a code every
 * 30 days. Only a scrypt hash is stored.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { hashPassword, passwordProblem, verifyPassword } from '../src/lib/password.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));

const GM = '0910000001';
const OWNER = '0910000002';
const SARA = '0910000004';
const OPS = '0910000006';
const DRIVER = '0910000011';
const PASS = 'Laura-Shop-2026';

let pool: Pool;
let app: FastifyInstance;
let clock = new Date('2026-12-15T08:00:00Z');
const tick = (seconds: number) => (clock = new Date(clock.getTime() + seconds * 1000));

function call(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, token?: string) {
  return app.inject({ method, url, payload: body as object, headers: token ? { authorization: `Bearer ${token}` } : {} });
}

async function codeLogin(phone: string, appName: 'admin' | 'customer' = 'admin') {
  tick(120);
  const req = await call('POST', '/v1/auth/otp/request', { phone });
  assert.equal(req.statusCode, 200, req.body);
  const res = await call('POST', '/v1/auth/otp/verify', { phone, code: req.json().devCode, app: appName });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}
const login = (phone: string, password: string, appName: 'admin' | 'customer' = 'admin') =>
  call('POST', '/v1/auth/password/login', { phone, password, app: appName });

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  app = await buildApp({
    pool,
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB }),
    logger: false,
    now: () => clock,
  });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('password hashing and rules', () => {
  it('stores a salted scrypt hash, never the password', async () => {
    const a = await hashPassword(PASS);
    const b = await hashPassword(PASS);
    assert.match(a, /^scrypt\$15\$8\$1\$/);
    assert.notEqual(a, b); // own salt each time
    assert.ok(!a.includes(PASS));
    assert.equal(await verifyPassword(PASS, a), true);
    assert.equal(await verifyPassword('laura-shop-2026', a), false);
    assert.equal(await verifyPassword(PASS, 'legacy-value'), false);
  });

  it('refuses short, common and phone-number passwords', () => {
    assert.ok(passwordProblem('abc123', '+218910000002'));
    assert.ok(passwordProblem('12345678', null));
    assert.ok(passwordProblem('Password', null));
    assert.ok(passwordProblem('aaaaaaaaa', null));
    assert.ok(passwordProblem('0910000002', '+218910000002'));
    assert.equal(passwordProblem(PASS, '+218910000002'), null);
  });
});

describe('team accounts set a password, then sign in without a code', () => {
  let ownerToken = '';

  it('first code sign-in asks the store owner for a password; customers never', async () => {
    const owner = await codeLogin(OWNER);
    assert.equal(owner.passwordSetupRequired, true);
    ownerToken = owner.token;
    assert.equal((await call('GET', '/v1/admin/me', undefined, ownerToken)).json().passwordSet, false);

    const sara = await codeLogin(SARA, 'customer');
    assert.equal(sara.passwordSetupRequired, false);
    assert.equal((await call('GET', '/v1/me', undefined, sara.token)).json().passwordSetupRequired, false);
    const res = await call('PUT', '/v1/auth/password', { password: PASS }, sara.token);
    assert.equal(res.statusCode, 403);
  });

  it('a weak password is refused; a good one is saved as a hash only', async () => {
    let res = await call('PUT', '/v1/auth/password', { password: '0910000002' }, ownerToken);
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'weak_password');
    res = await call('PUT', '/v1/auth/password', { password: PASS }, ownerToken);
    assert.equal(res.statusCode, 200, res.body);
    const { rows } = await pool.query(`SELECT password_hash FROM users WHERE phone = '+218910000002'`);
    assert.match(rows[0].password_hash, /^scrypt\$/);
    assert.equal((await call('GET', '/v1/admin/me', undefined, ownerToken)).json().passwordSet, true);
  });

  it('signs in with phone + password: no code is created', async () => {
    const before = (await pool.query(`SELECT count(*)::int AS n FROM otp_codes`)).rows[0].n;
    const res = await login(OWNER, PASS);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().user.role, 'vendor');
    assert.equal((await call('GET', '/v1/admin/me', undefined, res.json().token)).statusCode, 200);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM otp_codes`)).rows[0].n, before);
  });

  it('one message for every failure: wrong password, unknown number, customer', async () => {
    for (const [phone, pw] of [[OWNER, 'wrong-password'], ['0950001234', PASS], [SARA, PASS]] as const) {
      const res = await login(phone, pw);
      assert.equal(res.statusCode, 401);
      assert.equal(res.json().error.code, 'invalid_credentials');
    }
  });

  it('5 wrong passwords lock the account; a code unlocks it', async () => {
    for (let i = 0; i < 4; i++) assert.equal((await login(OWNER, `bad-${i}-xx`)).statusCode, 401);
    // 1 earlier + 4 = 5 → locked, even for the right password
    let res = await login(OWNER, PASS);
    assert.equal(res.statusCode, 429);
    assert.equal(res.json().error.code, 'password_locked');
    tick(16 * 60);
    assert.equal((await login(OWNER, PASS)).statusCode, 200); // the lock ends by itself
    for (let i = 0; i < 5; i++) await login(OWNER, `bad-${i}-yy`);
    assert.equal((await login(OWNER, PASS)).statusCode, 429);
    await codeLogin(OWNER); // «نسيت كلمة المرور؟»: a code always works and clears the lock
    assert.equal((await login(OWNER, PASS)).statusCode, 200);
  });

  it('forgot password: code + new password within 15 minutes, other devices signed out', async () => {
    const other = (await login(OWNER, PASS)).json().token;
    const fresh = await codeLogin(OWNER);
    assert.equal(fresh.passwordSetupRequired, false);
    const res = await call('PUT', '/v1/auth/password', { password: 'New-Laura-Pass-9' }, fresh.token);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal((await call('GET', '/v1/admin/me', undefined, other)).statusCode, 401);
    assert.equal((await call('GET', '/v1/admin/me', undefined, fresh.token)).statusCode, 200);
    assert.equal((await login(OWNER, PASS)).statusCode, 401);
    const now = (await login(OWNER, 'New-Laura-Pass-9')).json().token;
    // Later on, changing it needs the current password.
    tick(20 * 60);
    let change = await call('PUT', '/v1/auth/password', { password: 'Another-Pass-77' }, now);
    assert.equal(change.json().error.code, 'current_password_required');
    change = await call('PUT', '/v1/auth/password', { password: 'Another-Pass-77', currentPassword: 'New-Laura-Pass-9' }, now);
    assert.equal(change.statusCode, 200, change.body);
  });

  it('drivers sign in to the app with a password and keep the 180-day refresh', async () => {
    const first = await codeLogin(DRIVER, 'customer');
    assert.equal(first.passwordSetupRequired, true);
    assert.equal((await call('GET', '/v1/me', undefined, first.token)).json().passwordSetupRequired, true);
    assert.equal((await call('PUT', '/v1/auth/password', { password: 'Driver-Route-55' }, first.token)).statusCode, 200);
    const res = await login(DRIVER, 'Driver-Route-55', 'customer');
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(res.json().refreshToken);
    assert.equal(res.json().user.role, 'driver');
    // A driver is not staff: no back office.
    assert.equal((await login(DRIVER, 'Driver-Route-55', 'admin')).statusCode, 403);
  });
});

describe('sessions and the general manager', () => {
  it('back-office sessions last 30 days from their last use', async () => {
    const ops = await codeLogin(OPS);
    await call('PUT', '/v1/auth/password', { password: 'Ops-Desk-2026' }, ops.token);
    const token = (await login(OPS, 'Ops-Desk-2026')).json().token;
    for (let i = 0; i < 3; i++) {
      tick(20 * 86_400); // 60 days in total, used every 20 days
      assert.equal((await call('GET', '/v1/admin/me', undefined, token)).statusCode, 200);
    }
    tick(31 * 86_400); // unused for 31 days
    assert.equal((await call('GET', '/v1/admin/me', undefined, token)).statusCode, 401);
  });

  it('the general manager: password, plus a code every 30 days', async () => {
    const gm = await codeLogin(GM);
    assert.equal(gm.passwordSetupRequired, true);
    await call('PUT', '/v1/auth/password', { password: 'Manager-Stylo-88' }, gm.token);
    assert.equal((await login(GM, 'Manager-Stylo-88')).statusCode, 200); // code used minutes ago
    tick(31 * 86_400);
    // The session from 31 days ago ended with the 30 days, however often it was used.
    assert.equal((await call('GET', '/v1/admin/me', undefined, gm.token)).statusCode, 401);
    const res = await login(GM, 'Manager-Stylo-88');
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().error.code, 'second_factor_required');
    await codeLogin(GM);
    assert.equal((await login(GM, 'Manager-Stylo-88')).statusCode, 200);
  });
});
