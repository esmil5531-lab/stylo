/**
 * «كمّل اللوك» by audience (migration 0024): رجال مع رجال، نساء مع نساء، أطفال مع أطفال — curated looks
 * first, then a smart fallback from the same store; never mixing audiences, kids' boys/girls, or stores;
 * adding one piece, the whole look or every suggested piece keeps the one-store cart.
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { fitsAudience, kidsGroup, lookAudience } from '../src/lib/audience.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const GM = '00000000-0000-0000-0000-000000000001';
const CUSTOMER = '00000000-0000-0000-0000-000000000004';
const LAURA_OWNER = '00000000-0000-0000-0000-000000000002';

let pool: Pool;
let app: FastifyInstance;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, user: string | null = CUSTOMER) =>
  app.inject({
    method,
    url,
    headers: user ? { 'x-user-id': user } : {},
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

const idOf = async (name: string) =>
  (await pool.query<{ id: string }>(`SELECT id FROM products WHERE name_ar = $1`, [name])).rows[0]!.id;

type Piece = { id: string; name: string; audience: string; store: { id: string }; options: { variantId: string; size: string | null }[] };
type Ctl = { items: Piece[]; source: string; audience: string; audienceLabel: string; look: { slug: string; title: string } | null; store: { id: string; name: string } | null };

async function ctl(name: string): Promise<Ctl & { productStore: string }> {
  const id = await idOf(name);
  const res = await req('GET', `/v1/products/${id}/complete-the-look`, undefined, null);
  assert.equal(res.statusCode, 200, res.body);
  const store = (await pool.query(`SELECT store_id FROM products WHERE id = $1`, [id])).rows[0].store_id as string;
  return { ...(res.json() as Ctl), productStore: store };
}

function assertOneStore(r: Ctl & { productStore: string }) {
  for (const p of r.items) assert.equal(p.store.id, r.productStore, `${p.name} is from another store`);
}

before(async () => {
  pool = createPool(TEST_DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
  await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
  // The Tripoli demo catalogue has men's, women's and kids' looks and pieces.
  await pool.query(await readFile(`${ROOT}seeds/demo_tripoli.sql`, 'utf8'));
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

describe('audience rules', () => {
  it('fits: men/women take unisex, kids take only kids', () => {
    assert.ok(fitsAudience('men', 'men') && fitsAudience('men', 'unisex'));
    assert.ok(!fitsAudience('men', 'women') && !fitsAudience('women', 'kids'));
    assert.ok(fitsAudience('kids', 'kids') && !fitsAudience('kids', 'unisex') && !fitsAudience('kids', 'men'));
    assert.equal(lookAudience(['women', 'unisex', 'women']), 'women');
    assert.equal(lookAudience(['unisex', 'unisex']), 'unisex');
    assert.equal(kidsGroup(null, 'صندل بناتي'), 'girls');
    assert.equal(kidsGroup('kids-boys', 'طقم'), 'boys');
    assert.equal(kidsGroup(null, 'حذاء رياضي للأطفال'), null);
  });

  it('migration 0024 guesses each product audience from its category and name', async () => {
    const { rows } = await pool.query<{ name_ar: string; audience: string }>(
      `SELECT name_ar, audience FROM products WHERE name_ar = ANY($1)`,
      [['قميص أكسفورد كحلي', 'فستان ملفوف عنابي', 'حذاء رياضي للأطفال', 'صندل بناتي', 'نظارة شمسية سوداء', 'كعب عريض أسود']],
    );
    const a = Object.fromEntries(rows.map((r) => [r.name_ar, r.audience]));
    assert.deepEqual(a, {
      'قميص أكسفورد كحلي': 'men',
      'فستان ملفوف عنابي': 'women',
      'حذاء رياضي للأطفال': 'kids',
      'صندل بناتي': 'kids',
      'نظارة شمسية سوداء': 'unisex',
      'كعب عريض أسود': 'women',
    });
  });
});

describe('product page «كمّل اللوك»', () => {
  it('men: a men’s shirt gets men’s (or unisex) pieces of its look, same store', async () => {
    const r = await ctl('قميص أكسفورد كحلي');
    assert.equal(r.audience, 'men');
    assert.equal(r.audienceLabel, 'رجالي');
    assert.equal(r.source, 'look');
    assert.equal(r.look?.slug, 'men-office-classic');
    assert.ok(r.items.length >= 3);
    for (const p of r.items) assert.ok(['men', 'unisex'].includes(p.audience), `${p.name} is ${p.audience}`);
    assertOneStore(r);
    // Sizes in stock are there for the size chips.
    assert.ok(r.items.every((p) => p.options.length > 0));
  });

  it('women: a women’s dress never gets men’s or kids’ pieces', async () => {
    const r = await ctl('فستان ملفوف عنابي');
    assert.equal(r.audience, 'women');
    assert.ok(r.items.length >= 3);
    for (const p of r.items) assert.ok(['women', 'unisex'].includes(p.audience), `${p.name} is ${p.audience}`);
    assertOneStore(r);
  });

  it('kids: a kids’ set gets only kids’ pieces (no adult sneakers or backpack)', async () => {
    const r = await ctl('طقم جينز للأطفال');
    assert.equal(r.audience, 'kids');
    assert.equal(r.look?.slug, 'kids-back-to-school');
    const names = r.items.map((p) => p.name);
    assert.ok(names.includes('حذاء رياضي للأطفال'));
    assert.ok(!names.includes('حذاء رياضي أبيض') && !names.includes('حقيبة ظهر سوداء'));
    for (const p of r.items) assert.equal(p.audience, 'kids', p.name);
    assertOneStore(r);
  });

  it('kids fallback: a boys’ t-shirt (no look) gets kids’ pieces but nothing for girls', async () => {
    const r = await ctl('تيشيرت ولادي مطبوع');
    assert.equal(r.source, 'suggested');
    assert.equal(r.look, null);
    const names = r.items.map((p) => p.name);
    assert.ok(names.length >= 3, names.join('، '));
    assert.ok(!names.some((n) => n.includes('بناتي')), names.join('، '));
    for (const p of r.items) assert.equal(p.audience, 'kids');
  });

  it('fallback for a piece without a look: shoes, bag, watch… of the same store and audience', async () => {
    // Take the blazer out of every look: its suggestions come from the store's men’s catalogue.
    const blazer = await idOf('بليزر رجالي كحلي');
    const saved = await pool.query(`DELETE FROM look_items WHERE product_id = $1 RETURNING *`, [blazer]);
    try {
      const r = await ctl('بليزر رجالي كحلي');
      assert.equal(r.source, 'suggested');
      for (const p of r.items) assert.ok(['men', 'unisex'].includes(p.audience), `${p.name} is ${p.audience}`);
      assertOneStore(r);
      const cats = new Set(
        (await pool.query(
          `SELECT COALESCE(pc.slug, c.slug) AS main FROM products p JOIN categories c ON c.id = p.category_id
             LEFT JOIN categories pc ON pc.id = c.parent_id WHERE p.id = ANY($1::uuid[])`,
          [r.items.map((p) => p.id)],
        )).rows.map((x) => x.main as string),
      );
      assert.ok(cats.has('shoes') && cats.has('watches'), [...cats].join(','));
    } finally {
      for (const row of saved.rows) {
        await pool.query(`INSERT INTO look_items (look_id, product_id, position) VALUES ($1, $2, $3)`, [
          row.look_id,
          row.product_id,
          row.position,
        ]);
      }
    }
  });

  it('unknown product → empty answer with `items` for older apps', async () => {
    const res = await req('GET', '/v1/products/00000000-0000-0000-0000-00000000dead/complete-the-look');
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json().items, []);
    assert.equal(res.json().source, 'none');
  });
});

describe('looks by audience', () => {
  it('home groups looks by نساء / رجال / أطفال without mixing', async () => {
    const home = (await req('GET', '/v1/home', undefined, null)).json();
    for (const aud of ['women', 'men', 'kids'] as const) {
      assert.ok(home.looks[aud].length > 0, aud);
      for (const look of home.looks[aud]) {
        assert.equal(look.audience, aud);
        for (const p of look.items) assert.ok(fitsAudience(aud, p.audience), `${look.slug}: ${p.name}`);
      }
    }
    assert.ok(home.featuredLook, 'older apps keep their featured look');
  });

  it('GET /v1/looks?audience=kids lists kids’ looks only', async () => {
    const res = await req('GET', '/v1/looks?audience=kids', undefined, null);
    const slugs = res.json().items.map((l: { slug: string }) => l.slug).sort();
    assert.deepEqual(slugs, ['girls-eid-day', 'kids-back-to-school']);
  });

  it('a piece whose audience no longer fits is left out of the look and its cart', async () => {
    const backpack = await idOf('حقيبة ظهر مدرسية للأطفال');
    await pool.query(`UPDATE products SET audience = 'unisex' WHERE id = $1`, [backpack]);
    try {
      const look = (await req('GET', '/v1/looks/kids-back-to-school', undefined, null)).json();
      assert.ok(!look.items.some((p: Piece) => p.id === backpack));
      await req('DELETE', '/v1/cart');
      const add = await req('POST', '/v1/looks/kids-back-to-school/add-to-cart', { replaceCart: true });
      assert.equal(add.statusCode, 200, add.body);
      const names = add.json().cart.items.map((i: { name: string }) => i.name);
      assert.ok(!names.includes('حقيبة ظهر مدرسية للأطفال'), names.join('، '));
    } finally {
      await pool.query(`UPDATE products SET audience = 'kids' WHERE id = $1`, [backpack]);
    }
  });
});

describe('adding from «كمّل اللوك»', () => {
  it('adds every suggested piece with the sizes picked, in one store cart', async () => {
    await req('DELETE', '/v1/cart');
    const r = await ctl('طقم جينز للأطفال');
    const sneakers = r.items.find((p) => p.name === 'حذاء رياضي للأطفال')!;
    const size32 = sneakers.options.find((o) => o.size === '32')!;
    const res = await req('POST', '/v1/cart/items/bulk', {
      items: r.items.map((p) => (p.id === sneakers.id ? { productId: p.id, variantId: size32.variantId } : { productId: p.id })),
    });
    assert.equal(res.statusCode, 200, res.body);
    const cart = res.json().cart;
    const lines = cart.items as { name: string; size: string | null }[];
    assert.equal(cart.store.id, r.productStore);
    assert.equal(lines.length, r.items.length);
    assert.equal(lines.find((l) => l.name === 'حذاء رياضي للأطفال')!.size, '32');
    assert.deepEqual(res.json().skippedProductIds, []);
  });

  it('another store’s pieces ask first (one store per cart), then replace it', async () => {
    const r = await ctl('فستان ملفوف عنابي'); // أزياء لورا — the cart holds ستايلو كولكشن
    const items = r.items.map((p) => ({ productId: p.id }));
    const conflict = await req('POST', '/v1/cart/items/bulk', { items });
    assert.equal(conflict.statusCode, 409);
    assert.equal(conflict.json().error.code, 'cart_store_conflict');
    const ok = await req('POST', '/v1/cart/items/bulk', { items, replaceCart: true });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().cart.store.id, r.productStore);
  });

  it('refuses pieces of two stores and empty / too many lists', async () => {
    const a = await idOf('فستان ملفوف عنابي');
    const b = await idOf('قميص أكسفورد كحلي');
    const mixed = await req('POST', '/v1/cart/items/bulk', { items: [{ productId: a }, { productId: b }] });
    assert.equal(mixed.statusCode, 400);
    assert.equal(mixed.json().error.code, 'mixed_stores');
    assert.equal((await req('POST', '/v1/cart/items/bulk', { items: [] })).statusCode, 400);
  });

  it('a guest can add the pieces too (no sign-in before checkout)', async () => {
    const guest = await app.inject({ method: 'POST', url: '/v1/auth/guest' });
    assert.ok([200, 201].includes(guest.statusCode), guest.body);
    const token = guest.json().token as string;
    const r = await ctl('قميص أكسفورد كحلي');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/cart/items/bulk',
      headers: { authorization: `Bearer ${token}` },
      payload: { items: r.items.slice(0, 2).map((p) => ({ productId: p.id })) },
    });
    assert.equal(res.statusCode, 200, res.body);
  });
});

describe('back office', () => {
  it('a look cannot mix audiences', async () => {
    const dress = await idOf('فستان ملفوف عنابي');
    const kidsShoes = await idOf('حذاء رياضي للأطفال');
    const res = await req(
      'POST',
      '/v1/admin/looks',
      { storeId: '10000000-0000-0000-0000-000000000001', title: 'مختلط', productIds: [dress, await idOf('حقيبة يد بيج')] },
      GM,
    );
    assert.equal(res.statusCode, 201, res.body);
    const mixed = await req(
      'POST',
      '/v1/admin/looks',
      { storeId: '10000000-0000-0000-0000-000000000003', title: 'أطفال وكبار', productIds: [kidsShoes, await idOf('حقيبة ظهر سوداء')] },
      GM,
    );
    assert.equal(mixed.statusCode, 400);
    assert.equal(mixed.json().error.code, 'look_mixed_audience');
  });

  it('a store sets a product audience, or «تلقائي» guesses it again', async () => {
    const id = await idOf('نظارة شمسية سوداء');
    const current = (await req('GET', `/v1/admin/products/${id}`, undefined, LAURA_OWNER)).json();
    assert.equal(current.audience, 'unisex');
    const body = {
      categoryId: null,
      nameAr: current.nameAr,
      basePrice: current.basePrice,
      status: current.status,
      images: current.images,
      variants: current.variants.map((v: { id: string; stock: number; size: string | null; colorName: string | null }) => ({
        id: v.id,
        stock: v.stock,
        size: v.size,
        colorName: v.colorName,
      })),
    };
    const set = await req('PUT', `/v1/admin/products/${id}`, { ...body, audience: 'women' }, LAURA_OWNER);
    assert.equal(set.statusCode, 200, set.body);
    assert.equal(set.json().audience, 'women');
    const kept = await req('PUT', `/v1/admin/products/${id}`, body, LAURA_OWNER); // older form: unchanged
    assert.equal(kept.json().audience, 'women');
    const auto = await req('PUT', `/v1/admin/products/${id}`, { ...body, audience: null }, LAURA_OWNER);
    assert.equal(auto.json().audience, 'unisex');
  });
});
