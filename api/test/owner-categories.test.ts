/**
 * Migrations 0018 + 0019 on a fresh database (no dev seed): the owner's number signs in to the back
 * office as general manager in every format, and makeup / skin care are main categories with their
 * sub-categories.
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
let pool: Pool;
let app: FastifyInstance;

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  app = await buildApp({ pool, config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB }), logger: false });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

const call = (url: string, payload: unknown, token?: string) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

describe('the owner is general manager on a new database (migration 0018)', () => {
  for (const phone of ['0913699762', '218913699762', '+218913699762']) {
    it(`signs in to /admin with ${phone}`, async () => {
      await pool.query(`DELETE FROM otp_codes`); // 30 s between codes for the same number
      const req = await call('/v1/auth/otp/request', { phone });
      assert.equal(req.statusCode, 200, req.body);
      const res = await call('/v1/auth/otp/verify', { phone, code: req.json().devCode, app: 'admin' });
      assert.equal(res.statusCode, 200, res.body);
      const me = await app.inject({ url: '/v1/admin/me', headers: { authorization: `Bearer ${res.json().token}` } });
      assert.equal(me.statusCode, 200, me.body);
      assert.equal(me.json().role?.key ?? me.json().roleKey ?? me.json().staff?.roleKey, 'super_admin', me.body);
    });
  }

  it('running the migration again changes nothing', async () => {
    await pool.query(await readFile(`${ROOT}migrations/0018_owner_general_manager.sql`, 'utf8'));
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM users u JOIN staff_members s ON s.user_id = u.id
        WHERE u.phone = '+218913699762' AND s.role_key = 'super_admin' AND s.is_active`,
    );
    assert.equal(rows[0].n, 1);
  });
});

describe('makeup and skin care main categories (migration 0019)', () => {
  it('both are main categories with their sub-categories; the old care sub-categories are gone', async () => {
    const { rows } = await pool.query<{ slug: string; parent: string | null }>(
      `SELECT c.slug, p.slug AS parent FROM categories c LEFT JOIN categories p ON p.id = c.parent_id`,
    );
    const subs = (parent: string) => rows.filter((r) => r.parent === parent).map((r) => r.slug).sort();
    assert.ok(rows.some((r) => r.slug === 'makeup' && r.parent === null));
    assert.ok(rows.some((r) => r.slug === 'skincare' && r.parent === null));
    assert.deepEqual(subs('makeup'), ['makeup-eyes', 'makeup-face', 'makeup-lips', 'makeup-palettes', 'makeup-tools']);
    assert.deepEqual(subs('skincare'), [
      'skincare-cleansers', 'skincare-eye', 'skincare-masks', 'skincare-moisturizers', 'skincare-serums', 'skincare-sun',
    ]);
    // «عناية بالشعر» became its own main category in 0021 (test/hair-care-categories.test.ts).
    assert.deepEqual(subs('care'), ['care-body', 'care-perfume']);
    assert.ok(!rows.some((r) => r.slug === 'care-makeup' || r.slug === 'care-skin'));
  });
});
