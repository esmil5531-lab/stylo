/**
 * The websites are not built yet: / and /admin/ explain how to build them instead of a bare 404,
 * while the API keeps answering.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';

let pool: Pool;
let app: FastifyInstance;

before(async () => {
  pool = createPool(TEST_DB);
  const empty = mkdtempSync(join(tmpdir(), 'stylo-empty-'));
  app = await buildApp({
    pool,
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, CUSTOMER_WEB_DIR: empty, ADMIN_WEB_DIR: empty }),
    logger: false,
  });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('websites not built', () => {
  it('/ explains how to build the customer site (Arabic, RTL, brand)', async () => {
    const res = await app.inject('/');
    assert.equal(res.statusCode, 503);
    assert.match(res.headers['content-type'] as string, /text\/html/);
    assert.ok(res.body.includes('<html lang="ar" dir="rtl">'));
    assert.ok(res.body.includes('كل ستايل في مكان واحد'));
    assert.ok(res.body.includes('npm run build:customer'));
    assert.equal((await app.inject('/product/abc')).statusCode, 503);
  });

  it('/admin/ explains how to build the back office', async () => {
    assert.equal((await app.inject('/admin')).statusCode, 302);
    const res = await app.inject('/admin/orders');
    assert.equal(res.statusCode, 503);
    assert.ok(res.body.includes('npm run build:admin'));
  });

  it('the API keeps answering', async () => {
    assert.equal((await app.inject('/health')).statusCode, 200);
    const missing = await app.inject('/v1/nope');
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.json().error.code, 'not_found');
  });

  it('outside tests the build folders default to the repo, wherever the server starts', () => {
    const cfg = loadConfig({ NODE_ENV: 'development' });
    assert.match(cfg.web.customerDir!, /mobile[\\/]dist$/);
    assert.match(cfg.web.adminDir!, /admin[\\/]dist$/);
  });
});

/** An Expo-style export; `script: false` mimics an index.html that lost its bundle <script>. */
function site(opts: { script: boolean; bundle: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), 'stylo-site-'));
  const js = '/_expo/static/js/web/entry-111aaa.js';
  const page = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><title data-rh="true"></title><meta charSet="utf-8"/></head><body><div id="root"></div>${
    opts.script ? `<script src="${js}" defer></script>` : ''
  }</body></html>`;
  writeFileSync(join(dir, 'index.html'), page);
  writeFileSync(join(dir, 'cart.html'), page);
  if (opts.bundle) {
    mkdirSync(join(dir, '_expo/static/js/web'), { recursive: true });
    writeFileSync(join(dir, '_expo/static/js/web/entry-111aaa.js'), 'console.log("stylo")');
  }
  return dir;
}

async function appFor(dir: string) {
  return buildApp({
    pool,
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, CUSTOMER_WEB_DIR: dir }),
    logger: false,
  });
}

describe('customer build problems', () => {
  it('a split build (route chunks) gets runtime → common → entry, in that order', async () => {
    const dir = site({ script: false, bundle: true });
    writeFileSync(join(dir, '_expo/static/js/web/__expo-metro-runtime-aaa.js'), '');
    writeFileSync(join(dir, '_expo/static/js/web/__common-bbb.js'), '');
    writeFileSync(join(dir, '_expo/static/js/web/cart-ccc.js'), '');
    const a = await appFor(dir);
    try {
      const html = (await a.inject('/')).body;
      const order = [...html.matchAll(/<script src="\/_expo\/static\/js\/web\/([^"]+)"/g)].map((m) => m[1]);
      assert.deepEqual(order, ['__expo-metro-runtime-aaa.js', '__common-bbb.js', 'entry-111aaa.js']);
    } finally {
      await a.close();
    }
  });

  it('a page without its bundle <script> gets it added (no more blank page)', async () => {
    const dir = site({ script: false, bundle: true });
    const a = await appFor(dir);
    try {
      const res = await a.inject('/');
      assert.equal(res.statusCode, 200);
      assert.ok(res.body.includes('<script src="/_expo/static/js/web/entry-111aaa.js" defer></script></body>'));
      const js = await a.inject('/_expo/static/js/web/entry-111aaa.js');
      assert.equal(js.statusCode, 200);
      assert.match(js.headers['content-type'] as string, /javascript/);
      const report = (await a.inject('/__stylo/site')).json();
      assert.equal(report.ok, true);
      assert.deepEqual(report.repairedScripts, ['/_expo/static/js/web/entry-111aaa.js']);
    } finally {
      await a.close();
    }
  });

  it("Expo's developer route list (/_sitemap) is not a public page", async () => {
    const dir = site({ script: true, bundle: true });
    writeFileSync(join(dir, '_sitemap.html'), '<html><body>Sitemap</body></html>');
    const a = await appFor(dir);
    try {
      const res = await a.inject('/_sitemap');
      assert.equal(res.statusCode, 404);
      assert.ok(!res.body.includes('Sitemap</body>'));
    } finally {
      await a.close();
    }
  });

  it('a normal page is served unchanged (one script)', async () => {
    const a = await appFor(site({ script: true, bundle: true }));
    try {
      const html = (await a.inject('/cart')).body;
      assert.equal(html.match(/entry-111aaa\.js/g)?.length, 1);
    } finally {
      await a.close();
    }
  });

  it('no JS bundle at all: explains the incomplete build instead of a blank page', async () => {
    const a = await appFor(site({ script: true, bundle: false }));
    try {
      const res = await a.inject('/');
      assert.equal(res.statusCode, 503);
      assert.ok(res.body.includes('غير مكتمل'));
      const report = (await a.inject('/__stylo/site')).json();
      assert.equal(report.ok, false);
      assert.match(report.problem, /no JS bundle/);
    } finally {
      await a.close();
    }
  });

  it('a rebuild while the server runs: new bundle and new HTML are served without restart', async () => {
    const dir = site({ script: true, bundle: true });
    const a = await appFor(dir);
    try {
      await a.inject('/');
      writeFileSync(join(dir, '_expo/static/js/web/entry-222bbb.js'), 'console.log("v2")');
      const later = new Date(Date.now() + 5000);
      writeFileSync(
        join(dir, 'index.html'),
        '<!DOCTYPE html><html><head><meta charSet="utf-8"/></head><body><script src="/_expo/static/js/web/entry-222bbb.js" defer></script></body></html>',
      );
      const { utimesSync } = await import('node:fs');
      utimesSync(join(dir, 'index.html'), later, later);
      assert.ok((await a.inject('/')).body.includes('entry-222bbb.js'));
      assert.equal((await a.inject('/_expo/static/js/web/entry-222bbb.js')).statusCode, 200);
    } finally {
      await a.close();
    }
  });
});

describe('on Vercel (serverless): files come from the CDN, the function serves pages only', () => {
  it('pages and the back office work without @fastify/static', async () => {
    const dir = site({ script: true, bundle: true });
    const adminDir = mkdtempSync(join(tmpdir(), 'stylo-admin-'));
    writeFileSync(join(adminDir, 'index.html'), '<!doctype html><title>STYLO ADMIN</title>');
    const a = await buildApp({
      pool,
      config: loadConfig({
        NODE_ENV: 'test',
        DATABASE_URL: TEST_DB,
        VERCEL: '1',
        MEDIA_STORAGE: 'supabase',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-not-real-000',
        CUSTOMER_WEB_DIR: dir,
        ADMIN_WEB_DIR: adminDir,
      }),
      logger: false,
    });
    try {
      for (const url of ['/', '/cart', '/admin/', '/admin/orders/123']) {
        const res = await a.inject(url);
        assert.equal(res.statusCode, 200, url);
        assert.match(res.headers['content-type'] as string, /text\/html/, url);
      }
      // The JS bundle is not served by the function (Vercel's CDN has it, see vercel-build.mjs).
      const js = await a.inject('/_expo/static/js/web/entry-111aaa.js');
      assert.doesNotMatch(js.body, /console\.log\("stylo"\)/);
      assert.equal((await a.inject('/v1/categories')).statusCode, 200);
    } finally {
      await a.close();
    }
  });
});
