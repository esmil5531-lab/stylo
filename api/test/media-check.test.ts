/**
 * «فحص تخزين الصور» (POST /v1/admin/media/check): general manager only; reports and, with `fix`,
 * repairs the Supabase bucket (missing → created public, private → public, WebP allowed), uploads a
 * test photo with the service key, opens it from its public link and deletes it.
 * Supabase Storage is faked in memory.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { checkMediaStorage } from '../src/lib/media-check.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const ADMIN = '00000000-0000-0000-0000-000000000001';
const SUPPORT = '00000000-0000-0000-0000-000000000007';
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';
const BASE = 'https://abcd.supabase.co/storage/v1/';
const KEY = 'service-role-key-for-tests-0123456789';

interface Bucket {
  public: boolean;
  allowed_mime_types: string[] | null;
}
const fake = { key: KEY, buckets: new Map<string, Bucket>(), files: new Map<string, string>(), calls: [] as string[] };

async function fakeStorage(url: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? 'GET';
  const path = url.slice(BASE.length);
  fake.calls.push(`${method} ${path}`);
  const headers = (init.headers ?? {}) as Record<string, string>;
  const send = (status: number, body: unknown = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  let m = /^object\/public\/([^/]+)\/(.+)$/.exec(path);
  if (m && method === 'GET') {
    const b = fake.buckets.get(m[1]!);
    return b?.public && fake.files.has(`${m[1]}/${m[2]}`) ? new Response('img', { status: 200 }) : send(400, { error: 'not found' });
  }
  if (headers.authorization !== `Bearer ${fake.key}`) return send(403, { message: 'invalid signature' });

  if ((m = /^bucket\/([^/]+)$/.exec(path))) {
    const b = fake.buckets.get(m[1]!);
    if (method === 'GET') return b ? send(200, { id: m[1], ...b }) : send(400, { statusCode: '404', error: 'Bucket not found' });
    if (method === 'PUT' && b) {
      Object.assign(b, JSON.parse(String(init.body)));
      return send(200);
    }
  }
  if (path === 'bucket' && method === 'POST') {
    const { id, public: isPublic } = JSON.parse(String(init.body));
    fake.buckets.set(id, { public: isPublic, allowed_mime_types: null });
    return send(200, { name: id });
  }
  if ((m = /^object\/([^/]+)\/(.+)$/.exec(path)) && method === 'POST') {
    const b = fake.buckets.get(m[1]!);
    const type = headers['content-type']!;
    if (!b) return send(400, { error: 'Bucket not found' });
    if (b.allowed_mime_types?.length && !b.allowed_mime_types.includes(type)) return send(415, { error: 'mime type not supported' });
    fake.files.set(`${m[1]}/${m[2]}`, type);
    return send(200);
  }
  if ((m = /^object\/([^/]+)$/.exec(path)) && method === 'DELETE') {
    for (const p of JSON.parse(String(init.body)).prefixes) fake.files.delete(`${m[1]}/${p}`);
    return send(200, []);
  }
  return send(404);
}

let pool: Pool;
let app: FastifyInstance;

function check(user: string, fix?: boolean) {
  return app.inject({
    method: 'POST',
    url: '/v1/admin/media/check',
    payload: fix === undefined ? {} : { fix },
    headers: { 'x-user-id': user },
  });
}

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  app = await buildApp({
    pool,
    config: loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB,
      AUTH_DEV_HEADER: 'true',
      MEDIA_STORAGE: 'supabase',
      SUPABASE_URL: 'https://abcd.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: KEY,
    }),
    logger: false,
    mediaFetch: (url, init) => fakeStorage(url, init),
  });
});

beforeEach(() => {
  fake.key = KEY;
  fake.buckets.clear();
  fake.files.clear();
  fake.calls = [];
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('«فحص تخزين الصور»', () => {
  it('is for the general manager only', async () => {
    assert.equal((await check(LAURA_OWNER)).statusCode, 403);
    assert.equal((await check(SUPPORT)).statusCode, 403);
    assert.equal(fake.calls.length, 0);
  });

  it('reports a missing bucket without changing anything', async () => {
    const res = await check(ADMIN);
    assert.equal(res.statusCode, 200, res.body);
    const r = res.json();
    assert.equal(r.ok, false);
    assert.equal(r.bucket, 'media');
    assert.equal(r.steps[0].key, 'bucket');
    assert.equal(r.steps[0].ok, false);
    assert.match(r.steps[0].detail, /غير موجودة/);
    assert.equal(fake.buckets.size, 0);
    assert.ok(!JSON.stringify(r).includes(KEY));
  });

  it('with fix: creates a public bucket, uploads a test photo, opens it publicly and deletes it', async () => {
    const r = (await check(ADMIN, true)).json();
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    assert.deepEqual(r.fixed, ['created']);
    assert.deepEqual(
      r.steps.map((s: { key: string }) => s.key),
      ['bucket', 'public', 'mime', 'upload', 'read', 'cleanup'],
    );
    assert.equal(fake.buckets.get('media')?.public, true);
    assert.equal(fake.files.size, 0, 'test photo deleted');
    assert.ok(fake.calls.some((c) => /^POST object\/media\/_check\/[0-9a-f-]+\.webp$/.test(c)));
  });

  it('an existing healthy bucket passes and is left as it is', async () => {
    fake.buckets.set('media', { public: true, allowed_mime_types: null });
    const r = (await check(ADMIN, true)).json();
    assert.equal(r.ok, true);
    assert.deepEqual(r.fixed, []);
    assert.ok(!fake.calls.some((c) => c.startsWith('PUT ') || c === 'POST bucket'));
  });

  it('a private bucket that refuses WebP: reported, then fixed', async () => {
    fake.buckets.set('media', { public: false, allowed_mime_types: ['image/png'] });
    const before = (await check(ADMIN)).json();
    assert.equal(before.ok, false);
    assert.equal(before.steps.find((s: { key: string }) => s.key === 'public').ok, false);
    assert.equal(before.steps.find((s: { key: string }) => s.key === 'mime').ok, false);
    assert.equal(before.steps.find((s: { key: string }) => s.key === 'upload').ok, false);

    const r = (await check(ADMIN, true)).json();
    assert.equal(r.ok, true, JSON.stringify(r.steps));
    assert.deepEqual(r.fixed, ['made_public', 'allowed_webp']);
    assert.deepEqual(fake.buckets.get('media'), { public: true, allowed_mime_types: ['image/png', 'image/webp'] });
  });

  it('a wrong service key is explained', async () => {
    fake.key = 'another-key';
    const r = (await check(ADMIN, true)).json();
    assert.equal(r.ok, false);
    assert.match(r.steps[0].detail, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.equal(fake.buckets.size, 0);
  });

  it('local disk storage: writes and removes a test photo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stylo-check-'));
    const r = await checkMediaStorage({ driver: 'local', localDir: dir, maxBytes: 1 }, fakeStorage, { fix: false });
    assert.equal(r.ok, true);
    assert.equal(r.driver, 'local');
    assert.deepEqual(await readdir(join(dir, '_check')), []);
  });
});
