import type { Pool } from 'pg';

import type { Queryable } from '../db.js';

/**
 * «تصفير الإطلاق» — wipes the test activity once, on launch day, so Stylo opens with clean numbers.
 * Prepared now, NEVER run during building/testing: `planLaunchReset` only counts; `runLaunchReset`
 * refuses without the exact confirmation phrase and is only called by `npm run launch:reset`.
 *
 * Always (activity): orders and everything hanging off them (items, history, returns, payouts,
 * custody settlements), reviews, carts, shared carts, ♡, sign-in codes, sessions, message log,
 * customers and guests (their addresses go with them), visitor statistics of the test period
 * (events, devices, daily summaries). Order / payout / settlement / return numbers
 * start again (100001, 1, 7001, 9001); products' sold count and ratings and stores' ratings go back to
 * zero; drivers go offline with no position.
 * Optional:
 *   demoCatalog — the seeded demo stores (ids 10000000-…) with their products, looks and staff
 *                 links, and banners nobody created in the back office (created_by IS NULL).
 *   demoPeople  — the seeded demo staff/driver/vendor accounts (ids 00000000-…), never the owner's
 *                 general manager (+218913699762) nor anyone still owning a store.
 * Kept: categories, roles, service cities, real stores and products, staff and drivers (unless
 * demoPeople), uploaded photos.
 */
export const LAUNCH_RESET_PHRASE = 'RESET-STYLO-FOR-LAUNCH';
const OWNER_PHONE = '+218913699762';
const DEMO_STORES = `id::text LIKE '10000000-0000-0000-0000-%'`;
const DEMO_USERS = `id::text LIKE '00000000-0000-0000-0000-%' AND phone IS DISTINCT FROM '${OWNER_PHONE}'`;

export interface LaunchResetOptions {
  demoCatalog?: boolean;
  demoPeople?: boolean;
}

export interface LaunchResetPlan {
  orders: number;
  returns: number;
  payouts: number;
  settlements: number;
  reviews: number;
  carts: number;
  sharedCarts: number;
  customers: number;
  guests: number;
  sessions: number;
  messages: number;
  /** «الزوار والضغطات» of the test period: raw events + summed days. */
  visitorEvents: number;
  visitorDays: number;
  demoStores: number;
  demoProducts: number;
  demoBanners: number;
  demoPeople: number;
  /** Cash still in drivers' custody (dirhams) — settle it in the back office first. */
  openCustody: number;
}

export async function planLaunchReset(db: Queryable): Promise<LaunchResetPlan> {
  const { rows } = await db.query(
    `SELECT
       (SELECT count(*) FROM orders)::int AS orders,
       (SELECT count(*) FROM order_returns)::int AS returns,
       (SELECT count(*) FROM payouts)::int AS payouts,
       (SELECT count(*) FROM driver_settlements)::int AS settlements,
       (SELECT count(*) FROM reviews)::int AS reviews,
       (SELECT count(*) FROM carts)::int AS carts,
       (SELECT count(*) FROM shared_carts)::int AS shared_carts,
       (SELECT count(*) FROM users WHERE role = 'customer')::int AS customers,
       (SELECT count(*) FROM users WHERE role = 'guest')::int AS guests,
       (SELECT count(*) FROM sessions)::int AS sessions,
       (SELECT count(*) FROM message_log)::int AS messages,
       (SELECT count(*) FROM analytics_events)::int AS visitor_events,
       (SELECT count(*) FROM analytics_daily)::int AS visitor_days,
       (SELECT count(*) FROM stores WHERE ${DEMO_STORES})::int AS demo_stores,
       (SELECT count(*) FROM products p JOIN stores s ON s.id = p.store_id WHERE s.${DEMO_STORES})::int AS demo_products,
       (SELECT count(*) FROM banners WHERE created_by IS NULL)::int AS demo_banners,
       (SELECT count(*) FROM users WHERE ${DEMO_USERS} AND role IN ('admin', 'staff', 'driver', 'vendor'))::int AS demo_people,
       (SELECT COALESCE(SUM(o.total), 0) FROM orders o
         WHERE o.payment_method = 'cod' AND o.cash_collected_at IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM driver_settlement_orders x WHERE x.order_id = o.id))::bigint AS open_custody`,
  );
  const r = rows[0];
  return {
    orders: r.orders,
    returns: r.returns,
    payouts: r.payouts,
    settlements: r.settlements,
    reviews: r.reviews,
    carts: r.carts,
    sharedCarts: r.shared_carts,
    customers: r.customers,
    guests: r.guests,
    sessions: r.sessions,
    messages: r.messages,
    visitorEvents: r.visitor_events,
    visitorDays: r.visitor_days,
    demoStores: r.demo_stores,
    demoProducts: r.demo_products,
    demoBanners: r.demo_banners,
    demoPeople: r.demo_people,
    openCustody: Number(r.open_custody),
  };
}

/** Runs the reset in ONE transaction (all or nothing). Throws unless `confirm` is the exact phrase. */
export async function runLaunchReset(
  pool: Pool,
  opts: LaunchResetOptions & { confirm: string },
): Promise<LaunchResetPlan> {
  if (opts.confirm !== LAUNCH_RESET_PHRASE) {
    throw new Error(`launch reset refused: pass the confirmation phrase ${LAUNCH_RESET_PHRASE}`);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const before = await planLaunchReset(client);
    // Activity (children first; RESTRICT foreign keys point at orders and stores).
    await client.query(`DELETE FROM order_return_items`);
    await client.query(`DELETE FROM order_returns`);
    await client.query(`DELETE FROM payout_orders`);
    await client.query(`DELETE FROM payouts`);
    await client.query(`DELETE FROM driver_settlement_orders`);
    await client.query(`DELETE FROM driver_settlements`);
    await client.query(`DELETE FROM driver_debt_payments`); // the shortfalls they repaid are gone too
    await client.query(`UPDATE message_log SET order_id = NULL WHERE order_id IS NOT NULL`);
    await client.query(`DELETE FROM orders`); // items + status history cascade
    await client.query(`DELETE FROM reviews`);
    await client.query(`DELETE FROM shared_carts`);
    await client.query(`DELETE FROM carts`);
    await client.query(`DELETE FROM wishlist_items`);
    await client.query(`DELETE FROM otp_codes`);
    await client.query(`DELETE FROM sessions`);
    await client.query(`DELETE FROM message_log`);
    await client.query(`DELETE FROM analytics_events`);
    await client.query(`DELETE FROM analytics_visitors`);
    await client.query(`DELETE FROM analytics_store_daily`);
    await client.query(`DELETE FROM analytics_daily`);
    await client.query(`DELETE FROM users WHERE role IN ('customer', 'guest')`);
    await client.query(`UPDATE products SET sold_count = 0, rating_avg = 0, rating_count = 0`);
    await client.query(`UPDATE stores SET rating_avg = 0, rating_count = 0`);
    await client.query(
      `UPDATE drivers SET status = 'offline', last_lat = NULL, last_lng = NULL, last_location_at = NULL`,
    );
    for (const [table, column, start] of [
      ['orders', 'order_number', 100001],
      ['payouts', 'number', 1],
      ['driver_settlements', 'number', 7001],
      ['order_returns', 'number', 9001],
    ] as const) {
      const seq = await client.query(`SELECT pg_get_serial_sequence($1, $2) AS s`, [table, column]);
      if (seq.rows[0]?.s) await client.query(`ALTER SEQUENCE ${seq.rows[0].s} RESTART WITH ${start}`);
    }
    if (opts.demoCatalog) {
      await client.query(`DELETE FROM banners WHERE created_by IS NULL`);
      await client.query(`UPDATE media SET store_id = NULL WHERE store_id IN (SELECT id FROM stores WHERE ${DEMO_STORES})`);
      await client.query(`DELETE FROM stores WHERE ${DEMO_STORES}`); // products, looks, staff links cascade
    }
    if (opts.demoPeople) {
      await client.query(
        `DELETE FROM users u WHERE u.${DEMO_USERS} AND u.role IN ('admin', 'staff', 'driver', 'vendor')
            AND NOT EXISTS (SELECT 1 FROM stores s WHERE s.owner_id = u.id)`,
      );
    }
    await client.query('COMMIT');
    return before;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
