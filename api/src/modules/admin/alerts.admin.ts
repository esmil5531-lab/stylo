import { withTransaction, type Pool } from '../../db.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { restockOrder } from '../orders/restock.js';
import type { StaffContext } from './permissions.js';

/**
 * «تنبيهات الطلبات» for the back office (polled every ~20 s by every page of the panel):
 * - new orders waiting for the store to confirm (the panel beeps / notifies when the newest grows),
 * - late ones: still pending after `pendingAlertMinutes`,
 * - for Stylo staff who assign drivers: confirmed/processing orders with no driver yet.
 * Store staff only ever see their own store.
 */
export interface OrderAlerts {
  pending: { count: number; newestOrderNumber: number | null; newestAt: string | null };
  late: {
    count: number;
    minutes: number;
    items: { id: string; orderNumber: number; storeName: string; placedAt: string; waitingMinutes: number }[];
  };
  /** null when this staff member does not assign drivers. */
  unassigned: { count: number; oldestAt: string | null } | null;
  /** Minutes after which pending orders are cancelled automatically (0 = never). */
  autoCancelMinutes: number;
  /**
   * «رنّة الطلب الجديد» — store teams only (null for Stylo staff): the store's pending orders placed
   * less than `minutes` ago that nobody stopped yet. The panel rings while `items` is not empty.
   */
  ringing: RingingAlert | null;
}

export interface RingingAlert {
  minutes: number;
  items: { id: string; orderNumber: number; placedAt: string; endsAt: string }[];
}

export type RingStopAction = 'acknowledged' | 'silenced';
export const RING_STOP_ACTIONS = ['acknowledged', 'silenced'] as const;

/** The store's orders still ringing now (server clock — the 5-minute cap never depends on a browser). */
async function ringingFor(ctx: Ctx, storeId: string): Promise<RingingAlert> {
  const minutes = ctx.config.orderAlerts.ringMinutes;
  const { rows } = await ctx.db.query(
    `SELECT o.id, o.order_number, o.placed_at
       FROM orders o
      WHERE o.store_id = $1 AND o.status = 'pending'
        AND o.placed_at > $2::timestamptz - make_interval(mins => $3::int)
        AND o.placed_at <= $2::timestamptz + interval '1 minute'
        AND NOT EXISTS (SELECT 1 FROM order_ring_stops r WHERE r.order_id = o.id)
      ORDER BY o.placed_at LIMIT 20`,
    [storeId, ctx.now, minutes],
  );
  return {
    minutes,
    items: rows.map((r) => ({
      id: r.id as string,
      orderNumber: Number(r.order_number),
      placedAt: (r.placed_at as Date).toISOString(),
      endsAt: new Date((r.placed_at as Date).getTime() + minutes * 60_000).toISOString(),
    })),
  };
}

/**
 * «استلمت» / «إيقاف الرنّة»: a store's team stops the ring for these orders, for good and on every
 * device. Only orders of the person's own store are touched (others are ignored); the first stop of
 * an order is the one kept (who, how, when). Stylo staff have no ring to stop.
 */
export async function stopOrderRing(ctx: Ctx, staff: StaffContext, orderIds: string[], action: RingStopAction) {
  if (!staff.storeId) throw forbidden('رنّة الطلبات الجديدة خاصة بفريق المتجر');
  const { rowCount } = await ctx.db.query(
    `INSERT INTO order_ring_stops (order_id, store_id, action, stopped_by, stopped_at)
     SELECT o.id, o.store_id, $3, $4, $5 FROM orders o
      WHERE o.id = ANY($1::uuid[]) AND o.store_id = $2
     ON CONFLICT (order_id) DO NOTHING`,
    [orderIds, staff.storeId, action, ctx.userId, ctx.now],
  );
  return { stopped: rowCount ?? 0, ringing: await ringingFor(ctx, staff.storeId) };
}

/** «أوقف التنبيه»: who stopped an order's ring, shown on the order page. */
export async function orderRingStop(db: Ctx['db'], orderId: string) {
  const { rows } = await db.query(
    `SELECT r.action, r.stopped_at, u.full_name
       FROM order_ring_stops r LEFT JOIN users u ON u.id = r.stopped_by WHERE r.order_id = $1`,
    [orderId],
  );
  const r = rows[0];
  return r
    ? { action: r.action as RingStopAction, by: (r.full_name as string | null) ?? null, at: (r.stopped_at as Date).toISOString() }
    : null;
}

export async function getOrderAlerts(ctx: Ctx, staff: StaffContext): Promise<OrderAlerts> {
  const cfg = ctx.config.orderAlerts;
  const params: unknown[] = [ctx.now, cfg.pendingAlertMinutes];
  const storeScope = staff.storeId ? `AND o.store_id = $${params.push(staff.storeId)}` : '';
  const pending = await ctx.db.query(
    `SELECT count(*)::int AS n, max(o.order_number) AS newest, max(o.placed_at) AS newest_at,
            count(*) FILTER (WHERE o.placed_at <= $1::timestamptz - make_interval(mins => $2::int))::int AS late
       FROM orders o WHERE o.status = 'pending' ${storeScope}`,
    params,
  );
  const late = await ctx.db.query(
    `SELECT o.id, o.order_number, s.name_ar AS store_name, o.placed_at,
            floor(extract(epoch FROM ($1::timestamptz - o.placed_at)) / 60)::int AS waiting
       FROM orders o JOIN stores s ON s.id = o.store_id
      WHERE o.status = 'pending' AND o.placed_at <= $1::timestamptz - make_interval(mins => $2::int) ${storeScope}
      ORDER BY o.placed_at LIMIT 10`,
    params,
  );
  let unassigned: OrderAlerts['unassigned'] = null;
  if (!staff.storeId && staff.permissions.has('orders.assign_driver')) {
    const u = await ctx.db.query(
      `SELECT count(*)::int AS n, min(placed_at) AS oldest
         FROM orders WHERE status IN ('confirmed', 'processing') AND driver_id IS NULL`,
    );
    unassigned = { count: u.rows[0].n, oldestAt: u.rows[0].oldest ? (u.rows[0].oldest as Date).toISOString() : null };
  }
  const p = pending.rows[0];
  return {
    pending: {
      count: p.n,
      newestOrderNumber: p.newest === null ? null : Number(p.newest),
      newestAt: p.newest_at ? (p.newest_at as Date).toISOString() : null,
    },
    late: {
      count: p.late,
      minutes: cfg.pendingAlertMinutes,
      items: late.rows.map((r) => ({
        id: r.id as string,
        orderNumber: Number(r.order_number),
        storeName: r.store_name as string,
        placedAt: (r.placed_at as Date).toISOString(),
        waitingMinutes: r.waiting as number,
      })),
    },
    unassigned,
    autoCancelMinutes: cfg.autoCancelPendingMinutes,
    ringing: staff.storeId ? await ringingFor(ctx, staff.storeId) : null,
  };
}

export const autoCancelNote = (minutes: number) => `أُلغي تلقائياً: لم يؤكد المتجر الطلب خلال ${minutes} دقيقة`;

/**
 * Optional (PENDING_AUTO_CANCEL_MINUTES > 0): cancels pending orders the store never confirmed,
 * puts the items back on the shelf and returns their ids (the caller tells each customer).
 * Each order is locked and re-checked, so a store confirming at the same moment wins.
 */
export async function autoCancelLatePending(pool: Pool, now: Date, minutes: number): Promise<string[]> {
  if (minutes <= 0) return [];
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM orders
      WHERE status = 'pending' AND placed_at <= $1::timestamptz - make_interval(mins => $2::int)
      ORDER BY placed_at LIMIT 50`,
    [now, minutes],
  );
  const cancelled: string[] = [];
  for (const { id } of rows) {
    const done = await withTransaction(pool, async (db) => {
      const lock = await db.query(`SELECT status FROM orders WHERE id = $1 FOR UPDATE`, [id]);
      if (lock.rows[0]?.status !== 'pending') return false;
      const note = autoCancelNote(minutes);
      // No actor: the history shows a system change, with the reason as its note.
      await db.query(`SELECT set_config('stylo.actor_id', '', true), set_config('stylo.status_note', $1, true)`, [note]);
      await db.query(`UPDATE orders SET status = 'cancelled', cancel_reason = $2 WHERE id = $1`, [id, note]);
      await restockOrder(db, id);
      return true;
    });
    if (done) cancelled.push(id);
  }
  return cancelled;
}
