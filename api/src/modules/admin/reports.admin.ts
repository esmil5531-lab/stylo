import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { mediaVariant } from '../../lib/media.js';
import { ORDER_ITEM_IMAGE_SQL } from '../../lib/order-item-image.js';
import { DELIVERY_FAILURES, type DeliveryFailure } from '../orders/delivery-failure.js';
import type { StaffContext } from './permissions.js';

/**
 * Sales, orders and commission reports (LYD dirhams), by Libya calendar day.
 *
 * Definitions (documented in CLAUDE.md so numbers mean the same thing everywhere):
 *  - Sales (المبيعات) = merchandise subtotal of non-cancelled orders. Delivery fees are reported apart.
 *  - Commission (عمولة ستايلو) = Σ orders.commission_amount: subtotal × the store's rate *at checkout*.
 *  - Store payout (مستحقات المتاجر) = sales − commission.
 *  - Stylo revenue (إيراد ستايلو) = commission + delivery fees (Stylo runs the drivers).
 *  - "Realised" figures count delivered orders only; open orders can still be cancelled.
 */

const TZ = 'Africa/Tripoli';
const MAX_DAYS = 366;

export interface ReportQuery {
  from?: string;
  to?: string;
  storeId?: string;
}

export function libyaToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now); // YYYY-MM-DD
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Saturday that starts the (Libyan) week of a YYYY-MM-DD day. */
export function weekStart(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // Sun 0 … Sat 6
  return addDays(day, -((dow + 1) % 7));
}

export function resolveRange(q: ReportQuery, now: Date): { from: string; to: string; days: number } {
  const to = q.to ?? libyaToday(now);
  const from = q.from ?? addDays(to, -29);
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  if (days < 1) throw badRequest('invalid_range', 'تاريخ البداية بعد تاريخ النهاية');
  if (days > MAX_DAYS) throw badRequest('invalid_range', 'أقصى مدة للتقرير سنة واحدة');
  return { from, to, days };
}

export async function getReport(ctx: Ctx, staff: StaffContext, q: ReportQuery) {
  const range = resolveRange(q, ctx.now);
  const storeId = staff.storeId ?? q.storeId ?? null;

  // $1 from, $2 to, $3 store (nullable)
  const params = [range.from, range.to, storeId];
  const scope = `(o.placed_at AT TIME ZONE '${TZ}')::date BETWEEN $1::date AND $2::date
                 AND ($3::uuid IS NULL OR o.store_id = $3::uuid)`;

  const [summary, daily, byStore, topProducts, byStatus, returned, byCategory, cancelReasons, byDriver] =
    await Promise.all([
    ctx.db.query(
      `SELECT count(*)::int AS orders,
              count(*) FILTER (WHERE o.status = 'delivered')::int AS delivered,
              count(*) FILTER (WHERE o.status = 'cancelled')::int AS cancelled,
              count(*) FILTER (WHERE o.status NOT IN ('delivered', 'cancelled'))::int AS open,
              COALESCE(SUM(o.subtotal) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS sales,
              COALESCE(SUM(o.commission_amount) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS commission,
              COALESCE(SUM(o.shipping_fee) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS delivery_fees,
              COALESCE(SUM(o.base_shipping_fee - o.shipping_fee) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS delivery_discount,
              COALESCE(SUM(o.subtotal) FILTER (WHERE o.status = 'delivered'), 0)::bigint AS realised_sales,
              COALESCE(SUM(o.commission_amount) FILTER (WHERE o.status = 'delivered'), 0)::bigint AS realised_commission,
              COALESCE(SUM(o.subtotal) FILTER (WHERE o.status = 'cancelled'), 0)::bigint AS cancelled_sales
         FROM orders o WHERE ${scope}`,
      params,
    ),
    ctx.db.query(
      `SELECT d::date::text AS day,
              count(o.id) FILTER (WHERE o.status <> 'cancelled')::int AS orders,
              count(o.id) FILTER (WHERE o.status = 'delivered')::int AS delivered,
              count(o.id) FILTER (WHERE o.status = 'cancelled')::int AS cancelled,
              COALESCE(SUM(o.subtotal) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS sales,
              COALESCE(SUM(o.commission_amount) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS commission,
              COALESCE(SUM(o.shipping_fee) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS delivery_fees,
              COALESCE((SELECT SUM(r.amount) FROM order_returns r
                         WHERE (r.created_at AT TIME ZONE '${TZ}')::date = d::date
                           AND ($3::uuid IS NULL OR r.store_id = $3::uuid)), 0)::bigint AS returned
         FROM generate_series($1::date, $2::date, interval '1 day') d
         LEFT JOIN orders o ON (o.placed_at AT TIME ZONE '${TZ}')::date = d::date
                           AND ($3::uuid IS NULL OR o.store_id = $3::uuid)
        GROUP BY d ORDER BY d`,
      params,
    ),
    ctx.db.query(
      `SELECT s.id, s.name_ar, s.commission_bps AS current_bps,
              count(o.id)::int AS orders,
              count(o.id) FILTER (WHERE o.status = 'cancelled')::int AS cancelled,
              COALESCE(SUM(o.subtotal) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS sales,
              COALESCE(SUM(o.commission_amount) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS commission,
              COALESCE(SUM(o.shipping_fee) FILTER (WHERE o.status <> 'cancelled'), 0)::bigint AS delivery_fees
         FROM stores s
         LEFT JOIN orders o ON o.store_id = s.id
                           AND (o.placed_at AT TIME ZONE '${TZ}')::date BETWEEN $1::date AND $2::date
        WHERE ($3::uuid IS NULL OR s.id = $3::uuid)
        GROUP BY s.id ORDER BY sales DESC, s.name_ar`,
      params,
    ),
    ctx.db.query(
      `SELECT oi.product_name_ar AS name, s.name_ar AS store_name,
              SUM(oi.quantity)::int AS quantity, SUM(oi.line_total)::bigint AS sales,
              (array_agg(${ORDER_ITEM_IMAGE_SQL} ORDER BY o.placed_at DESC))[1] AS image_url
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id AND o.status <> 'cancelled'
         JOIN stores s ON s.id = o.store_id
        WHERE ${scope}
        GROUP BY oi.product_name_ar, s.name_ar
        ORDER BY sales DESC LIMIT 10`,
      params,
    ),
    ctx.db.query(`SELECT o.status, count(*)::int AS n FROM orders o WHERE ${scope} GROUP BY 1`, params),
    // Returns («المرتجعات») by the day they were recorded.
    ctx.db.query(
      `SELECT count(*)::int AS n, COALESCE(SUM(r.amount), 0)::bigint AS amount,
              COALESCE(SUM(r.commission_amount), 0)::bigint AS commission
         FROM order_returns r
        WHERE (r.created_at AT TIME ZONE '${TZ}')::date BETWEEN $1::date AND $2::date
          AND ($3::uuid IS NULL OR r.store_id = $3::uuid)`,
      params,
    ),
    // Main category (a sub-category counts under its parent). Past pieces whose product was deleted
    // fall under «غير مصنّف».
    ctx.db.query(
      `SELECT COALESCE(c.name_ar, 'غير مصنّف') AS name,
              SUM(oi.quantity)::int AS quantity, SUM(oi.line_total)::bigint AS sales
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id AND o.status <> 'cancelled'
         LEFT JOIN products p ON p.id = oi.product_id
         LEFT JOIN categories sub ON sub.id = p.category_id
         LEFT JOIN categories c ON c.id = COALESCE(sub.parent_id, sub.id)
        WHERE ${scope}
        GROUP BY 1 ORDER BY sales DESC`,
      params,
    ),
    // Why orders were cancelled: before shipping (store/customer/auto) or failed delivery reasons.
    ctx.db.query(
      `SELECT COALESCE(o.delivery_failure, 'before_shipping') AS reason, count(*)::int AS n
         FROM orders o WHERE ${scope} AND o.status = 'cancelled' GROUP BY 1`,
      params,
    ),
    // Drivers (Stylo staff only): deliveries, failed deliveries and cash collected.
    staff.storeId
      ? null
      : ctx.db.query(
          `SELECT d.user_id AS id, COALESCE(u.full_name, 'مندوب') AS name,
                  count(*) FILTER (WHERE o.status = 'delivered')::int AS delivered,
                  count(*) FILTER (WHERE o.status = 'cancelled' AND o.delivery_failure IS NOT NULL)::int AS failed,
                  count(*) FILTER (WHERE o.status NOT IN ('delivered', 'cancelled'))::int AS active,
                  COALESCE(SUM(o.total) FILTER (WHERE o.cash_collected_at IS NOT NULL), 0)::bigint AS cash,
                  COALESCE(SUM(o.shipping_fee) FILTER (WHERE o.status = 'delivered'), 0)::bigint AS delivery_fees
             FROM orders o JOIN drivers d ON d.user_id = o.driver_id JOIN users u ON u.id = d.user_id
            WHERE ${scope}
            GROUP BY d.user_id, u.full_name ORDER BY delivered DESC, name`,
          params,
        ),
  ]);
  const ret = returned.rows[0];
  const dailyRows = daily.rows.map((r) => ({
    day: r.day as string,
    orders: r.orders as number,
    delivered: r.delivered as number,
    cancelled: r.cancelled as number,
    sales: Number(r.sales),
    commission: Number(r.commission),
    deliveryFees: Number(r.delivery_fees),
    returned: Number(r.returned),
  }));
  const returnedSales = Number(ret.amount);
  const returnedCommission = Number(ret.commission);

  const s = summary.rows[0];
  const nonCancelled = s.orders - s.cancelled;
  // Commission is the general manager's (finance.view). A store sees its own dues; platform staff
  // without finance.view see neither the commission nor the dues (sales − dues would reveal it).
  const showDues = staff.permissions.has('finance.view') || !!staff.storeId;
  const report = {
    range,
    scope: storeId ? { storeId } : null,
    currency: 'LYD',
    summary: {
      orders: s.orders as number,
      delivered: s.delivered as number,
      cancelled: s.cancelled as number,
      open: s.open as number,
      sales: s.sales as number,
      commission: s.commission as number,
      deliveryFees: s.delivery_fees as number,
      /** «خصم التوصيل»: Σ (store fee − fee paid) from the cap and delivery offers (0037), Stylo's cost. */
      deliveryDiscount: Number(s.delivery_discount),
      /** Returns recorded in the period: refunded merchandise and the commission given back. */
      returnsCount: ret.n as number,
      returnedSales,
      returnedCommission,
      netSales: Number(s.sales) - returnedSales,
      storePayout: Number(s.sales) - Number(s.commission) - returnedSales + returnedCommission,
      styloRevenue: Number(s.commission) - returnedCommission + Number(s.delivery_fees),
      realisedSales: s.realised_sales as number,
      realisedCommission: s.realised_commission as number,
      cancelledSales: s.cancelled_sales as number,
      averageOrderValue: nonCancelled > 0 ? Math.round(s.sales / nonCancelled) : 0,
      /** Basis points actually earned on sales (mix of store rates). */
      effectiveCommissionBps: s.sales > 0 ? Math.round((s.commission / s.sales) * 10_000) : 0,
      cancellationRateBps: s.orders > 0 ? Math.round((s.cancelled / s.orders) * 10_000) : 0,
    },
    ordersByStatus: Object.fromEntries(byStatus.rows.map((r) => [r.status, r.n])),
    daily: dailyRows,
    /** Weeks start on Saturday (Libya); the first/last week can be partial (`days`). */
    weekly: groupWeeks(dailyRows),
    byCategory: byCategory.rows.map((r) => ({
      name: r.name as string,
      quantity: r.quantity as number,
      sales: r.sales as number,
    })),
    cancellations: cancelReasons.rows
      .map((r) => ({
        reason: r.reason as DeliveryFailure | 'before_shipping',
        label:
          r.reason === 'before_shipping'
            ? 'أُلغي قبل الشحن'
            : `تعذّر التسليم: ${DELIVERY_FAILURES[r.reason as DeliveryFailure] ?? r.reason}`,
        count: r.n as number,
      }))
      .sort((a, b) => b.count - a.count),
    /** Stylo staff only (`null` for a store's team): who delivered, failed, and the cash collected. */
    byDriver:
      byDriver?.rows.map((r) => ({
        driverId: r.id as string,
        name: r.name as string,
        delivered: r.delivered as number,
        failed: r.failed as number,
        active: r.active as number,
        cashCollected: Number(r.cash),
        deliveryFees: Number(r.delivery_fees),
      })) ?? null,
    byStore: byStore.rows.map((r) => ({
      storeId: r.id as string,
      storeName: r.name_ar as string,
      currentCommissionBps: r.current_bps as number,
      orders: r.orders as number,
      cancelled: r.cancelled as number,
      sales: r.sales as number,
      commission: r.commission as number,
      deliveryFees: r.delivery_fees as number,
      payout: (r.sales - r.commission) as number,
    })),
    topProducts: topProducts.rows.map((r) => ({
      name: r.name as string,
      storeName: r.store_name as string,
      quantity: r.quantity as number,
      sales: r.sales as number,
      imageUrl: mediaVariant((r.image_url as string | null) ?? null, 320),
    })),
  };
  if (showDues) return report;
  return {
    ...report,
    summary: { ...report.summary, storePayout: undefined },
    byStore: report.byStore.map((b) => ({ ...b, payout: undefined })),
  };
}

type DayRow = {
  day: string;
  orders: number;
  delivered: number;
  cancelled: number;
  sales: number;
  commission: number;
  deliveryFees: number;
  returned: number;
};

/** Sums the daily rows into Saturday-to-Friday weeks (newest last, like `daily`). */
export function groupWeeks(days: DayRow[]) {
  const weeks = new Map<string, DayRow & { from: string; to: string; days: number }>();
  for (const d of days) {
    const key = weekStart(d.day);
    const w = weeks.get(key);
    if (!w) {
      weeks.set(key, { ...d, from: d.day, to: d.day, days: 1 });
      continue;
    }
    w.to = d.day;
    w.days += 1;
    w.orders += d.orders;
    w.delivered += d.delivered;
    w.cancelled += d.cancelled;
    w.sales += d.sales;
    w.commission += d.commission;
    w.deliveryFees += d.deliveryFees;
    w.returned += d.returned;
  }
  return [...weeks.values()].map(({ day: _day, ...w }) => ({
    week: weekStart(w.from),
    ...w,
    averageOrderValue: w.orders > 0 ? Math.round(w.sales / w.orders) : 0,
  }));
}
