import type { Queryable } from '../../db.js';
import { priceDelivery, type DeliveryOffer, type DeliveryPricing } from './delivery.js';

/**
 * «سقف رسوم التوصيل» + live «عروض التوصيل» for one store (migration 0037). SQL fragments so
 * product cards read them in the same query; `alias` = the stores alias of the outer query.
 */
export const deliveryPricingSql = (alias: string, at = 'now()') => `
  (SELECT sc.max_delivery_fee FROM service_cities sc WHERE sc.city = ${alias}.city) AS delivery_cap,
  (SELECT COALESCE(json_agg(json_build_object(
            'id', o.id, 'title', o.title_ar, 'kind', o.kind, 'value', o.value,
            'minSubtotal', o.min_subtotal, 'endsAt', o.ends_at) ORDER BY o.ends_at), '[]'::json)
     FROM delivery_offers o
    WHERE o.is_active AND o.starts_at <= ${at} AND o.ends_at > ${at}
      AND (o.store_id = ${alias}.id OR o.store_id IS NULL)) AS delivery_offers`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readDeliveryPricing(row: any): DeliveryPricing {
  const offers = ((row.delivery_offers ?? []) as Record<string, unknown>[]).map(
    (o): DeliveryOffer => ({
      id: String(o.id),
      title: String(o.title),
      kind: o.kind as DeliveryOffer['kind'],
      value: Number(o.value),
      minSubtotal: o.minSubtotal === null || o.minSubtotal === undefined ? null : Number(o.minSubtotal),
      endsAt: new Date(String(o.endsAt)).toISOString(),
    }),
  );
  return { cap: row.delivery_cap === null || row.delivery_cap === undefined ? null : Number(row.delivery_cap), offers };
}

export async function loadDeliveryPricing(db: Queryable, storeId: string, now: Date): Promise<DeliveryPricing> {
  const { rows } = await db.query(`SELECT ${deliveryPricingSql('s', '$2')} FROM stores s WHERE s.id = $1`, [storeId, now]);
  return rows[0] ? readDeliveryPricing(rows[0]) : { cap: null, offers: [] };
}

/**
 * What a product card / store page shows when the cap or a live offer lowers the store's fee,
 * else null. `minSubtotal` = «فوق X» (the offer needs a cart of at least X).
 */
export interface DeliveryDeal {
  fee: number;
  baseFee: number;
  title: string | null;
  minSubtotal: number | null;
  endsAt: string | null;
}

export function deliveryDeal(baseFee: number, pricing: DeliveryPricing): DeliveryDeal | null {
  // What every cart gets first (cap + offers without a minimum); only when nothing lowers the fee
  // for every cart, the best offer that needs a minimum («توصيل مجاني فوق X»).
  const any = priceDelivery(baseFee, 0, pricing);
  const p = any.fee < baseFee ? any : priceDelivery(baseFee, null, pricing);
  if (p.fee >= baseFee) return null;
  return {
    fee: p.fee,
    baseFee,
    title: p.offer?.title ?? null,
    minSubtotal: p.offer?.minSubtotal ?? null,
    endsAt: p.offer?.endsAt ?? null,
  };
}
