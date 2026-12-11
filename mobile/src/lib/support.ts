import Constants from 'expo-constants';

import { whatsappNumber } from './format';

/**
 * «تواصل معنا»: Stylo's customer-service WhatsApp number, from EXPO_PUBLIC_SUPPORT_WHATSAPP
 * (mobile/.env, e.g. 0912345678). Not set → the row is hidden.
 */
export function supportWhatsAppUrl(): string | null {
  const n = process.env.EXPO_PUBLIC_SUPPORT_WHATSAPP?.trim();
  return n ? `https://wa.me/${whatsappNumber(n)}` : null;
}

export const appVersion: string = Constants.expoConfig?.version ?? '';

/** Stylo support on WhatsApp with a ready message (e.g. the order number), or null when not set. */
export function supportWhatsAppMessageUrl(text: string): string | null {
  const base = supportWhatsAppUrl();
  return base ? `${base}?text=${encodeURIComponent(text)}` : null;
}
