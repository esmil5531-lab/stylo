import { randomUUID } from 'node:crypto';

import { inTransaction, withTransaction, type Pool } from '../../db.js';
import { requireAccount, type Ctx } from '../../lib/context.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { buildCartView, cartPricing, loadLines } from '../cart/cart.service.js';
import { restockOrder } from './restock.js';
import { DIRECT_DELIVERY, type DeliveryMode } from '../delivery/delivery.js';
import { deliveryArea, getServiceCities } from '../../lib/coverage.js';
import { googleMapsUrl, placeOnMap } from '../../lib/geo.js';
import { addressPoint } from '../users/addresses.service.js';
import { mediaVariant } from '../../lib/media.js';
import { ORDER_ITEM_IMAGE_SQL, orderThumbsSql } from '../../lib/order-item-image.js';

export interface CheckoutInput {
  /** Ignored: every order now has the one direct delivery (older app builds still send it). */
  deliveryMode?: DeliveryMode;
  addressId?: string;
  /** The total the customer saw (dirhams). If prices or the fee changed since: 409 price_changed. */
  expectedTotal?: number;
}

/**
 * Turns the (single-store) cart into ONE order, atomically: locks the variants, re-checks stock,
 * snapshots the lines, decrements stock, updates sales counters and empties the cart.
 */
export async function checkout(pool: Pool, baseCtx: Ctx, input: CheckoutInput) {
  const userId = requireAccount(baseCtx);

  return withTransaction(pool, async (client) => {
    const ctx: Ctx = { ...baseCtx, db: client };

    // A customer blocked by Stylo (repeated refusals…) can browse but not order.
    const blocked = await client.query(`SELECT blocked_at FROM users WHERE id = $1`, [userId]);
    if (blocked.rows[0]?.blocked_at) {
      throw new AppError(403, 'customer_blocked', 'لا يمكن إتمام الطلب من هذا الحساب حالياً. تواصل مع خدمة عملاء ستايلو');
    }

    const addr = await client.query(
      `SELECT id, label, recipient_name, phone, country_code, city, district, street, building, landmark, postal_code,
              lat, lng
         FROM addresses WHERE user_id = $1 AND ($2::uuid IS NULL OR id = $2::uuid)
        ORDER BY is_default DESC, updated_at DESC LIMIT 1`,
      [userId, input.addressId ?? null],
    );
    const address = addr.rows[0];
    if (!address && input.addressId) throw notFound('العنوان');
    if (!address) throw badRequest('address_required', 'أضف عنوان توصيل لإتمام الطلب');
    // The snapshot keeps the pin and a ready Google Maps link for the driver and the store.
    const pin = addressPoint(address);
    if (pin) {
      address.lat = pin.lat;
      address.lng = pin.lng;
      address.maps_url = googleMapsUrl(pin);
    } else {
      delete address.lat;
      delete address.lng;
    }

    const rows = await loadLines(client, { kind: 'cart', userId }, true);
    const area = deliveryArea(address.city as string, await getServiceCities(client));
    const cart = buildCartView(rows, area, ctx, await cartPricing(client, rows, ctx.now));
    if (!cart.store || !cart.delivery) throw badRequest('cart_empty', 'السلة فارغة');
    // Delivery area first (Tripoli only at launch): the clearest reason when it applies.
    if (cart.coverage) {
      throw new AppError(409, cart.coverage.code, cart.coverage.message, {
        city: address.city,
        storeCity: cart.store.city,
        servedCities: cart.coverage.servedCities,
      });
    }
    if (cart.hasIssues) {
      const problems = cart.items
        .filter((i) => i.issue)
        .map((i) => ({ variantId: i.variantId, issue: i.issue, available: i.stock }));
      throw conflict('cart_has_issues', 'بعض المنتجات لم تعد متوفرة بالكمية المطلوبة', problems);
    }

    const option = cart.delivery;
    const total = cart.subtotal + option.fee;
    if (input.expectedTotal !== undefined && input.expectedTotal !== total) {
      throw conflict('price_changed', 'تغيّر سعر بعض المنتجات أو رسوم التوصيل. راجع السلة قبل تأكيد الطلب', {
        expectedTotal: input.expectedTotal,
        total,
      });
    }
    const { rows: created } = await client.query(
      `INSERT INTO orders (checkout_id, customer_id, store_id, currency, subtotal, shipping_fee,
                           shipping_address, delivery_mode, estimated_delivery_at, commission_bps,
                           base_shipping_fee, delivery_offer_id, delivery_offer_title)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
               (SELECT commission_bps FROM stores WHERE id = $3), -- rate snapshot for reports
               $10, $11, $12)
       RETURNING id, order_number, total, estimated_delivery_at`,
      [
        randomUUID(),
        userId,
        cart.store.id,
        cart.currency,
        cart.subtotal,
        option.fee,
        address,
        DIRECT_DELIVERY,
        option.arrivesAt,
        // «عروض التوصيل» snapshot (migration 0037): the store's own fee and the offer applied.
        option.baseFee,
        option.offer?.id ?? null,
        option.offer?.title ?? null,
      ],
    );
    const order = created[0];

    for (const item of cart.items) {
      await client.query(
        `INSERT INTO order_items (order_id, variant_id, product_name_ar, sku, size, color_name_ar, unit_price, quantity)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [order.id, item.variantId, item.name, item.sku, item.size, item.colorName, item.unitPrice, item.quantity],
      );
      await client.query(`UPDATE product_variants SET stock_qty = stock_qty - $2 WHERE id = $1`, [
        item.variantId,
        item.quantity,
      ]);
      await client.query(`UPDATE products SET sold_count = sold_count + $2 WHERE id = $1`, [
        item.productId,
        item.quantity,
      ]);
    }

    await client.query(`DELETE FROM carts WHERE user_id = $1`, [userId]);

    return {
      id: order.id as string,
      orderNumber: order.order_number as number,
      store: cart.store,
      deliveryMode: DIRECT_DELIVERY,
      currency: cart.currency,
      subtotal: cart.subtotal,
      deliveryFee: option.fee,
      total: order.total as number,
      estimatedDeliveryAt: (order.estimated_delivery_at as Date).toISOString(),
    };
  });
}

const ORDER_LIST_SELECT = `
  SELECT o.id, o.order_number, o.checkout_id, o.status, o.payment_status, o.currency, o.subtotal,
         o.shipping_fee, o.discount, o.total, o.delivery_mode, o.estimated_delivery_at, o.placed_at,
         o.tracking_number, o.cancel_reason, o.shipping_address,
         o.driver_id, du.full_name AS driver_name, du.phone AS driver_phone,
         s.id AS store_id, s.slug AS store_slug, s.name_ar AS store_name, s.logo_text, s.logo_url, s.brand_color,
         s.city AS store_city, s.district AS store_district, s.lat AS store_lat, s.lng AS store_lng,
         (SELECT COALESCE(SUM(quantity), 0)::int FROM order_items oi WHERE oi.order_id = o.id) AS items_count,
         ${orderThumbsSql(4)} AS thumbs
    FROM orders o JOIN stores s ON s.id = o.store_id
    LEFT JOIN users du ON du.id = o.driver_id`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapOrder(r: any) {
  return {
    id: r.id as string,
    orderNumber: r.order_number as number,
    checkoutId: r.checkout_id as string,
    status: r.status as string,
    paymentStatus: r.payment_status as string,
    currency: r.currency as string,
    subtotal: r.subtotal as number,
    shippingFee: r.shipping_fee as number,
    discount: r.discount as number,
    total: r.total as number,
    /** 'unified' only on orders placed before single-store carts (migration 0003). */
    deliveryMode: r.delivery_mode as DeliveryMode | 'unified',
    estimatedDeliveryAt: r.estimated_delivery_at ? (r.estimated_delivery_at as Date).toISOString() : null,
    placedAt: (r.placed_at as Date).toISOString(),
    trackingNumber: r.tracking_number as string | null,
    cancelReason: r.cancel_reason as string | null,
    /** A Stylo driver is assigned and will pick the order up from the store (no name before pick-up). */
    driverAssigned: Boolean(r.driver_id),
    /**
     * The Stylo driver bringing the order: name + direct phone for «اتصال بالمندوب», only while it is
     * on its way (hidden before pick-up and after delivery/cancellation).
     */
    driver:
      r.status === 'shipped' && r.driver_name
        ? { name: r.driver_name as string, phone: (r.driver_phone as string | null) ?? null }
        : null,
    itemsCount: r.items_count as number,
    /** Photos of the pieces (up to 4, 320 px) for the orders list. */
    thumbs: ((r.thumbs ?? []) as string[]).map((u) => mediaVariant(u, 320)),
    store: {
      id: r.store_id as string,
      slug: r.store_slug as string,
      name: r.store_name as string,
      logoText: (r.logo_text ?? r.store_name) as string,
      logoUrl: mediaVariant((r.logo_url ?? null) as string | null, 320),
      brandColor: r.brand_color as string | null,
    },
  };
}

export async function listOrders(ctx: Ctx, opts: { limit: number; offset: number }) {
  const userId = requireAccount(ctx);
  const { rows } = await ctx.db.query(
    `${ORDER_LIST_SELECT} WHERE o.customer_id = $1 ORDER BY o.placed_at DESC, o.order_number DESC LIMIT $2 OFFSET $3`,
    [userId, opts.limit, opts.offset],
  );
  return rows.map(mapOrder);
}

export async function getOrder(ctx: Ctx, id: string) {
  const userId = requireAccount(ctx);
  const { rows } = await ctx.db.query(`${ORDER_LIST_SELECT} WHERE o.id = $1 AND o.customer_id = $2`, [id, userId]);
  if (!rows[0]) throw notFound('الطلب');

  const [items, history, returns] = await Promise.all([
    ctx.db.query(
      `SELECT oi.id, oi.variant_id, oi.product_name_ar, oi.sku, oi.size, oi.color_name_ar, oi.unit_price,
              oi.quantity, oi.line_total, v.product_id, v.color_hex, ${ORDER_ITEM_IMAGE_SQL} AS image
         FROM order_items oi LEFT JOIN product_variants v ON v.id = oi.variant_id
        WHERE oi.order_id = $1 ORDER BY oi.product_name_ar`,
      [id],
    ),
    ctx.db.query(
      `SELECT from_status, to_status, note, changed_at FROM order_status_history WHERE order_id = $1 ORDER BY id`,
      [id],
    ),
    // Returns recorded by Stylo (reason and staff notes stay internal).
    ctx.db.query(
      `SELECT r.number, r.amount, r.created_at,
              json_agg(json_build_object('name', oi.product_name_ar, 'quantity', ri.quantity) ORDER BY oi.product_name_ar) AS items
         FROM order_returns r
         JOIN order_return_items ri ON ri.return_id = r.id
         JOIN order_items oi ON oi.id = ri.order_item_id
        WHERE r.order_id = $1 GROUP BY r.id ORDER BY r.created_at`,
      [id],
    ),
  ]);

  const o = rows[0];
  const address = (o.shipping_address ?? {}) as { city?: string; district?: string; lat?: number; lng?: number };
  return {
    ...mapOrder(o),
    shippingAddress: o.shipping_address,
    route: orderRoute(o, address),
    items: items.rows.map((r) => ({
      id: r.id as string,
      productId: r.product_id as string | null,
      name: r.product_name_ar as string,
      sku: r.sku as string,
      size: r.size as string | null,
      colorName: r.color_name_ar as string | null,
      colorHex: r.color_hex as string | null,
      unitPrice: r.unit_price as number,
      quantity: r.quantity as number,
      lineTotal: r.line_total as number,
      /** «صورة القطعة»: photo of the ordered colour, else the main photo (migration 0029). */
      imageUrl: r.image ? mediaVariant(r.image as string, 800) : null,
    })),
    history: history.rows.map((r) => ({
      from: r.from_status as string | null,
      to: r.to_status as string,
      note: r.note as string | null,
      at: (r.changed_at as Date).toISOString(),
    })),
    returns: returns.rows.map((r) => ({
      number: Number(r.number),
      refund: Number(r.amount),
      at: (r.created_at as Date).toISOString(),
      items: r.items as { name: string; quantity: number }[],
    })),
  };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The simple map on the customer's order page: the store and the delivery address placed by
 * district (the store's own pin when Stylo set one), rounded to ~100 m. An illustration of the
 * route, never live tracking — customer addresses have no coordinates. Null when either end
 * cannot be placed (city outside the gazetteer).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function orderRoute(o: any, address: { city?: string; district?: string; lat?: number; lng?: number }) {
  const store = placeOnMap({
    exact: o.store_lat != null && o.store_lng != null ? { lat: Number(o.store_lat), lng: Number(o.store_lng) } : null,
    city: o.store_city as string | null,
    district: o.store_district as string | null,
    seed: `store:${o.store_id}`,
  });
  const home = placeOnMap({
    exact: addressPoint(address),
    city: address.city ?? null,
    district: address.district ?? null,
    seed: `order:${o.id}`,
  });
  if (!store || !home) return null;
  return {
    store: { lat: round3(store.lat), lng: round3(store.lng), district: (o.store_district as string | null) ?? null },
    home: { lat: round3(home.lat), lng: round3(home.lng), district: address.district ?? null },
  };
}

/**
 * «الإشعارات»: the latest status changes of the customer's own orders (newest first), from
 * order_status_history — the same log the order page shows. Read state is kept on the device.
 */
export async function listNotifications(ctx: Ctx, limit = 30) {
  const userId = requireAccount(ctx);
  const { rows } = await ctx.db.query(
    `SELECT h.id, h.to_status, h.note, h.changed_at, o.id AS order_id, o.order_number, s.name_ar AS store_name
       FROM order_status_history h
       JOIN orders o ON o.id = h.order_id
       JOIN stores s ON s.id = o.store_id
      WHERE o.customer_id = $1
      ORDER BY h.changed_at DESC, h.id DESC
      LIMIT $2`,
    [userId, limit],
  );
  return {
    items: rows.map((r) => ({
      id: String(r.id),
      orderId: r.order_id as string,
      orderNumber: Number(r.order_number),
      storeName: r.store_name as string,
      status: r.to_status as string,
      // Only the cancellation reason is meant for the customer; other notes are operational.
      note: r.to_status === 'cancelled' ? ((r.note as string | null) ?? null) : null,
      at: (r.changed_at as Date).toISOString(),
    })),
  };
}

/**
 * The customer cancels her own order while it is still «قيد الانتظار» (the store has not confirmed
 * it). Later, only the store or Stylo can cancel. Items go back to stock; history records her.
 */
export async function cancelOwnOrder(ctx: Ctx, id: string, reason?: string) {
  const userId = requireAccount(ctx);
  await inTransaction(ctx.db, async (db) => {
    const { rows } = await db.query(`SELECT status FROM orders WHERE id = $1 AND customer_id = $2 FOR UPDATE`, [
      id,
      userId,
    ]);
    if (!rows[0]) throw notFound('الطلب');
    if (rows[0].status !== 'pending') {
      throw conflict('cannot_cancel', 'لا يمكن إلغاء الطلب بعد أن أكّده المتجر. تواصل مع خدمة العملاء');
    }
    const note = reason?.trim() ? `ألغته الزبون: ${reason.trim()}` : 'ألغته الزبون';
    await db.query(`SELECT set_config('stylo.actor_id', $1, true), set_config('stylo.status_note', $2, true)`, [
      userId,
      note,
    ]);
    await db.query(`UPDATE orders SET status = 'cancelled', cancel_reason = $2 WHERE id = $1`, [
      id,
      reason?.trim() || 'ألغته الزبون',
    ]);
    await restockOrder(db, id);
  });
  return getOrder(ctx, id);
}
