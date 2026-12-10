import type { Queryable } from '../db.js';
import type { FetchLike } from './messaging.js';

/**
 * Push notifications through Expo's push service (it forwards to Apple APNs / Google FCM with the
 * credentials stored in the EAS project — nothing secret lives here; EXPO_ACCESS_TOKEN is only
 * needed if «enhanced push security» is turned on in the Expo account).
 *
 * Fire-and-forget like WhatsApp: callers run it in the background and a failure never fails a
 * request. Tokens Expo reports as «DeviceNotRegistered» (app removed) are deleted.
 */
export interface PushConfig {
  enabled: boolean;
  url: string;
  accessToken?: string;
}

export interface PushMessage {
  title: string;
  body: string;
  /** Opened by the app when the notification is tapped: { url: '/orders/<id>' }. */
  data?: Record<string, string>;
}

export interface Pusher {
  /** Sends to every device of these users; returns how many devices Expo accepted. */
  sendToUsers(userIds: string[], message: PushMessage): Promise<number>;
}

const BATCH = 100; // Expo accepts up to 100 messages per request

export function createPusher(cfg: PushConfig, deps: { db: Queryable; fetch?: FetchLike; log?: (msg: string) => void }): Pusher {
  const doFetch: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
  return {
    async sendToUsers(userIds, message) {
      if (!cfg.enabled || userIds.length === 0) return 0;
      const { rows } = await deps.db.query<{ token: string }>(
        `SELECT token FROM push_tokens WHERE user_id = ANY($1::uuid[])`,
        [userIds],
      );
      let accepted = 0;
      for (let i = 0; i < rows.length; i += BATCH) {
        const tokens = rows.slice(i, i + BATCH).map((r) => r.token);
        const res = await doFetch(cfg.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...(cfg.accessToken ? { authorization: `Bearer ${cfg.accessToken}` } : {}),
          },
          body: JSON.stringify(
            tokens.map((to) => ({
              to,
              title: message.title,
              body: message.body,
              data: message.data ?? {},
              sound: 'default',
              priority: 'high',
              channelId: 'orders',
            })),
          ),
        });
        if (!res.ok) {
          deps.log?.(`push: Expo answered ${res.status}`);
          continue;
        }
        const json = (await res.json().catch(() => null)) as { data?: { status: string; details?: { error?: string } }[] } | null;
        const gone: string[] = [];
        (json?.data ?? []).forEach((ticket, j) => {
          if (ticket.status === 'ok') accepted += 1;
          else if (ticket.details?.error === 'DeviceNotRegistered' && tokens[j]) gone.push(tokens[j]);
        });
        if (gone.length) await deps.db.query(`DELETE FROM push_tokens WHERE token = ANY($1::text[])`, [gone]);
      }
      return accepted;
    },
  };
}
