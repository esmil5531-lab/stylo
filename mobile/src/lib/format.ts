import { ar } from '@/i18n/ar';

/** Decimal places per ISO currency. LYD uses dirhams: 1 د.ل = 1000. */
const MINOR_DIGITS: Record<string, number> = { LYD: 3, SAR: 2, USD: 2, EUR: 2 };
const SYMBOLS: Record<string, string> = { LYD: 'د.ل' };

function groupThousands(n: string): string {
  return n.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 199000 (LYD) → "199 د.ل"; 12500 → "12.5 د.ل". Amounts always arrive in minor units. */
export function formatPrice(minor: number, currency = 'LYD'): string {
  const digits = MINOR_DIGITS[currency] ?? 2;
  const value = minor / 10 ** digits;
  const [int, frac = ''] = value.toFixed(digits).split('.');
  const trimmed = frac.replace(/0+$/, '');
  const amount = groupThousands(int!) + (trimmed ? `.${trimmed}` : '');
  return `${amount} ${SYMBOLS[currency] ?? currency}`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

export function formatCount(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n);
}

/** «توصيل مباشر» (every order; older ones were «fastest»/«standard») · «توصيل موحد» (before single-store carts). */
export function deliveryModeLabel(mode: 'fastest' | 'standard' | 'unified'): string {
  return mode === 'unified' ? ar.delivery.unified : ar.delivery.direct;
}

/** Libya time (UTC+2, no daylight saving) as "3:05 م" — the same on every phone, whatever its zone. */
export function formatLibyaTime(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 2 * 3_600_000);
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, '0');
  return `${h % 12 || 12}:${m} ${h < 12 ? 'ص' : 'م'}`;
}

/** Libyan number → WhatsApp link digits: "+218 91 234 5678" / "0912345678" → "218912345678". */
export function whatsappNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('218')) return digits;
  return `218${digits.replace(/^0/, '')}`;
}

/** "اليوم 3:05 م" / "أمس 9:10 ص" / "24/11/2026" — calendar days in Libya time (UTC+2). */
export function formatWhen(iso: string, now = new Date()): string {
  const day = (d: Date) => Math.floor((d.getTime() + 2 * 3_600_000) / 86_400_000);
  const d = new Date(iso);
  const diff = day(now) - day(d);
  if (diff === 0) return ar.notifications.today(formatLibyaTime(iso));
  if (diff === 1) return ar.notifications.yesterday(formatLibyaTime(iso));
  return formatDate(iso);
}

/** Libyan number for display: +218912345678 → «091 234 5678» (anything else unchanged). */
export function formatLibyanPhone(phone: string): string {
  const m = /^\+218(\d{2})(\d{3})(\d{4})$/.exec(phone);
  return m ? `0${m[1]} ${m[2]} ${m[3]}` : phone;
}

/** «توصيل مجاني» · «توصيل بـ 5 د.ل» · «توصيل مجاني فوق 300 د.ل» for a delivery deal (0037). */
export function deliveryDealLabel(deal: { fee: number; minSubtotal: number | null }): string {
  const label = deal.fee === 0 ? ar.delivery.freeDelivery : ar.delivery.dealFee(formatPrice(deal.fee));
  return deal.minSubtotal ? ar.delivery.above(label, formatPrice(deal.minSubtotal)) : label;
}
