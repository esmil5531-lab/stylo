/**
 * «الزوار والضغطات» + «التقرير اليومي» (migration 0040): anonymous visit events from the app and the
 * website, the full report for Stylo (analytics.view), one store's numbers for its owner
 * (analytics.store, own store only), the daily roll-up that keeps the numbers after the raw events
 * are deleted, and nothing counted for robots or the team's own accounts.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { planLaunchReset } from '../src/lib/launch-reset.js';
import { cleanSource, rollupAnalytics } from '../src/modules/analytics/analytics.service.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const ADMIN = '00000000-0000-0000-0000-000000000001';
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';
const SARA = '00000000-0000-0000-0000-000000000004';
const OPS = '00000000-0000-0000-0000-000000000006';
const SUPPORT = '00000000-0000-0000-0000-000000000007';
const LAURA_MANAGER = '00000000-0000-0000-0000-000000000008';
const LAURA = '10000000-0000-0000-0000-000000000001';
const CHIC = '10000000-0000-0000-0000-000000000006';
const LAURA_PRODUCT = '30000000-0000-0000-0000-000000000001';
const CHIC_PRODUCT = '30000000-0000-0000-0000-000000000009';
const LOOK = '40000000-0000-0000-0000-000000000001';
const VISITOR_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const VISITOR_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const SESSION_A = 'aaaaaaaa-1111-4000-8000-000000000001';
const SESSION_B = 'bbbbbbbb-1111-4000-8000-000000000002';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const DAY = '2026-12-10';

let pool: Pool;
let app: FastifyInstance;
let clock = new Date(`${DAY}T10:00:00Z`); // 12:00 in Tripoli
let banner = '';

function send(batch: object, headers: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url: '/v1/events', payload: batch, headers: { 'user-agent': UA, ...headers } });
}
function as(user: string, url: string) {
  return app.inject({ method: 'GET', url, headers: { 'x-user-id': user } });
}
const count = async () => Number((await pool.query(`SELECT count(*) FROM analytics_events`)).rows[0].count);

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  banner = (await pool.query(`SELECT id FROM banners ORDER BY sort_order LIMIT 1`)).rows[0].id;
  app = await buildApp({
    pool,
    config: loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB,
      AUTH_DEV_HEADER: 'true',
      ANALYTICS: 'true',
      PUBLIC_SITE_URL: 'https://www.stylo.ly',
    }),
    now: () => clock,
    logger: false,
  });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('collecting visits', () => {
  it('keeps the referrer host only and never our own site', () => {
    assert.equal(cleanSource('https://l.facebook.com/l.php?u=xyz'), 'facebook.com');
    assert.equal(cleanSource('https://www.google.com/search?q=stylo'), 'google.com');
    assert.equal(cleanSource('https://www.stylo.ly/product/1', 'stylo.ly'), null);
    assert.equal(cleanSource('javascript:alert(1)'), null);
  });

  it('refuses malformed batches', async () => {
    assert.equal((await send({ visitorId: 'x', sessionId: SESSION_A, platform: 'web', events: [{ kind: 'page_view' }] })).statusCode, 400);
    assert.equal(
      (await send({ visitorId: VISITOR_A, sessionId: SESSION_A, platform: 'web', events: [{ kind: 'hack' }] })).statusCode,
      400,
    );
    const many = Array.from({ length: 31 }, () => ({ kind: 'page_view', screen: 'home' }));
    assert.equal((await send({ visitorId: VISITOR_A, sessionId: SESSION_A, platform: 'web', events: many })).statusCode, 400);
    assert.equal(await count(), 0);
  });

  it('does not count robots nor the team (staff, store owners)', async () => {
    const batch = { visitorId: VISITOR_A, sessionId: SESSION_A, platform: 'web', events: [{ kind: 'page_view', screen: 'home' }] };
    assert.equal((await send(batch, { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' })).statusCode, 204);
    assert.equal((await send(batch, { 'user-agent': 'Mozilla/5.0 HeadlessChrome/120' })).statusCode, 204);
    assert.equal((await send(batch, { 'x-user-id': ADMIN })).statusCode, 204);
    assert.equal((await send(batch, { 'x-user-id': LAURA_OWNER })).statusCode, 204);
    assert.equal(await count(), 0);
    assert.equal(Number((await pool.query(`SELECT count(*) FROM analytics_visitors`)).rows[0].count), 0);
  });

  it('records anonymous visits; ids that do not exist are dropped', async () => {
    const a = await send({
      visitorId: VISITOR_A,
      sessionId: SESSION_A,
      platform: 'web',
      events: [
        { kind: 'page_view', screen: 'home', source: 'https://l.facebook.com/l.php?u=1' },
        { kind: 'banner_view', bannerId: banner },
        { kind: 'banner_click', bannerId: banner },
        { kind: 'page_view', screen: 'product' },
        { kind: 'product_view', productId: LAURA_PRODUCT },
        { kind: 'product_view', productId: '99999999-0000-4000-8000-000000000000' },
        { kind: 'add_to_cart', productId: LAURA_PRODUCT },
        { kind: 'search', q: '  فستان   سهرة ' },
        { kind: 'look_view', lookId: LOOK },
        { kind: 'checkout_start' },
      ],
    }, { 'x-user-id': SARA });
    assert.equal(a.statusCode, 204);
    const b = await send({
      visitorId: VISITOR_B,
      sessionId: SESSION_B,
      platform: 'android',
      events: [
        { kind: 'page_view', screen: 'home' },
        { kind: 'store_view', storeSlug: 'chic' },
        { kind: 'store_view', storeSlug: 'no-such-store' },
        { kind: 'category_view', category: 'women' },
        { kind: 'product_view', productId: CHIC_PRODUCT },
      ],
    });
    assert.equal(b.statusCode, 204);
    assert.equal(await count(), 13);
    const rows = (await pool.query(`SELECT kind, store_id::text, signed_in, source, query FROM analytics_events`)).rows;
    // The store comes from the product / look / slug, never from what the app claims.
    assert.ok(rows.filter((r) => r.kind === 'product_view' || r.kind === 'add_to_cart' || r.kind === 'look_view')
      .every((r) => r.store_id === LAURA || r.store_id === CHIC));
    assert.equal(rows.find((r) => r.kind === 'store_view')!.store_id, CHIC);
    assert.equal(rows.find((r) => r.source)!.source, 'facebook.com');
    assert.equal(rows.find((r) => r.kind === 'search')!.query, 'فستان سهرة');
    assert.ok(rows.filter((r) => r.signed_in).length === 9); // Sara's device, signed in — but no user id stored
    const cols = (await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'analytics_events'`)).rows.map((r) => r.column_name);
    assert.ok(!cols.includes('user_id') && !cols.includes('ip'));
  });
});

describe('reports', () => {
  it('gives Stylo the full report: visitors, funnel, peak hour, banners, searches', async () => {
    const r = await as(ADMIN, `/v1/admin/analytics?from=${DAY}&to=${DAY}`);
    assert.equal(r.statusCode, 200);
    const j = r.json();
    assert.equal(j.summary.visitors, 2);
    assert.equal(j.summary.newVisitors, 2);
    assert.equal(j.summary.uniqueVisitors, 2);
    assert.equal(j.summary.sessions, 2);
    assert.equal(j.summary.pageViews, 3);
    assert.equal(j.summary.webVisitors, 1);
    assert.equal(j.summary.appVisitors, 1);
    assert.equal(j.summary.peakHour, 12); // Tripoli time
    assert.deepEqual(j.funnel.map((s: { count: number }) => s.count).slice(0, 4), [2, 2, 1, 1]);
    assert.equal(j.funnel[2].ofPrevious, 50);
    assert.equal(j.banners[0].id, banner);
    assert.equal(j.banners[0].ctr, 100);
    assert.equal(j.topSearches[0].query, 'فستان سهرة');
    assert.equal(j.topProducts.find((p: { id: string }) => p.id === LAURA_PRODUCT).addToCart, 1);
    assert.equal(j.topStores.length, 2);
    assert.equal(j.topLooks[0].views, 1);
    assert.equal(j.topCategories[0].slug, 'women');
    assert.deepEqual(j.sources, [{ source: 'facebook.com', visits: 1 }]);
    assert.equal(j.daily.length, 1);
    assert.equal(j.hourly[12], 2);
    // Operations manager has it too; support and stores do not.
    assert.equal((await as(OPS, `/v1/admin/analytics?from=${DAY}&to=${DAY}`)).statusCode, 200);
    assert.equal((await as(SUPPORT, `/v1/admin/analytics`)).statusCode, 403);
    assert.equal((await as(LAURA_OWNER, `/v1/admin/analytics`)).statusCode, 403);
  });

  it('gives a store owner their own store only', async () => {
    const own = await as(LAURA_OWNER, `/v1/admin/analytics/store?from=${DAY}&to=${DAY}&storeId=${CHIC}`);
    assert.equal(own.statusCode, 200);
    const j = own.json();
    assert.equal(j.store.id, LAURA); // the storeId of another store is ignored
    assert.equal(j.summary.productViews, 1);
    assert.equal(j.summary.addToCart, 1);
    assert.equal(j.summary.visitors, 1);
    assert.equal(j.topProducts[0].id, LAURA_PRODUCT);
    assert.ok(!('funnel' in j) && !('banners' in j) && !('hourly' in j));
    assert.equal((await as(LAURA_MANAGER, `/v1/admin/analytics/store`)).statusCode, 403);
    assert.equal((await as(SUPPORT, `/v1/admin/analytics/store?storeId=${CHIC}`)).statusCode, 403);
    assert.equal((await as(OPS, `/v1/admin/analytics/store`)).statusCode, 400);
    const chic = (await as(OPS, `/v1/admin/analytics/store?from=${DAY}&to=${DAY}&storeId=${CHIC}`)).json();
    assert.equal(chic.summary.storeViews, 1);
    assert.equal(chic.summary.productViews, 1);
  });

  it('keeps the daily numbers after the raw events are deleted', async () => {
    clock = new Date('2026-12-12T02:00:00Z');
    const first = await rollupAnalytics(pool, clock, 90);
    assert.ok(first.summedDays >= 1);
    const again = await rollupAnalytics(pool, clock, 90); // safe to run twice
    assert.equal(again.purgedEvents, 0);
    const day = (await pool.query(`SELECT visitors, cart_adders, hourly[13] AS noon FROM analytics_daily WHERE day = $1`, [DAY])).rows[0];
    assert.deepEqual(day, { visitors: 2, cart_adders: 1, noon: 2 });
    assert.ok((await planLaunchReset(pool)).visitorDays >= 1);

    clock = new Date('2027-04-01T02:00:00Z'); // > 90 days later
    const late = await rollupAnalytics(pool, clock, 90);
    assert.equal(late.purgedEvents, 13);
    assert.equal(await count(), 0);
    const j = (await as(ADMIN, `/v1/admin/analytics?from=${DAY}&to=${DAY}`)).json();
    assert.equal(j.summary.visitors, 2);
    assert.equal(j.summary.cartAdders, 1);
    assert.equal(j.summary.uniqueVisitors, null); // older than the raw events kept
    assert.equal(j.listsFrom, null);
    const store = (await as(LAURA_OWNER, `/v1/admin/analytics/store?from=${DAY}&to=${DAY}`)).json();
    assert.equal(store.summary.productViews, 1);
    assert.equal(store.summary.addToCart, 1);
  });
});
