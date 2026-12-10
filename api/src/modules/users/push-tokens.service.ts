import type { Ctx } from '../../lib/context.js';
import { requireAccount } from '../../lib/context.js';

/**
 * «الإشعارات الفورية»: the app registers its Expo push token after sign-in (customers: order status,
 * drivers: new assigned order) and removes it on sign-out. One device = one account: registering a
 * token already held by another account moves it (a shared phone gets only the current account's news).
 */
export async function savePushToken(ctx: Ctx, input: { token: string; platform: 'ios' | 'android' }) {
  const userId = requireAccount(ctx);
  await ctx.db.query(
    `INSERT INTO push_tokens (token, user_id, platform) VALUES ($1, $2, $3)
     ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, last_seen_at = now()`,
    [input.token, userId, input.platform],
  );
  return { ok: true };
}

export async function removePushToken(ctx: Ctx, token: string) {
  const userId = requireAccount(ctx);
  await ctx.db.query(`DELETE FROM push_tokens WHERE token = $1 AND user_id = $2`, [token, userId]);
  return { ok: true };
}
