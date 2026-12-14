import type { Queryable } from '../../db.js';
import type { Ctx } from '../../lib/context.js';
import { getServiceCities } from '../../lib/coverage.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { offerFee } from '../delivery/delivery.js';
import type { StaffContext } from './permissions.js';

/**
 * «التوصيل والعروض» (migration 0037, permission `delivery.pricing`):
 *  - «سقف رسوم التوصيل» per served city (Tripoli only today): no customer pays more than it,
 *    whatever a store's own fee. One number per city; opening a new city later needs no change here.
 *  - «عروض التوصيل»: a lower fee for one store (or every store) for a period — fixed fee, % off or
 *    free, optionally only above a cart amount. Never deleted: stopped with isActive false so past
 *    orders keep the offer they used. Stylo funds the discount (the store's dues never change).
 */

export type OfferKind = 'fixed' | 'percent' | 'free';
export type OfferState = 'live' | 'scheduled' | 'expired' | 'stopped';

export interface OfferInput {
  storeId: string | null;
  title: string;
  kind: OfferKind;
  value: number;
  minSubtotal: number | null;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
}

const SELECT = `
  SELECT o.id, o.store_id, s.name_ar AS store_name, s.delivery_fee AS store_fee, o.title_ar, o.kind, o.value,
         o.min_subtotal, o.starts_at, o.ends_at, o.is_active, o.created_at, o.updated_at,
         u.full_name AS created_by,
         (SELECT count(*)::int FROM orders x WHERE x.delivery_offer_id = o.id AND x.status <> 'cancelled') AS orders_count,
         (SELECT COALESCE(sum(x.base_shipping_fee - x.shipping_fee), 0)::bigint FROM orders x
           WHERE x.delivery_offer_id = o.id AND x.status <> 'cancelled') AS discount_total
    FROM delivery_offers o
    LEFT JOIN stores s ON s.id = o.store_id
    LEFT JOIN users u ON u.id = o.created_by`;

function state(r: { is_active: boolean; starts_at: Date; ends_at: Date }, now: Date): OfferState {
  if (!r.is_active) return 'stopped';
  if (r.starts_at > now) return 'scheduled';
  if (r.ends_at <= now) return 'expired';
  return 'live';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapOffer(r: any, now: Date) {
  return {
    id: r.id as string,
    store: r.store_id ? { id: r.store_id as string, name: r.store_name as string } : null,
    title: r.title_ar as string,
    kind: r.kind as OfferKind,
    value: Number(r.value),
    minSubtotal: r.min_subtotal === null ? null : Number(r.min_subtotal),
    startsAt: (r.starts_at as Date).toISOString(),
    endsAt: (r.ends_at as Date).toISOString(),
    isActive: r.is_active as boolean,
    state: state(r, now),
    /** The fee it gives on the store's own fee (null for an every-store offer). */
    exampleFee: r.store_id ? offerFee({ kind: r.kind, value: Number(r.value) }, Number(r.store_fee)) : null,
    ordersCount: r.orders_count as number,
    /** Σ (store fee − paid fee) of its orders: what Stylo gave up. */
    discountTotal: Number(r.discount_total),
    createdBy: r.created_by as string | null,
    updatedAt: (r.updated_at as Date).toISOString(),
  };
}

/** Caps of the served cities (Tripoli only at launch). */
export async function listCityCaps(db: Queryable) {
  const { rows } = await db.query(
    `SELECT city, max_delivery_fee FROM service_cities ORDER BY created_at, city`,
  );
  return rows.map((r) => ({ city: r.city as string, maxFee: r.max_delivery_fee === null ? null : Number(r.max_delivery_fee) }));
}

export async function getDeliveryPricing(ctx: Ctx) {
  const [caps, offers, stores] = await Promise.all([
    listCityCaps(ctx.db),
    ctx.db.query(`${SELECT} ORDER BY o.is_active DESC, o.ends_at DESC, o.created_at DESC LIMIT 200`),
    ctx.db.query(
      `SELECT s.id, s.name_ar, s.city, s.delivery_fee, s.status,
              EXISTS (SELECT 1 FROM service_cities sc WHERE sc.city = s.city) AS in_service_area
         FROM stores s ORDER BY (s.status = 'active') DESC, s.name_ar`,
    ),
  ]);
  return {
    cities: caps,
    offers: offers.rows.map((r) => mapOffer(r, ctx.now)),
    stores: stores.rows.map((r) => ({
      id: r.id as string,
      name: r.name_ar as string,
      city: r.city as string,
      deliveryFee: Number(r.delivery_fee),
      inServiceArea: r.in_service_area as boolean,
    })),
  };
}

/** «سقف رسوم التوصيل» of a served city; null removes it. */
export async function setCityCap(ctx: Ctx, city: string, maxFee: number | null) {
  const served = await getServiceCities(ctx.db);
  if (!served.includes(city)) throw badRequest('city_not_served', 'هذه المدينة ليست ضمن منطقة التوصيل');
  await ctx.db.query(`UPDATE service_cities SET max_delivery_fee = $2 WHERE city = $1`, [city, maxFee]);
  return { cities: await listCityCaps(ctx.db) };
}

function check(input: OfferInput) {
  if (Date.parse(input.endsAt) <= Date.parse(input.startsAt)) {
    throw badRequest('invalid_window', 'تاريخ نهاية العرض يجب أن يكون بعد بدايته');
  }
  if (input.kind === 'percent' && (input.value < 1 || input.value > 100)) {
    throw badRequest('invalid_percent', 'نسبة الخصم بين 1 و 100');
  }
}

function normalise(input: OfferInput): OfferInput {
  return { ...input, value: input.kind === 'free' ? 0 : input.value, title: input.title.trim() };
}

async function ensureStore(db: Queryable, storeId: string | null) {
  if (!storeId) return;
  const { rowCount } = await db.query(`SELECT 1 FROM stores WHERE id = $1`, [storeId]);
  if (!rowCount) throw notFound('المتجر');
}

async function findOffer(db: Queryable, id: string, now: Date) {
  const { rows } = await db.query(`${SELECT} WHERE o.id = $1`, [id]);
  if (!rows[0]) throw notFound('عرض التوصيل');
  return mapOffer(rows[0], now);
}

export async function createOffer(ctx: Ctx, staff: StaffContext, raw: OfferInput) {
  const input = normalise(raw);
  check(input);
  await ensureStore(ctx.db, input.storeId);
  const { rows } = await ctx.db.query(
    `INSERT INTO delivery_offers (store_id, title_ar, kind, value, min_subtotal, starts_at, ends_at, is_active, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [input.storeId, input.title, input.kind, input.value, input.minSubtotal, input.startsAt, input.endsAt, input.isActive, staff.userId],
  );
  return findOffer(ctx.db, rows[0].id as string, ctx.now);
}

export async function updateOffer(ctx: Ctx, id: string, patch: Partial<OfferInput>) {
  const current = await findOffer(ctx.db, id, ctx.now);
  const merged = normalise({
    storeId: patch.storeId !== undefined ? patch.storeId : current.store?.id ?? null,
    title: patch.title ?? current.title,
    kind: patch.kind ?? current.kind,
    value: patch.value ?? current.value,
    minSubtotal: patch.minSubtotal !== undefined ? patch.minSubtotal : current.minSubtotal,
    startsAt: patch.startsAt ?? current.startsAt,
    endsAt: patch.endsAt ?? current.endsAt,
    isActive: patch.isActive ?? current.isActive,
  });
  check(merged);
  await ensureStore(ctx.db, merged.storeId);
  await ctx.db.query(
    `UPDATE delivery_offers SET store_id = $2, title_ar = $3, kind = $4, value = $5, min_subtotal = $6,
            starts_at = $7, ends_at = $8, is_active = $9, updated_at = now()
      WHERE id = $1`,
    [id, merged.storeId, merged.title, merged.kind, merged.value, merged.minSubtotal, merged.startsAt, merged.endsAt, merged.isActive],
  );
  return findOffer(ctx.db, id, ctx.now);
}

/** What a store's own team sees (read-only): the cap of its city and its live/upcoming offers. */
export async function storeDeliveryPricing(ctx: Ctx, storeId: string) {
  const [cap, offers] = await Promise.all([
    ctx.db.query(
      `SELECT sc.max_delivery_fee FROM stores s JOIN service_cities sc ON sc.city = s.city WHERE s.id = $1`,
      [storeId],
    ),
    ctx.db.query(
      `${SELECT} WHERE o.is_active AND o.ends_at > $2 AND (o.store_id = $1 OR o.store_id IS NULL)
        ORDER BY o.starts_at`,
      [storeId, ctx.now],
    ),
  ]);
  const v = cap.rows[0]?.max_delivery_fee;
  return {
    cap: v === null || v === undefined ? null : Number(v),
    offers: offers.rows.map((r) => {
      const o = mapOffer(r, ctx.now);
      // A store never sees other stores' figures nor Stylo's totals.
      return { id: o.id, title: o.title, kind: o.kind, value: o.value, minSubtotal: o.minSubtotal, startsAt: o.startsAt, endsAt: o.endsAt, state: o.state, allStores: o.store === null };
    }),
  };
}
