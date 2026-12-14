import { addressPoint } from '../users/addresses.service.js';
import type { Ctx } from '../../lib/context.js';
import { notFound } from '../../lib/errors.js';
import { mediaVariant } from '../../lib/media.js';
import { orderThumbsSql } from '../../lib/order-item-image.js';
import { googleMapsUrl, placeOnMap, roundPoint, type MapPoint } from '../../lib/geo.js';
import { type DriverContact, driverContacts, siteBase } from './driver-contact.js';
import type { StaffContext } from './permissions.js';

/**
 * «إدارة العمليات» (`operations.view`: general manager, operations manager, dispatcher): one screen
 * with the Tripoli map, the live orders by stage with their delays, and every driver with his
 * active orders, cash in custody and last known position. Polled every ~20 s by the back office.
 *
 * Stages (`bucket`):
 *   new             pending — the store has not confirmed yet
 *   preparing       confirmed/processing with a driver
 *   awaiting_driver confirmed/processing without a driver
 *   delivering      shipped («قيد التوصيل المباشر»)
 *   delivered       delivered in the last 24 h
 *   cancelled       cancelled in the last 24 h
 * Late (SLA): new after PENDING_ALERT_MINUTES; awaiting a driver SLA_ASSIGN_MINUTES after
 * confirmation; preparing beyond the store's prep hours; delivering after SLA_DELIVERY_MINUTES.
 */
export const OPERATION_BUCKETS = ['new', 'preparing', 'awaiting_driver', 'delivering', 'delivered', 'cancelled'] as const;
export type OperationBucket = (typeof OPERATION_BUCKETS)[number];

export interface OperationsOrder {
  id: string;
  orderNumber: number;
  status: string;
  bucket: OperationBucket;
  late: boolean;
  /** Arabic, e.g. «لم يؤكده المتجر منذ 25 دقيقة». */
  lateReason: string | null;
  /** Minutes since the order entered its current stage. */
  minutes: number;
  placedAt: string;
  since: string;
  total: number;
  paymentMethod: string;
  itemsCount: number;
  /** Photos of the pieces (up to 3, 320 px). */
  thumbs: string[];
  store: { id: string; name: string; phone: string | null };
  customer: { name: string; phone: string | null };
  address: { city: string | null; district: string | null; street: string | null; landmark: string | null };
  location: MapPoint | null;
  /** seenAt = «شاهد الطلب» in driver mode; whatsappUrl = «واتساب للمندوب» (dispatch staff, active orders). */
  driver: { id: string; name: string; seenAt: string | null; whatsappUrl: string | null } | null;
}

export interface OperationsDriver {
  id: string;
  name: string;
  phone: string | null;
  city: string;
  vehicle: string;
  status: string;
  activeOrders: number;
  /** Cash collected and not handed over (null without `custody.read`). */
  custody: number | null;
  location: { lat: number; lng: number; at: string; stale: boolean } | null;
}

export interface OperationsStore {
  id: string;
  name: string;
  district: string | null;
  phone: string | null;
  activeOrders: number;
  location: MapPoint | null;
}

const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.floor((a.getTime() - b.getTime()) / 60_000));
/** «25 دقيقة» · «3 ساعات و10 دقائق» · «2 يوم» — readable delays for the late reasons. */
export function arabicDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} دقيقة`;
  if (minutes >= 48 * 60) return `${Math.floor(minutes / 1440)} يوم`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h} ${h === 1 ? 'ساعة' : 'ساعات'}${m ? ` و${m} دقيقة` : ''}`;
}

function bucketOf(status: string, hasDriver: boolean): OperationBucket {
  switch (status) {
    case 'pending':
      return 'new';
    case 'confirmed':
    case 'processing':
      return hasDriver ? 'preparing' : 'awaiting_driver';
    case 'shipped':
      return 'delivering';
    case 'delivered':
      return 'delivered';
    default:
      return 'cancelled';
  }
}

export async function getOperations(ctx: Ctx, staff: StaffContext) {
  const cfg = ctx.config.orderAlerts;
  const now = ctx.now;
  const orders = await ctx.db.query(
    `SELECT o.id, o.order_number, o.status, o.placed_at, o.total, o.payment_method, o.shipping_address,
            o.driver_id, du.full_name AS driver_name, o.driver_seen_at,
            s.id AS store_id, s.name_ar AS store_name, s.phone AS store_phone, s.prep_hours,
            cu.full_name AS customer_name, cu.phone AS customer_phone,
            (SELECT COALESCE(SUM(quantity), 0) FROM order_items i WHERE i.order_id = o.id)::int AS items_count,
            ${orderThumbsSql(3)} AS thumbs,
            (SELECT max(h.changed_at) FROM order_status_history h WHERE h.order_id = o.id AND h.to_status = o.status) AS status_at,
            (SELECT min(h.changed_at) FROM order_status_history h WHERE h.order_id = o.id AND h.to_status = 'confirmed') AS confirmed_at
       FROM orders o
       JOIN stores s ON s.id = o.store_id
       JOIN users cu ON cu.id = o.customer_id
       LEFT JOIN users du ON du.id = o.driver_id
      WHERE o.status IN ('pending', 'confirmed', 'processing', 'shipped')
         OR (o.status IN ('delivered', 'cancelled') AND o.updated_at >= $1::timestamptz - interval '24 hours')
      ORDER BY o.placed_at
      LIMIT 500`,
    [now],
  );

  const contacts = staff.permissions.has('orders.assign_driver')
    ? await driverContacts(
        ctx.db,
        orders.rows.filter((r) => r.driver_id).map((r) => r.id as string),
        siteBase(ctx.config.seo.siteUrl),
      )
    : new Map<string, DriverContact>();
  const items: OperationsOrder[] = orders.rows.map((r) => {
    const status = r.status as string;
    const bucket = bucketOf(status, Boolean(r.driver_id));
    const placedAt = r.placed_at as Date;
    const since = (r.status_at as Date | null) ?? placedAt;
    const confirmedAt = (r.confirmed_at as Date | null) ?? since;
    const minutes = minutesBetween(now, since);
    let lateReason: string | null = null;
    if (bucket === 'new' && minutes >= cfg.pendingAlertMinutes) {
      lateReason = `لم يؤكده المتجر منذ ${arabicDuration(minutes)}`;
    } else if (bucket === 'awaiting_driver' || bucket === 'preparing') {
      const sinceConfirmed = minutesBetween(now, confirmedAt);
      const prepMinutes = Number(r.prep_hours) * 60;
      if (bucket === 'awaiting_driver' && sinceConfirmed >= cfg.assignMinutes) {
        lateReason = `بلا مندوب منذ ${arabicDuration(sinceConfirmed)}`;
      } else if (sinceConfirmed >= prepMinutes) {
        lateReason = `تجاوز وقت تجهيز المتجر (${r.prep_hours} ساعات)`;
      }
    } else if (bucket === 'delivering' && minutes >= cfg.deliveryMinutes) {
      lateReason = `في الطريق منذ ${arabicDuration(minutes)}`;
    }
    const a = (r.shipping_address ?? {}) as Record<string, string | null | undefined>;
    return {
      id: r.id,
      orderNumber: Number(r.order_number),
      status,
      bucket,
      late: lateReason !== null,
      lateReason,
      minutes,
      placedAt: placedAt.toISOString(),
      since: since.toISOString(),
      total: Number(r.total),
      paymentMethod: r.payment_method,
      itemsCount: r.items_count,
      thumbs: ((r.thumbs ?? []) as string[]).map((u) => mediaVariant(u, 320)),
      store: { id: r.store_id, name: r.store_name, phone: r.store_phone },
      customer: { name: (a.recipient_name as string) || r.customer_name || 'زبون', phone: (a.phone as string) || r.customer_phone },
      address: {
        city: a.city ?? null,
        district: a.district ?? null,
        street: a.street ?? null,
        landmark: a.landmark ?? null,
        mapsUrl: a.maps_url ?? null,
      },
      // Exact pin when the customer picked the address on the map (migration 0031), else the district.
      location: placeOnMap({ exact: addressPoint(a), city: a.city, district: a.district, seed: r.id }),
      driver: r.driver_id
        ? {
            id: r.driver_id,
            name: r.driver_name,
            seenAt: r.driver_seen_at ? (r.driver_seen_at as Date).toISOString() : null,
            whatsappUrl: contacts.get(r.id)?.whatsappUrl ?? null,
          }
        : null,
    };
  });

  const seeCustody = staff.permissions.has('custody.read');
  const drivers = await ctx.db.query(
    `SELECT d.user_id AS id, u.full_name, u.phone, d.city, d.vehicle, d.status,
            d.last_lat, d.last_lng, d.last_location_at,
            (SELECT count(*) FROM orders o WHERE o.driver_id = d.user_id
                AND o.status IN ('confirmed', 'processing', 'shipped'))::int AS active_orders,
            (SELECT COALESCE(SUM(o.total), 0) FROM orders o
              WHERE o.driver_id = d.user_id AND o.payment_method = 'cod' AND o.cash_collected_at IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM driver_settlement_orders x WHERE x.order_id = o.id))::bigint AS custody
       FROM drivers d JOIN users u ON u.id = d.user_id
      WHERE d.is_active
      ORDER BY (d.status = 'offline'), u.full_name`,
  );
  const staleMs = cfg.driverLocationStaleMinutes * 60_000;
  const driverItems: OperationsDriver[] = drivers.rows.map((r) => ({
    id: r.id,
    name: r.full_name,
    phone: r.phone,
    city: r.city,
    vehicle: r.vehicle,
    status: r.status,
    activeOrders: r.active_orders,
    custody: seeCustody ? Number(r.custody) : null,
    location:
      // No position for an offline driver (not tracked outside working hours).
      r.last_location_at === null || r.status === 'offline'
        ? null
        : {
            lat: Number(r.last_lat),
            lng: Number(r.last_lng),
            at: (r.last_location_at as Date).toISOString(),
            stale: now.getTime() - (r.last_location_at as Date).getTime() > staleMs,
          },
  }));

  const stores = await ctx.db.query(
    `SELECT s.id, s.name_ar, s.district, s.phone, s.city, s.lat, s.lng,
            (SELECT count(*) FROM orders o WHERE o.store_id = s.id
                AND o.status IN ('pending', 'confirmed', 'processing'))::int AS active_orders
       FROM stores s
      WHERE s.status = 'active' AND s.city IN (SELECT city FROM service_cities)
      ORDER BY s.name_ar`,
  );
  const storeItems: OperationsStore[] = stores.rows.map((r) => ({
    id: r.id,
    name: r.name_ar,
    district: r.district,
    phone: r.phone,
    activeOrders: r.active_orders,
    location: placeOnMap({
      exact: r.lat === null ? null : { lat: Number(r.lat), lng: Number(r.lng) },
      city: r.city,
      district: r.district,
      seed: r.id,
    }),
  }));

  const counts = Object.fromEntries(
    OPERATION_BUCKETS.map((b) => {
      const inBucket = items.filter((o) => o.bucket === b);
      return [b, { count: inBucket.length, late: inBucket.filter((o) => o.late).length }];
    }),
  ) as Record<OperationBucket, { count: number; late: number }>;

  return {
    now: now.toISOString(),
    sla: {
      pendingMinutes: cfg.pendingAlertMinutes,
      assignMinutes: cfg.assignMinutes,
      deliveryMinutes: cfg.deliveryMinutes,
      driverLocationStaleMinutes: cfg.driverLocationStaleMinutes,
    },
    counts,
    orders: items,
    drivers: driverItems,
    stores: storeItems,
  };
}

/** Staff pin a store on the operations map (`stores.write`); null clears it (back to its district). */
export async function setStoreLocation(
  ctx: Ctx,
  storeId: string,
  input: { lat: number; lng: number } | null,
  /** The pasted Google Maps link; undefined = keep the saved one, null = remove it. */
  mapsLink?: string | null,
) {
  const point = input ? roundPoint(input) : null;
  const { rows } = await ctx.db.query<{ maps_link: string | null }>(
    `UPDATE stores SET lat = $2, lng = $3, maps_link = CASE WHEN $4 THEN $5 ELSE maps_link END
      WHERE id = $1 RETURNING maps_link`,
    [storeId, point?.lat ?? null, point?.lng ?? null, mapsLink !== undefined, mapsLink ?? null],
  );
  if (!rows[0]) throw notFound('المتجر');
  const link = rows[0].maps_link;
  return { id: storeId, location: point, mapsLink: link, mapsUrl: point ? googleMapsUrl(point) : link };
}
