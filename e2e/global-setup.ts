import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import pg from 'pg';

import { api, apiLogin, BASE, PHONES, simpleLauraProduct } from './helpers';

/**
 * Before the journeys:
 * - the server must answer (/health), with an up-to-date database;
 * - pending sign-in codes are cleared when the database is reachable (E2E_DATABASE_URL or
 *   DATABASE_URL), so a quick re-run does not hit «30 s between codes»;
 * - Sara (customer) and the general manager sign in once through the API: they only prepare data
 *   (orders, driver assignment); the journeys themselves sign in through the screens.
 */
export default async function globalSetup() {
  const health = await fetch(`${BASE}/health`).catch(() => null);
  if (!health?.ok) {
    throw new Error(`no healthy Stylo server at ${BASE} (${health?.status ?? 'not reachable'}): run npm start (and npm run db:reset)`);
  }
  await checkCustomerSite();
  const url = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_dev';
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    await client.query('DELETE FROM otp_codes');
  } catch (err) {
    console.warn(`[e2e] could not clear sign-in codes (${(err as Error).message}); a re-run within 30 s may be refused`);
  } finally {
    await client.end().catch(() => {});
  }
  // Journey 1 needs: a Laura product in stock (delivered in Tripoli) and a guest session.
  const product = await simpleLauraProduct();
  const detail = await api<{ delivery: unknown }>('GET', `/products/${product.id}`);
  if (!detail.delivery) {
    throw new Error('«أزياء لورا» has no delivery estimate: طرابلس must be in service_cities (npm run db:migrate, npm run db:reset)');
  }
  await api('POST', '/auth/guest').catch((err: Error) => {
    throw new Error(`the server refused a guest session (${err.message.slice(0, 160)}): restart it (npm start), or set GUEST_MAX_PER_IP_HOUR=1000`);
  });

  const sara = await apiLogin(PHONES.sara);
  const admin = await apiLogin(PHONES.superAdmin, 'admin');
  await writeFile(join(__dirname, '.tokens.json'), JSON.stringify({ sara: sara.token, admin: admin.token }));
}

/**
 * The customer site must be built and complete, and its first load is slow on some machines
 * (antivirus, a synced folder): fetch the page and its bundles once so journey 1 does not pay it.
 */
async function checkCustomerSite() {
  const site = await fetch(`${BASE}/__stylo/site`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (site && !site.ok) {
    throw new Error(`the customer site is not built or incomplete (${JSON.stringify(site).slice(0, 300)}): run npm run build:customer`);
  }
  const home = await fetch(`${BASE}/`);
  const html = await home.text();
  if (!home.ok) throw new Error(`GET / → ${home.status}: run npm run build:customer and restart the server`);
  const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]!);
  if (!scripts.length) throw new Error('the customer page has no script: run npm run build:customer');
  for (const src of scripts) {
    const r = await fetch(new URL(src, BASE));
    if (!r.ok) throw new Error(`customer bundle ${src} → ${r.status}: run npm run build:customer`);
    await r.arrayBuffer();
  }
  await fetch(`${BASE}/admin/`).then((r) => r.text()).catch(() => '');
}
