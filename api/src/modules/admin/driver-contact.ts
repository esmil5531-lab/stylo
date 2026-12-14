import type { Queryable } from '../../db.js';

/**
 * «واتساب للمندوب»: a ready WhatsApp message for the order's driver (order number, store name,
 * address and phone, the customer's district, the cash to collect and a link that opens driver
 * mode). Built on the server from the order itself — it NEVER contains the delivery code, nor the
 * customer's name or phone (the driver sees those in the app).
 */
export interface DriverMessage {
  orderNumber: number;
  storeName: string;
  storeAddress: string | null;
  storePhone: string | null;
  customerArea: string | null;
  /** Google Maps link to the customer's pin (addresses picked on the map), else null. */
  customerMap?: string | null;
  /** Dirhams to collect in cash (0 = nothing: paid online or already collected). */
  collect: number;
  /** Driver's phone, +2189XXXXXXXX. */
  driverPhone: string | null;
  link: string;
}

export interface DriverContact {
  /** https://wa.me/<number>?text=… */
  whatsappUrl: string;
  text: string;
}

/** 199500 → «199.5 د.ل». */
const lyd = (dirhams: number) => `${(dirhams / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })} د.ل`;
/** +218912345678 → 0912345678 (what a Libyan driver dials). */
const localPhone = (p: string) => (p.startsWith('+218') ? `0${p.slice(4)}` : p);
/** Order numbers next to Arabic text: isolated, otherwise «#100023» shows as «100023#». */
const orderNo = (n: number) => `⁦#${n}⁩`;

export function driverMessageText(m: DriverMessage): string {
  const lines = [
    `طلب توصيل من ستايلو ${orderNo(m.orderNumber)}`,
    `المتجر: ${m.storeName}`,
    m.storeAddress ? `عنوان المتجر: ${m.storeAddress}` : null,
    m.storePhone ? `هاتف المتجر: ${localPhone(m.storePhone)}` : null,
    m.customerArea ? `التوصيل إلى: ${m.customerArea}` : null,
    m.customerMap ? `موقع التسليم على الخريطة: ${m.customerMap}` : null,
    m.collect > 0 ? `المبلغ المطلوب تحصيله: ${lyd(m.collect)}` : 'لا تحصيل نقدي (مدفوع)',
    `افتح الطلب في التطبيق: ${m.link}`,
  ];
  return lines.filter(Boolean).join('\n');
}

export function driverWhatsApp(m: DriverMessage): DriverContact | null {
  const digits = (m.driverPhone ?? '').replace(/\D/g, '');
  if (digits.length < 9) return null;
  const text = driverMessageText(m);
  return { whatsappUrl: `https://wa.me/${digits}?text=${encodeURIComponent(text)}`, text };
}

/** Active orders only: once delivered or cancelled there is nothing to tell the driver. */
const ACTIVE = ['confirmed', 'processing', 'shipped'];

/** WhatsApp messages for these orders' drivers (orders without a driver are left out). */
export async function driverContacts(
  db: Queryable,
  orderIds: string[],
  siteUrl: string,
): Promise<Map<string, DriverContact>> {
  const out = new Map<string, DriverContact>();
  if (orderIds.length === 0) return out;
  const { rows } = await db.query(
    `SELECT o.id, o.order_number, o.total, o.payment_method, o.cash_collected_at,
            o.shipping_address->>'district' AS district, o.shipping_address->>'city' AS city,
            o.shipping_address->>'maps_url' AS maps_url,
            s.name_ar AS store_name, s.district AS store_district, s.address_line AS store_address,
            s.city AS store_city, s.phone AS store_phone, du.phone AS driver_phone
       FROM orders o
       JOIN stores s ON s.id = o.store_id
       JOIN users du ON du.id = o.driver_id
      WHERE o.id = ANY($1::uuid[]) AND o.status = ANY($2::order_status[])`,
    [orderIds, ACTIVE],
  );
  for (const r of rows) {
    const contact = driverWhatsApp({
      orderNumber: Number(r.order_number),
      storeName: r.store_name,
      storeAddress: [r.store_district, r.store_address, r.store_city].filter(Boolean).join('، ') || null,
      storePhone: r.store_phone,
      customerArea: [r.district, r.city].filter(Boolean).join('، ') || null,
      customerMap: r.maps_url ?? null,
      collect: r.payment_method === 'cod' && !r.cash_collected_at ? Number(r.total) : 0,
      driverPhone: r.driver_phone,
      link: `${siteUrl}/driver?order=${r.id}`,
    });
    if (contact) out.set(r.id, contact);
  }
  return out;
}

/** The site the link points to: PUBLIC_SITE_URL (required in production), else the dev server. */
export const siteBase = (siteUrl: string | undefined) => siteUrl ?? 'http://localhost:4000';
