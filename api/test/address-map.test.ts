/**
 * «عنوان جديد» on the map (migration 0031): the customer drops a pin (GPS, drag or a pasted Google
 * Maps link) inside Tripoli; the neighbourhood is named automatically; the order keeps the pin and
 * a Google Maps link that the driver, the store and Stylo's staff open in one tap.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { inTripoli, nearestDistrict } from '../src/lib/geo.js';
import { googleMapsLinkOf, isGoogleMapsHost, parseMapsLocation, readMapsPage, resolveMapsLocation } from '../src/lib/maps-link.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const OPS = '00000000-0000-0000-0000-000000000006';
const SALEM = '00000000-0000-0000-0000-000000000013';
const LAURA_OWNER_STORE = '10000000-0000-0000-0000-000000000001';
const DRESS = '30000000-0000-0000-0000-000000000001'; // أزياء لورا, طرابلس
const ANDALUS = { lat: 32.8741, lng: 13.1162 };
const SHORT = 'https://maps.app.goo.gl/AbCdEf123';

let pool: Pool;
let app: FastifyInstance;
let customer = '';
const fetched: string[] = [];

/** Fake network: the short link redirects to a full Google Maps URL; anything else fails the test. */
async function fakeFetch(url: string): Promise<Response> {
  fetched.push(url);
  if (url === SHORT) {
    return new Response(null, {
      status: 302,
      headers: { location: `https://www.google.com/maps/place/Andalus/@${ANDALUS.lat},${ANDALUS.lng},17z` },
    });
  }
  throw new Error(`unexpected request to ${url}`);
}

const as = (user: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-user-id': user }, ...(payload === undefined ? {} : { payload: payload as object }) });

const base = { label: 'البيت', recipientName: 'هالة اختبار', phone: '0917000111' };

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  app = await buildApp({
    pool,
    config: loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, AUTH_DEV_HEADER: 'true' }),
    logger: false,
    fetch: fakeFetch,
  });
  const u = await pool.query(
    `INSERT INTO users (full_name, phone, role) VALUES ('هالة', '+218917000111', 'customer') RETURNING id`,
  );
  customer = u.rows[0].id;
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('Google Maps share links (maps.app.goo.gl) of every kind', () => {
  const PIN = { lat: 32.8872, lng: 13.1913 };
  const html = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
  const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });
  /** A fake Google: each URL answers as listed; anything else fails the test. */
  const google = (routes: Record<string, () => Response>) => {
    const calls: { url: string; ua: string }[] = [];
    const f = async (url: string, init: RequestInit) => {
      calls.push({ url, ua: String((init.headers as Record<string, string>)['user-agent']) });
      const r = routes[url];
      if (!r) throw new Error(`unexpected request to ${url}`);
      return r();
    };
    return { f, calls };
  };

  it('a named place: short link → ?q=<name>&ftid=… → page with the preview image', async () => {
    const short = 'https://maps.app.goo.gl/2F2E4npqUFabc?g_st=aw';
    const q = 'https://maps.google.com/maps?q=%D9%85%D8%AA%D8%AC%D8%B1+%D9%84%D9%88%D8%B1%D8%A7&ftid=0x13a8:0x1b2&entry=gps';
    const www = 'https://www.google.com/maps?q=%D9%85%D8%AA%D8%AC%D8%B1&ftid=0x13a8:0x1b2&entry=gps';
    const g = google({
      [short]: () => redirect(q),
      [q]: () => redirect(www),
      [www]: () =>
        html(
          '<html><head><meta content="https://maps.google.com/maps/api/staticmap?center=32.8872%2C13.1913&amp;zoom=16&amp;size=900x900" itemprop="image"></head></html>',
        ),
    });
    assert.deepEqual(await resolveMapsLocation(short, g.f), PIN);
    assert.equal(g.calls.length, 3);
    assert.doesNotMatch(g.calls[0]!.ua, /Android|Mobile/); // a desktop browser gets plain redirects
  });

  it('a dropped pin (degrees in the address), the consent page and pages with only embedded state', async () => {
    const short = 'https://maps.app.goo.gl/Pin1';
    const g = google({
      [short]: () => redirect("https://www.google.com/maps/place/32%C2%B053'13.9%22N+13%C2%B011'28.7%22E/data=!4m2"),
    });
    const p = await resolveMapsLocation(short, g.f);
    assert.ok(p && Math.abs(p.lat - 32.887194) < 1e-5 && Math.abs(p.lng - 13.191306) < 1e-5, JSON.stringify(p));

    const consent = 'https://maps.app.goo.gl/Consent';
    const g2 = google({
      [consent]: () =>
        redirect('https://consent.google.com/m?continue=https://www.google.com/maps/place/X/@32.8872,13.1913,17z&gl=LY'),
    });
    assert.deepEqual(await resolveMapsLocation(consent, g2.f), PIN);

    const state = 'https://maps.app.goo.gl/State';
    const page = 'https://www.google.com/maps?q=Laura&ftid=0x1:0x2';
    const g3 = google({
      [state]: () => redirect(page),
      [page]: () => html('<script>window.APP_INITIALIZATION_STATE=[[[1234.5,13.1913,32.8872],[0,0,0],[1024,768],13.1]];</script>'),
    });
    assert.deepEqual(await resolveMapsLocation(state, g3.f), PIN);
  });

  it('a short link answering with a page that points on (no redirect), and loops stop', async () => {
    const short = 'https://maps.app.goo.gl/Page';
    const full = 'https://www.google.com/maps/place/X/data=!3m1!4b1!4m6!3m5!8m2!3d32.8872!4d13.1913';
    const g = google({ [short]: () => html(`<meta http-equiv="refresh" content="0; url=${full.replace(/&/g, '&amp;')}">`) });
    assert.deepEqual(await resolveMapsLocation(short, g.f), PIN);

    const a = 'https://maps.app.goo.gl/LoopA';
    const b = 'https://www.google.com/maps?q=nothing';
    const loop = google({ [a]: () => redirect(b), [b]: () => redirect(a) });
    assert.equal(await resolveMapsLocation(a, loop.f), null);
    // A redirect that leaves Google is never followed.
    const evil = google({ 'https://maps.app.goo.gl/Evil': () => redirect('https://evil.example/@32.8,13.1') });
    assert.equal(await resolveMapsLocation('https://maps.app.goo.gl/Evil', evil.f), null);
    assert.equal(evil.calls.length, 1);
  });

  it('degrees typed by hand are understood', () => {
    const p = parseMapsLocation(`32°53'13.9"N 13°11'28.7"E`);
    assert.ok(p && Math.abs(p.lat - 32.887194) < 1e-5);
  });
});

describe('reading a pin from what the customer pastes', () => {
  it('understands the common Google Maps link forms and plain coordinates', () => {
    const cases = [
      'https://www.google.com/maps?q=32.8872,13.1913',
      'https://www.google.com/maps/search/?api=1&query=32.8872%2C13.1913',
      'https://www.google.com/maps/@32.8872,13.1913,15z',
      'https://www.google.com/maps/place/X/@32.5,13.0,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d32.8872!4d13.1913',
      'https://maps.google.com/?ll=32.8872,13.1913',
      '32.8872, 13.1913',
      '٣٢٫٨٨٧٢، ١٣٫١٩١٣'.replace(/٫/g, '.'),
    ];
    for (const c of cases) assert.deepEqual(parseMapsLocation(c), { lat: 32.8872, lng: 13.1913 }, c);
    assert.equal(parseMapsLocation('شارع عمر المختار'), null);
    assert.equal(parseMapsLocation('https://example.com/page'), null);
  });

  it('follows a short link only on Google hosts', async () => {
    fetched.length = 0;
    assert.deepEqual(await resolveMapsLocation(`شاهد موقعي ${SHORT}`, fakeFetch), ANDALUS);
    assert.deepEqual(fetched, [SHORT]);
    fetched.length = 0;
    assert.equal(await resolveMapsLocation('https://evil.example/maps', fakeFetch), null);
    assert.equal(await resolveMapsLocation('http://maps.app.goo.gl/x', fakeFetch), null); // https only
    assert.equal(await resolveMapsLocation('https://169.254.169.254/latest', fakeFetch), null);
    assert.deepEqual(fetched, []);
    assert.equal(isGoogleMapsHost('maps.app.goo.gl'), true);
    assert.equal(isGoogleMapsHost('google.com.evil.example'), false);
  });

  it('knows Tripoli and names the nearest neighbourhood', () => {
    assert.equal(inTripoli(ANDALUS), true);
    assert.equal(nearestDistrict(ANDALUS), 'الأندلس');
    assert.equal(inTripoli({ lat: 32.1167, lng: 20.0667 }), false); // بنغازي
    assert.equal(nearestDistrict({ lat: 32.1167, lng: 20.0667 }), null);
  });
});

describe('POST /v1/me/addresses/locate', () => {
  it('returns the pin, its neighbourhood and whether Stylo delivers there', async () => {
    const res = await as(customer, 'POST', '/v1/me/addresses/locate', { link: SHORT });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json(), { location: ANDALUS, inArea: true, district: 'الأندلس' });
    const far = (await as(customer, 'POST', '/v1/me/addresses/locate', { link: '32.1167,20.0667' })).json();
    assert.equal(far.inArea, false);
    assert.equal(far.district, null);
  });

  it('explains an unreadable link, and needs an account', async () => {
    const bad = await as(customer, 'POST', '/v1/me/addresses/locate', { link: 'بيتنا قرب الجامع' });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.json().error.code, 'location_not_found');
    const anon = await app.inject({ method: 'POST', url: '/v1/me/addresses/locate', payload: { link: SHORT } });
    assert.equal(anon.statusCode, 401);
  });
});

describe('an address picked on the map', () => {
  let addressId = '';

  it('saves the pin: city طرابلس, neighbourhood named, Google Maps link, no street needed', async () => {
    const res = await as(customer, 'POST', '/v1/me/addresses', { ...base, location: ANDALUS, landmark: 'بوابة خضراء' });
    assert.equal(res.statusCode, 201, res.body);
    const a = res.json();
    addressId = a.id;
    assert.equal(a.city, 'طرابلس');
    assert.equal(a.district, 'الأندلس');
    assert.equal(a.street, null);
    assert.deepEqual(a.location, ANDALUS);
    assert.equal(a.mapsUrl, `https://www.google.com/maps/search/?api=1&query=${ANDALUS.lat},${ANDALUS.lng}`);
  });

  it('refuses a pin outside Tripoli and an address with neither pin nor street', async () => {
    const far = await as(customer, 'POST', '/v1/me/addresses', { ...base, location: { lat: 32.1167, lng: 20.0667 } });
    assert.equal(far.statusCode, 400);
    assert.equal(far.json().error.code, 'outside_delivery_area');
    const none = await as(customer, 'POST', '/v1/me/addresses', base);
    assert.equal(none.statusCode, 400);
    assert.equal(none.json().error.code, 'location_required');
  });

  it('moving the pin renames the neighbourhood', async () => {
    const moved = { lat: 32.8945, lng: 13.1802 }; // ميدان الشهداء
    const res = await as(customer, 'PATCH', `/v1/me/addresses/${addressId}`, { location: moved });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().district, 'ميدان الشهداء');
    await as(customer, 'PATCH', `/v1/me/addresses/${addressId}`, { location: ANDALUS });
  });

  it('the order keeps the pin + link: customer map is exact, driver/store/staff open Google Maps', async () => {
    const product = (await as(customer, 'GET', `/v1/products/${DRESS}`)).json();
    const variant = product.variants.find((v: { stock: number }) => v.stock > 0);
    assert.equal((await as(customer, 'POST', '/v1/cart/items', { variantId: variant.id })).statusCode, 200);
    const placed = await as(customer, 'POST', '/v1/checkout', { addressId });
    assert.equal(placed.statusCode, 201, placed.body);
    const orderId = placed.json().orders?.[0]?.id ?? placed.json().id;
    const link = `https://www.google.com/maps/search/?api=1&query=${ANDALUS.lat},${ANDALUS.lng}`;

    const mine = (await as(customer, 'GET', `/v1/orders/${orderId}`)).json();
    assert.equal(mine.shippingAddress.maps_url, link);
    assert.equal(mine.shippingAddress.lat, ANDALUS.lat);
    assert.deepEqual(mine.route.home, { lat: 32.874, lng: 13.116, district: 'الأندلس' });

    // The store's team sees the link on its order page.
    const storeOwner = (
      await pool.query(`SELECT user_id FROM staff_members WHERE store_id = $1 AND role_key = 'store_owner' LIMIT 1`, [
        LAURA_OWNER_STORE,
      ])
    ).rows[0]?.user_id;
    assert.ok(storeOwner, 'Laura has an owner');
    const page = (await as(storeOwner, 'GET', `/v1/admin/orders/${orderId}`)).json();
    assert.equal(page.shippingAddress.maps_url, link);

    // Stylo confirms, assigns a driver: the driver card and the WhatsApp message carry the link.
    assert.equal((await as(OPS, 'POST', `/v1/admin/orders/${orderId}/status`, { to: 'confirmed' })).statusCode, 200);
    assert.equal((await as(OPS, 'POST', `/v1/admin/orders/${orderId}/driver`, { driverId: SALEM })).statusCode, 200);
    const card = (await as(SALEM, 'GET', '/v1/driver/orders')).json().active.find((o: { id: string }) => o.id === orderId);
    assert.ok(card, 'the order is in driver mode');
    assert.equal(card.dropoff.mapsUrl, link);
    assert.equal(card.dropoff.lat, ANDALUS.lat);
    const staffPage = (await as(OPS, 'GET', `/v1/admin/orders/${orderId}`)).json();
    assert.ok(staffPage.driverContact.text.includes(link), staffPage.driverContact.text);

    const ops = (await as(OPS, 'GET', '/v1/admin/operations')).json();
    const row = (ops.orders as { id: string; location: { approx: boolean }; address: { mapsUrl: string } }[]).find(
      (o) => o.id === orderId,
    );
    assert.ok(row, 'the order is on the operations screen');
    assert.equal(row.location.approx, false);
    assert.equal(row.address.mapsUrl, link);
  });
});

describe('Google default world view and kept links', () => {
  it('never takes the default view (USA) of an unresolved place page for a pin', () => {
    const html =
      '<meta content="https://maps.google.com/maps/api/staticmap?center=37.0625%2C-95.677068&amp;zoom=4" itemprop="image">' +
      '<script>window.APP_INITIALIZATION_STATE=[[[2.6E7,-95.677068,37.06250000000001],[0,0,0]]]</script>';
    assert.equal(readMapsPage(html).location, null);
    // A real pin further down the page is still found.
    const pinned = html + '<meta content="https://maps.google.com/maps/api/staticmap?markers=32.8872%2C13.1913&amp;zoom=15">';
    assert.deepEqual(readMapsPage(pinned).location, { lat: 32.8872, lng: 13.1913 });
  });

  it('keeps only https Google Maps links', () => {
    assert.equal(googleMapsLinkOf('شوف https://maps.app.goo.gl/AbC123 هنا'), 'https://maps.app.goo.gl/AbC123');
    assert.equal(googleMapsLinkOf('https://www.google.com/maps/place/X/@32.8,13.1,17z'), 'https://www.google.com/maps/place/X/@32.8,13.1,17z');
    assert.equal(googleMapsLinkOf('https://goo.gl/maps/AbC'), 'https://goo.gl/maps/AbC');
    assert.equal(googleMapsLinkOf('https://goo.gl/AbC'), null);
    assert.equal(googleMapsLinkOf('https://www.google.com/url?q=https://evil.example'), null);
    assert.equal(googleMapsLinkOf('http://maps.app.goo.gl/AbC'), null);
    assert.equal(googleMapsLinkOf('https://evil.example/maps'), null);
    assert.equal(googleMapsLinkOf('32.8872, 13.1913'), null);
  });
});
