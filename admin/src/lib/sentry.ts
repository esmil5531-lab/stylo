import * as Sentry from '@sentry/react';

/**
 * Error monitoring for the back office. Off unless VITE_SENTRY_DSN was set at build time
 * (on Vercel, SENTRY_DSN is copied into it by scripts/vercel-build.mjs). No personal data:
 * no user, headers, cookies, body or query string.
 */
const DSN = (import.meta.env.VITE_SENTRY_DSN ?? '').trim();
const VALID = /^https:\/\/[^@\s/]+@[^/\s@]+\/\d+$/.test(DSN);

export function initSentry(): void {
  if (!VALID || import.meta.env.DEV) return;
  try {
    Sentry.init({
      dsn: DSN,
      environment: import.meta.env.VITE_SENTRY_ENV || 'production',
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
      tracesSampleRate: 0,
      beforeSend(event) {
        delete event.user;
        if (event.request) {
          delete event.request.cookies;
          delete event.request.headers;
          delete event.request.data;
          delete event.request.query_string;
          if (event.request.url) event.request.url = event.request.url.split('?')[0];
        }
        return event;
      },
    });
    Sentry.setTag('app', 'admin');
  } catch {
    // monitoring must never stop the back office
  }
}
