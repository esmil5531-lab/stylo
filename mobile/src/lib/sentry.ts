import * as Sentry from '@sentry/react-native';
import { Platform } from 'react-native';

/**
 * Error monitoring (Sentry) for the app and the customer website. OFF unless
 * EXPO_PUBLIC_SENTRY_DSN is set at build time (EAS environment variables for the app, the Vercel
 * build for the website — `SENTRY_DSN` is copied there by scripts/vercel-build.mjs). Nothing is
 * sent from development builds unless EXPO_PUBLIC_SENTRY_DEV=1.
 *
 * Privacy: no user, cookies, headers or request bodies (phone numbers, codes, addresses).
 */
const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim() ?? '';
export const sentryEnabled = /^https:\/\/[^@\s]+@[^/\s]+\/\d+$/.test(DSN);
let started = false;

export function initSentry(): void {
  if (!sentryEnabled || started) return;
  // The website is pre-rendered in Node at build time: start only in a real browser / phone.
  if (Platform.OS === 'web' && typeof window === 'undefined') return;
  started = true;
  try {
    Sentry.init({
      dsn: DSN,
      enabled: !__DEV__ || process.env.EXPO_PUBLIC_SENTRY_DEV === '1',
      environment: process.env.EXPO_PUBLIC_SENTRY_ENV || (__DEV__ ? 'development' : 'production'),
      sendDefaultPii: false,
      tracesSampleRate: 0,
      beforeSend(event) {
        delete event.user;
        if (event.request) {
          delete event.request.cookies;
          delete event.request.headers;
          delete event.request.data;
          if (event.request.url) event.request.url = event.request.url.split('?')[0];
        }
        return event;
      },
    });
    Sentry.setTag('platform', Platform.OS);
  } catch {
    // Monitoring must never stop the app.
  }
}
