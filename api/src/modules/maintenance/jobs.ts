import type { FastifyInstance } from 'fastify';

import { autoCancelLatePending } from '../admin/alerts.admin.js';
import { purgeIdleGuests } from '../auth/auth.service.js';
import { notifyOrderStatus } from '../orders/notify.js';
import { rollupAnalytics } from '../analytics/analytics.service.js';
import { purgeExpiredData } from './cleanup.js';

/**
 * The periodic jobs. A long-running server (`server.ts`) runs them on timers; on Vercel there
 * is no lasting process, so Vercel Cron calls /v1/internal/cron/* (cron.routes.ts) instead.
 */

/** Daily clean-up: idle guests, expired codes, sessions and shared carts, the old message log. */
export async function dailyCleanup(app: FastifyInstance, now = new Date()) {
  const guests = await purgeIdleGuests(app.db, now, app.config.auth.guestRetentionDays);
  const r = await purgeExpiredData(app.db, now, { messageLogDays: app.config.maintenance.messageLogDays });
  // Visits: finished days summed into the daily report, then raw events past retention deleted.
  const analytics = await rollupAnalytics(app.db, now, app.config.analytics.retentionDays).catch((err) => {
    app.log.warn({ err }, 'visitor analytics roll-up failed');
    return null;
  });
  const result = { guests, ...r, analytics };
  if (guests + r.otpCodes + r.sessions + r.sharedCarts + r.messageLog > 0) {
    app.log.info(
      `clean-up: ${guests} idle guests, ${r.otpCodes} codes, ${r.sessions} sessions, ${r.sharedCarts} shared carts, ${r.messageLog} message-log rows`,
    );
  }
  return result;
}

/** PENDING_AUTO_CANCEL_MINUTES > 0: cancel pending orders no store confirmed in time. */
export async function autoCancel(app: FastifyInstance, now = new Date()) {
  const minutes = app.config.orderAlerts.autoCancelPendingMinutes;
  const ids = await autoCancelLatePending(app.db, now, minutes);
  if (ids.length) app.log.warn(`auto-cancelled ${ids.length} order(s) not confirmed in ${minutes} min`);
  for (const id of ids) notifyOrderStatus(app, id);
  return { cancelled: ids.length };
}
