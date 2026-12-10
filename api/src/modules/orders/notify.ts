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
      `SELECT o.customer_id, o.order_number, o.status, s.name_ar AS store_name
         FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = $1`,
      [orderId],
    );
    const r = rows[0];
    if (!r || r.status === 'pending') return; // just ordered: the app already shows it
    await app.pusher.sendToUsers([r.customer_id], {
      title: `طلبك \u2066#${r.order_number}\u2069 من ${r.store_name} — ${STATUS_AR[r.status as OrderStatus]}`,
      body: PUSH_STATUS[r.status as OrderStatus],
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
