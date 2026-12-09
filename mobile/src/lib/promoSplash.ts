import { Platform } from 'react-native';

/**
 * «الدعاية المؤقتة» — the brand/promo splash before the home screen. Shown once per app launch
 * (native) or once per browser tab session (web, sessionStorage), never during onboarding.
 */
const KEY = 'stylo.promoSeen';
let shown = false;

export function promoAlreadyShown(): boolean {
  if (shown) return true;
  if (Platform.OS === 'web') {
    try {
      return globalThis.sessionStorage?.getItem(KEY) === '1';
    } catch {
      return false;
    }
  }
  return false;
}

export function markPromoShown(): void {
  shown = true;
  if (Platform.OS === 'web') {
    try {
      globalThis.sessionStorage?.setItem(KEY, '1');
    } catch {
      // private mode / blocked storage: once per page load is fine
    }
  }
}
