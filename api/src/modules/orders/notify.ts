import type { FastifyInstance } from 'fastify';

import { inBackground } from '../../lib/background.js';
import { STATUS_AR, type OrderStatus } from '../admin/orders.admin.js';

/**
 * Tell the customer (WhatsApp) that their order changed status. Fire-and-forget: it runs after the
 * response and never fails the request; every attempt is recorded in message_log. On Vercel
 * `inBackground` keeps the function alive until the message is sent.
 */
export function notifyOrderStatus(app: FastifyInstance, orderId: string): void {
  if (app.config.push.enabled) inBackground(pushOrderStatus(app, orderId));
  if (!app.config.messaging.notifyOrderStatus) return;
  const task = (async () => {
    const { rows } = await app.db.query(
      `SELECT o.order_number, o.status, s.name_ar AS store_name, c.full_name,
              COALESCE(c.phone, o.shipping_address->>'phone') AS phone
         FROM orders o JOIN stores s ON s.id = o.store_id JOIN users c ON c.id = o.customer_id
        WHERE o.id = $1`,
      [orderId],
    );
    const r = rows[0];
    if (!r?.phone || !/^\+2189[1-5]\d{7}$/.test(r.phone)) return;
    await app.messenger.sendOrderStatus(
      r.phone,
      {
        customerName: String(r.full_name ?? '').split(' ')[0] || 'عميلتنا',
        orderNumber: Number(r.order_number),
        statusAr: STATUS_AR[r.status as OrderStatus],
        storeName: r.store_name,
      },
      orderId,
    );
  })().catch((err) => app.log.warn({ err, orderId }, 'order status notification failed'));
  inBackground(task); // keeps a serverless function alive until it is sent
}

/** Push text per status (the customer's phone; WhatsApp above stays the template's wording). */
const PUSH_STATUS: Record<OrderStatus, string> = {
  pending: 'استلمنا طلبك وننتظر تأكيد المتجر.',
  confirmed: 'أكّد المتجر طلبك وسيبدأ تجهيزه.',
  processing: 'المتجر يجهّز طلبك الآن.',
  shipped: 'طلبك في الطريق إليك مع مندوب ستايلو.',
  delivered: 'تم تسليم طلبك. نتمنى أن يعجبك!',
  cancelled: 'أُلغي طلبك.',
};

/** «طلبك #100001 من لاورا»: push to the customer's devices when the order changes status. */
async function pushOrderStatus(app: FastifyInstance, orderId: string): Promise<void> {
  try {
    const { rows } = await app.db.query(
      `SELECT o.customer_id, o.order_number, o.status, o.delivery_code, s.name_ar AS store_name
         FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = $1`,
      [orderId],
    );
    const r = rows[0];
    if (!r || r.status === 'pending') return; // just ordered: the app already shows it
    await app.pusher.sendToUsers([r.customer_id], {
      title: `طلبك \u2066#${r.order_number}\u2069 من ${r.store_name} — ${STATUS_AR[r.status as OrderStatus]}`,
      body:
        r.status === 'shipped' && r.delivery_code
          ? `${PUSH_STATUS.shipped} رمز التسليم: ${r.delivery_code} — أعطه للمندوب عند الاستلام فقط.`
          : PUSH_STATUS[r.status as OrderStatus],
      data: { url: `/orders/${orderId}` },
    });
  } catch (err) {
    app.log.warn({ err, orderId }, 'order status push failed');
  }
}

/** «طلب جديد مُسند إليك»: push to the driver when an order is assigned to them (app may be closed). */
export function notifyDriverAssigned(app: FastifyInstance, orderId: string, driverId: string): void {
  if (!app.config.push.enabled) return;
  const task = (async () => {
    const { rows } = await app.db.query(
      `SELECT o.order_number, s.name_ar AS store_name, o.shipping_address->>'district' AS district
         FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = $1`,
      [orderId],
    );
    const r = rows[0];
    if (!r) return;
    await app.pusher.sendToUsers([driverId], {
      title: 'طلب جديد مُسند إليك',
      body: `طلب \u2066#${r.order_number}\u2069 من ${r.store_name}${r.district ? ` إلى ${r.district}` : ''}`,
      data: { url: '/driver' },
    });
  })().catch((err) => app.log.warn({ err, orderId }, 'driver assignment push failed'));
  inBackground(task);
}

/**
 * «طلب جديد لمتجرك»: right after checkout, the store's active team (owner / manager — anyone of
 * that store who can read orders) is told on their phone (Stylo app, Expo push) and in their
 * browser (back office, Web Push) — even with the back office closed. A click opens the order.
 */
export function notifyNewOrder(app: FastifyInstance, orderId: string): void {
  if (!app.config.push.enabled && !app.webPusher.enabled) return;
  const task = (async () => {
    const { rows } = await app.db.query(
      `SELECT o.order_number, o.total, o.store_id,
              (SELECT COALESCE(SUM(quantity), 0) FROM order_items WHERE order_id = o.id)::int AS pieces,
              ARRAY(SELECT sm.user_id FROM staff_members sm JOIN staff_roles r ON r.key = sm.role_key
                     WHERE sm.store_id = o.store_id AND sm.is_active AND 'orders.read' = ANY(r.permissions)) AS team
         FROM orders o WHERE o.id = $1`,
      [orderId],
    );
    const r = rows[0];
    const team = (r?.team ?? []) as string[];
    if (!r || team.length === 0) return;
    const title = `طلب جديد ⁦#${r.order_number}⁩`;
    const body = `${r.pieces} ${Number(r.pieces) === 1 ? 'قطعة' : 'قطع'} · ${formatLYD(Number(r.total))} — أكّده وابدأ التجهيز`;
    const url = `/admin/orders/${orderId}`;
    await Promise.all([
      app.config.push.enabled ? app.pusher.sendToUsers(team, { title, body, data: { url } }) : null,
      app.webPusher.sendToUsers(team, { title, body, url, tag: `order-${orderId}` }),
    ]);
  })().catch((err) => app.log.warn({ err, orderId }, 'new order push failed'));
  inBackground(task);
}

/** 199500 → «199.5 د.ل». */
function formatLYD(dirhams: number): string {
  return `${(dirhams / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })} د.ل`;
}
