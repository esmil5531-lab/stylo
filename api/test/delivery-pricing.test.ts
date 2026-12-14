/**
 * «التوصيل والعروض» (migration 0037): the Tripoli «سقف رسوم التوصيل», per-store / every-store
 * «عروض التوصيل» (fixed, %, free, free above an amount), what the cart, cards and store page show,
 * the order snapshot, the reports' «خصم التوصيل», and who may change them.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { offerFee, priceDelivery, type DeliveryOffer } from '../src/modules/delivery/delivery.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const ADMIN = '00000000-0000-0000-0000-000000000001';
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';
const SARA = '00000000-0000-0000-0000-000000000004';
const OPS = '00000000-0000-0000-0000-000000000006';
const SUPPORT = '00000000-0000-0000-0000-000000000007';
const LAURA = '10000000-0000-0000-0000-000000000001';
const LUNA = '10000000-0000-0000-0000-000000000004';

let pool: Pool;
let app: FastifyInstance;

function req(user: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown) {
  return app.inject({ method, url, payload: body as object, headers: { 'x-user-id': user } });
}
const hours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const offer = (extra: Record<string, unknown> = {}) => ({
  storeId: LAURA,
  title: 'توصيل مخفض لعرض لورا',
  kind: 'fixed',
  value: 5000,
  minSubtotal: null,
  startsAt: hours(-1),
  endsAt: hours(48),
  isActive: true,
  ...extra,
});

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
  });
});

after(async () => {
  await app?.close();
  await pool?.end();
});

describe('priceDelivery (pure)', () => {
  const o = (x: Partial<DeliveryOffer>): DeliveryOffer => ({
    id: x.id ?? 'o',
    title: x.title ?? 'عرض',
    kind: x.kind ?? 'fixed',
    value: x.value ?? 0,
    minSubtotal: x.minSubtotal ?? null,
    endsAt: '2027-01-01T00:00:00.000Z',
  });

  it('offer fees never exceed the fee nor go below zero', () => {
    assert.equal(offerFee({ kind: 'free', value: 0 }, 10000), 0);
    assert.equal(offerFee({ kind: 'fixed', value: 15000 }, 10000), 10000);
    assert.equal(offerFee({ kind: 'fixed', value: 4000 }, 10000), 4000);
    assert.equal(offerFee({ kind: 'percent', value: 50 }, 10000), 5000);
    assert.equal(offerFee({ kind: 'percent', value: 100 }, 10000), 0);
  });

  it('no cap, no offer = the store fee unchanged (current behaviour)', () => {
    assert.deepEqual(priceDelivery(10000, 50000, { cap: null, offers: [] }), {
      fee: 10000,
      baseFee: 10000,
      capped: false,
      offer: null,
      nextOffer: null,
    });
  });

  it('cap first, then the cheapest reached offer; an unreached cheaper one becomes the hint', () => {
    const pricing = {
      cap: 10000,
      offers: [o({ id: 'a', kind: 'percent', value: 50 }), o({ id: 'b', kind: 'free', minSubtotal: 300000 })],
    };
    const p = priceDelivery(15000, 200000, pricing);
    assert.equal(p.capped, true);
    assert.equal(p.fee, 5000); // 50 % of the capped 10 د.ل
    assert.equal(p.offer?.id, 'a');
    assert.deepEqual(p.nextOffer, { title: 'عرض', remaining: 100000, fee: 0 });
    const reached = priceDelivery(15000, 300000, pricing);
    assert.equal(reached.fee, 0);
    assert.equal(reached.offer?.id, 'b');
    assert.equal(reached.nextOffer, null);
    // A card (no cart yet) shows the best any cart could get.
    assert.equal(priceDelivery(15000, null, pricing).fee, 0);
    // A cap above the store fee changes nothing.
    assert.equal(priceDelivery(8000, 1, { cap: 10000, offers: [] }).capped, false);
  });
});

describe('«التوصيل والعروض» in the back office', () => {
  it('only the general manager and operations manager hold `delivery.pricing`', async () => {
    assert.equal((await req(ADMIN, 'GET', '/v1/admin/delivery-pricing')).statusCode, 200);
    assert.equal((await req(OPS, 'GET', '/v1/admin/delivery-pricing')).statusCode, 200);
    assert.equal((await req(SUPPORT, 'GET', '/v1/admin/delivery-pricing')).statusCode, 403);
    assert.equal((await req(LAURA_OWNER, 'GET', '/v1/admin/delivery-pricing')).statusCode, 403);
    assert.equal((await req(LAURA_OWNER, 'POST', '/v1/admin/delivery-offers', offer())).statusCode, 403);
    assert.equal(
      (await req(LAURA_OWNER, 'PUT', `/v1/admin/delivery-pricing/cities/${encodeURIComponent('طرابلس')}`, { maxFee: 1 }))
        .statusCode,
      403,
    );
  });

  it('lists Tripoli only (the served city) with no cap by default', async () => {
    const body = (await req(ADMIN, 'GET', '/v1/admin/delivery-pricing')).json();
    assert.deepEqual(body.cities, [{ city: 'طرابلس', maxFee: null }]);
    assert.deepEqual(body.offers, []);
    assert.ok(body.stores.some((s: { id: string }) => s.id === LAURA));
  });

  it('sets / clears the Tripoli cap; a city outside the delivery area is refused', async () => {
    const url = `/v1/admin/delivery-pricing/cities/${encodeURIComponent('طرابلس')}`;
    let res = await req(OPS, 'PUT', url, { maxFee: 10000 });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().cities, [{ city: 'طرابلس', maxFee: 10000 }]);
    res = await req(ADMIN, 'PUT', `/v1/admin/delivery-pricing/cities/${encodeURIComponent('بنغازي')}`, { maxFee: 5000 });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'city_not_served');
    const me = (await req(ADMIN, 'GET', '/v1/admin/me')).json();
    assert.deepEqual(me.deliveryCaps, [{ city: 'طرابلس', maxFee: 10000 }]);
  });

  it('validates offers: window, percent range, title', async () => {
    let res = await req(ADMIN, 'POST', '/v1/admin/delivery-offers', offer({ endsAt: hours(-2) }));
    assert.equal(res.json().error.code, 'invalid_window');
    res = await req(ADMIN, 'POST', '/v1/admin/delivery-offers', offer({ kind: 'percent', value: 150 }));
    assert.equal(res.json().error.code, 'invalid_percent');
    res = await req(ADMIN, 'POST', '/v1/admin/delivery-offers', offer({ title: 'x' }));
    assert.equal(res.statusCode, 400);
  });
});

describe('customers see the cap and the offers; orders keep them', () => {
  let offerId = '';
  let variantId = '';

  it('the cap lowers a store above it (LUNA 12 → 10 د.ل) on cards and the store page', async () => {
    const luna = (await req(SARA, 'GET', '/v1/stores/luna')).json();
    assert.equal(luna.deliveryFee, 12000);
    assert.deepEqual(luna.deliveryDeal, { fee: 10000, baseFee: 12000, title: null, minSubtotal: null, endsAt: null });
    const laura = (await req(SARA, 'GET', '/v1/stores/laura')).json();
    assert.equal(laura.deliveryDeal, null); // 10 د.ل = the cap: nothing to show
    const card = luna.products.find((p: { delivery: unknown }) => p.delivery);
    assert.equal(card.delivery.deal.fee, 10000);
  });

  it('a live store offer shows on its cards and lowers the cart fee', async () => {
    const res = await req(ADMIN, 'POST', '/v1/admin/delivery-offers', offer());
    assert.equal(res.statusCode, 201, res.body);
    offerId = res.json().id;
    assert.equal(res.json().state, 'live');
    assert.equal(res.json().exampleFee, 5000);

    const laura = (await req(SARA, 'GET', '/v1/stores/laura')).json();
    assert.equal(laura.deliveryDeal.fee, 5000);
    assert.equal(laura.deliveryDeal.title, 'توصيل مخفض لعرض لورا');

    await req(SARA, 'DELETE', '/v1/cart');
    variantId = (await pool.query(`SELECT id FROM product_variants WHERE sku = 'LAU-WRP-BRG-M'`)).rows[0].id;
    const cart = (await req(SARA, 'POST', '/v1/cart/items', { variantId, quantity: 1 })).json();
    assert.equal(cart.delivery.baseFee, 10000);
    assert.equal(cart.delivery.fee, 5000);
    assert.equal(cart.delivery.offer.id, offerId);
    assert.equal(cart.total, cart.subtotal + 5000);
  });

  it('free above an amount: the cart shows how much is left, then applies it', async () => {
    const cart0 = (await req(SARA, 'GET', '/v1/cart')).json();
    const res = await req(
      ADMIN,
      'POST',
      '/v1/admin/delivery-offers',
      offer({ storeId: null, title: 'توصيل مجاني فوق مبلغ', kind: 'free', minSubtotal: cart0.subtotal * 2 }),
    );
    assert.equal(res.statusCode, 201, res.body);
    let cart = (await req(SARA, 'GET', '/v1/cart')).json();
    assert.equal(cart.delivery.fee, 5000);
    assert.deepEqual(cart.delivery.nextOffer, { title: 'توصيل مجاني فوق مبلغ', remaining: cart0.subtotal, fee: 0 });
    // Cards keep the offer every cart gets (5 د.ل), not the conditional free one.
    assert.equal((await req(SARA, 'GET', '/v1/stores/laura')).json().deliveryDeal.fee, 5000);
    const fiona = (await req(SARA, 'GET', '/v1/stores/fiona')).json().deliveryDeal;
    assert.deepEqual([fiona.fee, fiona.minSubtotal], [0, cart0.subtotal * 2]);
    cart = (await req(SARA, 'POST', '/v1/cart/items', { variantId, quantity: 1 })).json();
    assert.equal(cart.delivery.fee, 0);
    assert.equal(cart.delivery.nextOffer, null);
    assert.equal(cart.total, cart.subtotal);
    // Stopped: back to the store offer.
    await req(OPS, 'PATCH', `/v1/admin/delivery-offers/${res.json().id}`, { isActive: false });
    cart = (await req(SARA, 'GET', '/v1/cart')).json();
    assert.equal(cart.delivery.fee, 5000);
  });

  it('checkout keeps the fee paid, the store fee and the offer; reports show «خصم التوصيل»', async () => {
    const cart = (await req(SARA, 'GET', '/v1/cart')).json();
    const res = await req(SARA, 'POST', '/v1/checkout', { expectedTotal: cart.total });
    assert.equal(res.statusCode, 201, res.body);
    assert.equal(res.json().deliveryFee, 5000);
    const o = (
      await pool.query(
        `SELECT shipping_fee, base_shipping_fee, delivery_offer_id, delivery_offer_title, total, subtotal FROM orders WHERE id = $1`,
        [res.json().id],
      )
    ).rows[0];
    assert.equal(Number(o.shipping_fee), 5000);
    assert.equal(Number(o.base_shipping_fee), 10000);
    assert.equal(o.delivery_offer_id, offerId);
    assert.equal(o.delivery_offer_title, 'توصيل مخفض لعرض لورا');
    assert.equal(Number(o.total), Number(o.subtotal) + 5000);

    const day = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);
    const report = (await req(ADMIN, 'GET', `/v1/admin/reports?from=${day}&to=${day}`)).json();
    assert.ok(report.summary.deliveryDiscount >= 5000, JSON.stringify(report.summary));
    const offers = (await req(ADMIN, 'GET', '/v1/admin/delivery-pricing')).json().offers;
    const used = offers.find((x: { id: string }) => x.id === offerId);
    assert.equal(used.ordersCount, 1);
    assert.equal(used.discountTotal, 5000);
  });

  it('the store sees its offers read-only, without Stylo totals', async () => {
    const res = await req(LAURA_OWNER, 'GET', '/v1/admin/my-store/delivery-pricing');
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.cap, 10000);
    assert.equal(body.offers.length, 1);
    assert.equal(body.offers[0].id, offerId);
    assert.equal(body.offers[0].discountTotal, undefined);
    assert.equal(
      (await req(LAURA_OWNER, 'PATCH', `/v1/admin/delivery-offers/${offerId}`, { isActive: false })).statusCode,
      403,
    );
  });

  it('a stopped or expired offer is gone for customers; the order keeps it', async () => {
    const res = await req(ADMIN, 'PATCH', `/v1/admin/delivery-offers/${offerId}`, { endsAt: hours(-0.5) });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().state, 'expired');
    const laura = (await req(SARA, 'GET', '/v1/stores/laura')).json();
    assert.equal(laura.deliveryDeal, null);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM orders WHERE delivery_offer_id = $1`, [offerId]);
    assert.equal(rows[0].n, 1);
  });

  it('without any cap or offer the cart is exactly as before', async () => {
    await req(ADMIN, 'PUT', `/v1/admin/delivery-pricing/cities/${encodeURIComponent('طرابلس')}`, { maxFee: null });
    await req(SARA, 'DELETE', '/v1/cart');
    const v = (await pool.query(`SELECT v.id FROM product_variants v JOIN products p ON p.id = v.product_id
                                  WHERE p.store_id = $1 AND v.stock_qty > 0 AND p.status = 'active' LIMIT 1`, [LUNA])).rows[0].id;
    const cart = (await req(SARA, 'POST', '/v1/cart/items', { variantId: v, quantity: 1 })).json();
    assert.equal(cart.delivery.fee, 12000);
    assert.equal(cart.delivery.baseFee, 12000);
    assert.equal(cart.delivery.offer, null);
    assert.equal(cart.delivery.capped, false);
  });
});
