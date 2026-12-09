import type { DeliveryConfig } from '../../config.js';

/**
 * Delivery rules — pure functions, no I/O, so they are easy to test and change.
 * Every cart/order belongs to ONE store, so there is exactly one parcel.
 *
 * «توصيل مباشر» (owner decision, Dec 2026): ONE delivery for every order — Stylo's courier takes the
 * parcel from the store straight to the customer. No fast/regular choice, no surcharge.
 *    fee = store.delivery_fee
 *    ETA = now + prep_hours + transit (internal: drivers' order, never shown as «يصلك…»)
 * Arrivals outside courier hours move to the next delivery window.
 *
 * Stored as `delivery_mode = 'standard'`; `fastest` (and `unified`) remain only on older orders.
 */

/** Values clients may still send (older app builds); both mean the one direct delivery now. */
export const DELIVERY_MODES = ['fastest', 'standard'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];
/** The mode every new order is recorded with. */
export const DIRECT_DELIVERY: DeliveryMode = 'standard';

/** Libya is UTC+2 all year (no DST). */
const LIBYA_UTC_OFFSET_MS = 2 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface StoreShipmentInput {
  city: string;
  prepHours: number;
  deliveryFee: number;
}

export interface DeliveryQuote {
  mode: DeliveryMode;
  fee: number;
  arrivesAt: string;
  /** 0 = today, 1 = tomorrow, … (Libya local calendar days) — internal estimate. */
  dayOffset: number;
}

export function transitHours(storeCity: string, customerCity: string, cfg: DeliveryConfig): number {
  return storeCity === customerCity ? cfg.sameCityTransitHours : cfg.intercityTransitHours;
}

function toLocal(d: Date): Date {
  return new Date(d.getTime() + LIBYA_UTC_OFFSET_MS);
}

/** Moves an arrival time that falls outside courier hours to the next delivery window. */
export function fitToDeliveryWindow(at: Date, cfg: DeliveryConfig): Date {
  const local = toLocal(at);
  const hour = local.getUTCHours() + local.getUTCMinutes() / 60;
  if (hour >= cfg.windowStartHour && hour < cfg.windowEndHour) return at;
  const next = new Date(local);
  if (hour >= cfg.windowEndHour) next.setUTCDate(next.getUTCDate() + 1);
  next.setUTCHours(cfg.windowStartHour, 0, 0, 0);
  return new Date(next.getTime() - LIBYA_UTC_OFFSET_MS);
}

/** Calendar-day difference between two instants, in Libya local time. */
export function dayOffset(from: Date, to: Date): number {
  const a = toLocal(from);
  const b = toLocal(to);
  const da = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate());
  const db = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  return Math.round((db - da) / (24 * HOUR_MS));
}

function arrival(now: Date, hours: number, cfg: DeliveryConfig): Date {
  return fitToDeliveryWindow(new Date(now.getTime() + hours * HOUR_MS), cfg);
}

/** Estimated arrival (prep + transit) — used for ordering drivers' work, not shown to customers. */
export function estimateArrival(
  now: Date,
  prepHours: number,
  storeCity: string,
  customerCity: string,
  cfg: DeliveryConfig,
): Date {
  return arrival(now, prepHours + transitHours(storeCity, customerCity, cfg), cfg);
}

/** The one direct delivery for a store's parcel to the customer's city. */
export function quoteDelivery(
  store: StoreShipmentInput,
  customerCity: string,
  now: Date,
  cfg: DeliveryConfig,
): DeliveryQuote {
  const at = arrival(now, store.prepHours + transitHours(store.city, customerCity, cfg), cfg);
  return { mode: DIRECT_DELIVERY, fee: store.deliveryFee, arrivesAt: at.toISOString(), dayOffset: dayOffset(now, at) };
}
