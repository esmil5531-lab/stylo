import webpush from 'web-push';

import type { Queryable } from '../db.js';

/**
 * Web Push for the back office («إشعارات الطلبات على هذا الجهاز»): a store's team gets a system
 * notification for a new order even with the back office closed (Chrome / Edge / Firefox on a
 * computer or Android; Safari on iPhone once the page is added to the home screen).
 *
 * Keys: VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY (`npx web-push generate-vapid-keys`), private key on
 * the server only. Without them the feature is off and the back office hides its button.
 * Endpoints are accepted only from the browsers' push services (the server POSTs to them).
 */
export interface WebPushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface WebPushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface WebPushMessage {
  title: string;
  body: string;
  /** Back-office path opened by a click, e.g. /admin/orders/<id>. */
  url: string;
  tag?: string;
}

/** Sends one notification; resolves with the push service's HTTP status. */
export type WebPushSend = (sub: WebPushSubscription, payload: string) => Promise<number>;

export interface WebPusher {
  enabled: boolean;
  publicKey: string | null;
  sendToUsers(userIds: string[], message: WebPushMessage): Promise<number>;
}

/** Push services of the browsers (Chrome/Edge/Android, Firefox, Safari, Windows). */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

export function isPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

export function createWebPusher(
  cfg: WebPushConfig | undefined,
  deps: { db: Queryable; send?: WebPushSend; log?: (msg: string) => void },
): WebPusher {
  const send: WebPushSend =
    deps.send ??
    (async (sub, payload) => {
      try {
        const res = await webpush.sendNotification(sub, payload, {
          vapidDetails: cfg!,
          TTL: 3600,
          urgency: 'high',
          timeout: 10_000,
        });
        return res.statusCode;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status) return status;
        throw err;
      }
    });
  return {
    enabled: Boolean(cfg),
    publicKey: cfg?.publicKey ?? null,
    async sendToUsers(userIds, message) {
      if (!cfg || userIds.length === 0) return 0;
      const { rows } = await deps.db.query<{ endpoint: string; p256dh: string; auth: string }>(
        `SELECT endpoint, p256dh, auth FROM web_push_subscriptions WHERE user_id = ANY($1::uuid[])`,
        [userIds],
      );
      const payload = JSON.stringify(message);
      let delivered = 0;
      for (const r of rows) {
        try {
          const status = await send({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, payload);
          if (status >= 200 && status < 300) delivered += 1;
          // Gone (unsubscribed / browser data cleared): forget it.
          else if (status === 404 || status === 410) {
            await deps.db.query(`DELETE FROM web_push_subscriptions WHERE endpoint = $1`, [r.endpoint]);
          } else deps.log?.(`web push: ${status}`);
        } catch (err) {
          deps.log?.(`web push failed: ${(err as Error).message}`);
        }
      }
      return delivered;
    },
  };
}
