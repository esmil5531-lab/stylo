/**
 * «تكليف المهام» (migration 0035): the general manager gives a staff member the «products» task
 * (add, edit and publish products) on top of their role; it shows in /admin/me, opens the product
 * endpoints, stays inside a store employee's store, cannot be self-assigned or handed out by
 * someone lacking its permissions, and is removed as easily. Quick publish checks photo/category.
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
const ADMIN = '00000000-0000-0000-0000-000000000001';
const SUPPORT = '00000000-0000-0000-0000-000000000007';
const STORE_MANAGER = '00000000-0000-0000-0000-000000000008';
const LAURA = '10000000-0000-0000-0000-000000000001';
const WOMEN = '20000000-0000-0000-0000-000000000001';

let pool: Pool;
let app: FastifyInstance;

function call(user: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: unknown) {
  return app.inject({ method, url: `/v1/admin${url}`, payload: payload as object, headers: { 'x-user-id': user } });
}

const draft = (extra: Record<string, unknown> = {}) => ({
  storeId: LAURA,
  categoryId: WOMEN,
  nameAr: 'فستان تجربة المهام',
  basePrice: 150_000,
  status: 'draft',
  images: ['https://images.unsplash.com/photo-1?w=800'],
  variants: [{ size: 'M', stock: 3 }],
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

describe('«تكليف المهام»: the products task', () => {
  let productId = '';

  it('without the task, support has no products', async () => {
    const me = (await call(SUPPORT, 'GET', '/me')).json();
    assert.deepEqual(me.tasks, []);
    assert.ok(!me.permissions.includes('products.write'));
    assert.equal((await call(SUPPORT, 'POST', '/products', draft())).statusCode, 403);
    assert.equal((await call(SUPPORT, 'GET', '/product-stores')).statusCode, 403);
  });

  it('the roles list describes the tasks; unknown tasks are refused', async () => {
    const roles = (await call(ADMIN, 'GET', '/roles')).json();
    assert.deepEqual(roles.tasks[0], {
      key: 'products',
      label: 'إضافة وتعديل ونشر المنتجات',
      permissions: ['products.read', 'products.write'],
    });
    assert.equal((await call(ADMIN, 'PATCH', `/staff/${SUPPORT}`, { tasks: ['finance'] })).statusCode, 400);
  });

  it('the general manager gives it; support then adds, edits and publishes products of any store', async () => {
    const res = await call(ADMIN, 'PATCH', `/staff/${SUPPORT}`, { tasks: ['products'] });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().tasks, ['products']);
    assert.equal(res.json().role.key, 'customer_support', 'the role is unchanged');

    const me = (await call(SUPPORT, 'GET', '/me')).json();
    assert.deepEqual(me.tasks, ['products']);
    assert.ok(me.permissions.includes('products.write'));
    assert.ok(!me.permissions.includes('staff.write'), 'only the task permissions are added');

    const stores = (await call(SUPPORT, 'GET', '/product-stores')).json().items;
    assert.ok(stores.length > 1);
    assert.deepEqual(Object.keys(stores[0]).sort(), ['city', 'id', 'name', 'status']);

    const created = await call(SUPPORT, 'POST', '/products', draft());
    assert.equal(created.statusCode, 201, created.body);
    productId = created.json().id;
    assert.equal(created.json().status, 'draft');

    const published = await call(SUPPORT, 'PATCH', `/products/${productId}/status`, { status: 'active' });
    assert.equal(published.statusCode, 200, published.body);
    assert.equal(published.json().status, 'active');
    const shop = await app.inject({ method: 'GET', url: `/v1/products/${productId}` });
    assert.equal(shop.statusCode, 200, 'customers see it once published');

    const hidden = await call(SUPPORT, 'PATCH', `/products/${productId}/status`, { status: 'draft' });
    assert.equal(hidden.json().status, 'draft');
    assert.equal((await app.inject({ method: 'GET', url: `/v1/products/${productId}` })).statusCode, 404);
  });

  it('publishing needs a photo, a category and a size', async () => {
    const bare = await call(SUPPORT, 'POST', '/products', draft({ images: [], categoryId: null }));
    assert.equal(bare.statusCode, 201, bare.body);
    const res = await call(SUPPORT, 'PATCH', `/products/${bare.json().id}/status`, { status: 'active' });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'cannot_publish');
    assert.match(res.json().error.message, /صورة واحدة على الأقل، القسم/);
  });

  it('nobody changes their own tasks, and only holders of its permissions hand it out', async () => {
    const self = await call(ADMIN, 'PATCH', `/staff/${ADMIN}`, { tasks: ['products'] });
    assert.equal(self.statusCode, 403);

    // A role that may manage staff but not products cannot give (or take) the products task.
    await pool.query(
      `INSERT INTO staff_roles (key, name_ar, permissions, store_scoped, sort_order)
       VALUES ('hr_test', 'موارد بشرية', ARRAY['staff.read','staff.write'], false, 99)`,
    );
    await pool.query(`UPDATE staff_members SET role_key = 'hr_test' WHERE user_id = '00000000-0000-0000-0000-000000000006'`);
    const hr = '00000000-0000-0000-0000-000000000006';
    assert.equal((await call(hr, 'PATCH', `/staff/${STORE_MANAGER}`, { tasks: ['products'] })).statusCode, 403);
    assert.equal((await call(hr, 'PATCH', `/staff/${SUPPORT}`, { jobTitle: 'دعم' })).statusCode, 403);
  });

  it('a store employee with the task stays inside their store', async () => {
    const res = await call(ADMIN, 'PATCH', `/staff/${STORE_MANAGER}`, { tasks: ['products'] });
    assert.equal(res.statusCode, 200, res.body);
    const stores = (await call(STORE_MANAGER, 'GET', '/product-stores')).json().items;
    assert.equal(stores.length, 1);
    assert.equal(stores[0].id, res.json().store.id);
    if (stores[0].id !== LAURA) {
      assert.equal((await call(STORE_MANAGER, 'PATCH', `/products/${productId}/status`, { status: 'active' })).statusCode, 404);
    }
  });

  it('taking the task away closes the products again', async () => {
    const res = await call(ADMIN, 'PATCH', `/staff/${SUPPORT}`, { tasks: [] });
    assert.deepEqual(res.json().tasks, []);
    assert.equal((await call(SUPPORT, 'POST', '/products', draft())).statusCode, 403);
    assert.equal((await call(SUPPORT, 'PATCH', `/products/${productId}/status`, { status: 'active' })).statusCode, 403);
  });

  it('new staff can be created with the task', async () => {
    const res = await call(ADMIN, 'POST', '/staff', {
      fullName: 'مدخلة منتجات',
      phone: '0915550123',
      roleKey: 'customer_support',
      tasks: ['products'],
    });
    assert.equal(res.statusCode, 201, res.body);
    assert.deepEqual(res.json().tasks, ['products']);
  });
});
