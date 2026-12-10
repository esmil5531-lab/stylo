import * as Sentry from '@sentry/node';

import type { SentryConfig } from '../config.js';
import { inBackground } from './background.js';

/**
 * Error monitoring (Sentry). Off unless SENTRY_DSN holds a valid DSN: then every unexpected
 * 500 / database 503 is reported. Never sends personal data: no user, headers, cookies, body or
 * query string (phones and tokens travel there). A Sentry problem never breaks a request.
 */
let active = false;

export function initSentry(config: SentryConfig): boolean {
  if (active) return true;
  if (!config.dsn) return false;
  try {
    Sentry.init({
      dsn: config.dsn,
      environment: config.environment,
      release: config.release,
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
      tracesSampleRate: 0,
      // No automatic instrumentation of http/pg/fastify: only the errors we report below.
      defaultIntegrations: false,
      beforeSend: scrubEvent,
    });
    active = true;
  } catch (err) {
    console.warn('[stylo] Sentry not started:', err instanceof Error ? err.message : err);
  }
  return active;
}

export function sentryActive(): boolean {
  return active;
}

export function scrubEvent<E extends Sentry.ErrorEvent>(event: E): E {
  delete event.user;
  if (event.request) {
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.data;
    delete event.request.query_string;
    if (event.request.url) event.request.url = event.request.url.split('?')[0];
  }
  return event;
}

/** Reports an unexpected server error (no-op while monitoring is off). */
export function reportError(err: unknown, where: { method?: string; route?: string; code?: string } = {}): void {
  if (!active) return;
  try {
    Sentry.withScope((scope) => {
      if (where.method) scope.setTag('method', where.method);
      if (where.route) scope.setTag('route', where.route);
      if (where.code) scope.setTag('code', where.code);
      Sentry.captureException(err);
    });
    // Serverless: keep the function alive until the event has left.
    inBackground(Sentry.flush(2000));
  } catch {
    // monitoring must never break the answer
  }
}
