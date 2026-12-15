import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

import type { Queryable } from '../../db.js';
import { inTransaction } from '../../db.js';
import type { Ctx } from '../../lib/context.js';
import { AppError, badRequest, forbidden } from '../../lib/errors.js';
import { normalisePhone } from '../../lib/phone.js';
import type { Messenger } from '../../lib/messaging.js';

/**
 * Sign-in with a Libyan mobile number + one-time code, for every kind of user:
 * customers (app 'customer'), and staff / store owners (app 'admin').
 *
 *  1. POST /auth/otp/request { phone }       → a 6-digit code by WhatsApp (valid 5 min)
 *  2. POST /auth/otp/verify  { phone, code } → { token, refreshToken } (opaque)
 *  3. POST /auth/refresh     { refreshToken } → a new pair (rotation), no code needed
 *
 * Customers: short access token (bearer, 24 h) + long refresh token (180 days, renewed on every
 * use, kept in the phone's secure storage) — the code is asked once per device. A refresh token
 * that was already rotated and is replayed later revokes the whole session (stolen token).
 * Guests (POST /auth/guest) browse and fill a cart without a phone; at sign-in their cart and
 * favourites move to the account and the guest row is deleted. Back office: 30 days from the last use, no refresh token
 * (the general manager: at most 30 days after the last code). Staff, store owners and drivers may
 * sign in with a password instead of a code — see password.service.ts.
 *
 * Only hashes are stored: sha256(pepper:phone:code) for codes, sha256(token) for sessions.
 * Limits: 5 wrong attempts per code, 5 codes per phone per hour, 30 s between codes.
 * A new number becomes a customer account on first sign-in (name required);
 * the back office only admits active staff.
 */

export type AuthApp = 'customer' | 'admin';

function hashCode(pepper: string, phone: string, code: string): string {
  return createHash('sha256').update(`${pepper}:${phone}:${code}`).digest('hex');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The caller's IP, never stored as such: a peppered hash, enough to count requests per connection. */
export function hashIp(pepper: string, ip: string): string {
  return createHash('sha256').update(`${pepper}:ip:${ip}`).digest('hex');
}

/**
 * Limits that cost money are counted in the database (Vercel runs several instances, each with its
 * own memory): requests per IP per hour, and sign-in messages per Libya day for all numbers
 * together (SMS_DAILY_MAX — staff and drivers are exempt so the back office always works).
 * Serialised by an advisory lock so two requests at the limit cannot both pass; the lock is held
 * only while counting and inserting, never while the message is sent.
 */
async function reserveOtp(
  ctx: Ctx,
  phone: string,
  ipHash: string | null,
  insert: (db: Queryable) => Promise<string>,
): Promise<string> {
  const cfg = ctx.config.auth;
  return inTransaction(ctx.db, async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('stylo.otp_limits'))`);
    if (ipHash) {
      const ip = await db.query(
        `SELECT count(*)::int AS n, min(created_at) AS oldest FROM otp_codes
          WHERE ip_hash = $1 AND created_at > $2::timestamptz - interval '1 hour'`,
        [ipHash, ctx.now],
      );
      if (ip.rows[0].n >= cfg.otpMaxPerIpHour) {
        const oldest = ip.rows[0].oldest as Date;
        const retryAfter = Math.max(1, Math.ceil((oldest.getTime() + 3_600_000 - ctx.now.getTime()) / 1000));
        throw new AppError(429, 'otp_ip_limit', 'طلبات رموز كثيرة من هذا الاتصال، حاول بعد قليل', { retryAfter });
      }
    }
    if (cfg.smsDailyMax > 0) {
      const team = await db.query(
        `SELECT 1 FROM users u
          WHERE u.phone = $1 AND u.deleted_at IS NULL
            AND (EXISTS (SELECT 1 FROM staff_members s WHERE s.user_id = u.id AND s.is_active)
                 OR EXISTS (SELECT 1 FROM drivers d WHERE d.user_id = u.id AND d.is_active))`,
        [phone],
      );
      if (!team.rows[0]) {
        const today = await db.query(
          `SELECT count(*)::int AS n FROM otp_codes
            WHERE created_at >= (date_trunc('day', $1::timestamptz AT TIME ZONE 'Africa/Tripoli') AT TIME ZONE 'Africa/Tripoli')
              AND ($2::text IS NULL OR phone <> $2)`,
          [ctx.now, cfg.reviewLogin?.phone ?? null],
        );
        if (today.rows[0].n >= cfg.smsDailyMax) {
          throw new AppError(
            429,
            'sms_daily_limit',
            'نعتذر، خدمة رمز الدخول مشغولة اليوم. حاول مرة أخرى غداً، أو تواصل مع خدمة عملاء ستايلو',
          );
        }
      }
    }
    return insert(db);
  });
}

export async function requestOtp(ctx: Ctx, messenger: Messenger, rawPhone: string, opts: { ip?: string } = {}) {
  const cfg = ctx.config.auth;
  const phone = normalisePhone(rawPhone);

  const { rows } = await ctx.db.query(
    `SELECT count(*)::int AS last_hour, max(created_at) AS last_at
       FROM otp_codes WHERE phone = $1 AND created_at > $2::timestamptz - interval '1 hour'`,
    [phone, ctx.now],
  );
  const lastAt = rows[0].last_at as Date | null;
  if (lastAt) {
    const wait = Math.ceil(cfg.otpResendSeconds - (ctx.now.getTime() - lastAt.getTime()) / 1000);
    if (wait > 0) {
      throw new AppError(429, 'otp_cooldown', `انتظر ${wait} ثانية قبل طلب رمز جديد`, { retryAfter: wait });
    }
  }
  if (rows[0].last_hour >= cfg.otpMaxPerHour) {
    throw new AppError(429, 'otp_limit', 'طلبت رموزاً كثيرة، حاول بعد ساعة');
  }

  // Store review account (REVIEW_LOGIN_PHONE/CODE, off by default): the fixed code, no message.
  const review = cfg.reviewLogin?.phone === phone ? cfg.reviewLogin : undefined;
  let code = review ? review.code : String(randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(ctx.now.getTime() + cfg.otpTtlSeconds * 1000);
  const ipHash = opts.ip ? hashIp(cfg.otpPepper, opts.ip) : null;
  const otpId = await reserveOtp(ctx, phone, review ? null : ipHash, async (db) => {
    const { rows: ins } = await db.query(
      `INSERT INTO otp_codes (phone, code_hash, expires_at, created_at, ip_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [phone, hashCode(cfg.otpPepper, phone, code), expiresAt, ctx.now, ipHash],
    );
    return ins[0].id as string;
  });
  if (review) {
    return {
      phone,
      channel: 'review' as const,
      expiresInSeconds: cfg.otpTtlSeconds,
      resendInSeconds: cfg.otpResendSeconds,
    };
  }
  try {
    const sent = await messenger.sendOtp(phone, code);
    // Resala makes up its own code: that is the one the customer reads, so keep its hash instead.
    if (sent && sent !== code) {
      code = sent;
      await ctx.db.query(
        `UPDATE otp_codes SET code_hash = $1 WHERE id = $2`,
        [hashCode(cfg.otpPepper, phone, code), otpId],
      );
    }
  } catch (err) {
    // Development shows the code on screen anyway: a refused WhatsApp send (test numbers, an
    // unapproved template) must not block sign-in there. Production reports it (503).
    if (!cfg.otpDevEcho) throw err;
  }

  return {
    phone,
    /** Where the code was sent: 'whatsapp' | 'sms' | 'console' (development). */
    channel: messenger.channel,
    expiresInSeconds: cfg.otpTtlSeconds,
    resendInSeconds: cfg.otpResendSeconds,
    // Development only: the code also comes back in the response and is shown on screen.
    ...(cfg.otpDevEcho ? { devCode: code } : {}),
  };
}

export interface VerifyInput {
  phone: string;
  code: string;
  app: AuthApp;
  fullName?: string;
  userAgent?: string;
  /** The caller's current guest account, if any (its cart moves to the signed-in account). */
  guestUserId?: string | null;
}

export async function verifyOtp(ctx: Ctx, input: VerifyInput) {
  const cfg = ctx.config.auth;
  const phone = normalisePhone(input.phone);
  const code = input.code.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).trim();

  // Step 1 — check the code OUTSIDE any transaction, so a wrong attempt is recorded for good
  // (inside the transaction the increment would be rolled back with the error = unlimited guesses).
  const { rows } = await ctx.db.query(
    `SELECT id, code_hash, attempts, expires_at FROM otp_codes
      WHERE phone = $1 AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [phone],
  );
  const otp = rows[0];
  if (!otp || (otp.expires_at as Date) <= ctx.now) {
    throw badRequest('code_expired', 'انتهت صلاحية الرمز، اطلب رمزاً جديداً');
  }
  if (otp.attempts >= cfg.otpMaxAttempts) {
    throw new AppError(429, 'too_many_attempts', 'محاولات خاطئة كثيرة، اطلب رمزاً جديداً');
  }
  if (!/^\d{6}$/.test(code) || !sameHash(otp.code_hash, hashCode(cfg.otpPepper, phone, code))) {
    const upd = await ctx.db.query<{ attempts: number }>(
      `UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts`,
      [otp.id],
    );
    const left = cfg.otpMaxAttempts - (upd.rows[0]?.attempts ?? cfg.otpMaxAttempts);
    throw badRequest('invalid_code', left > 0 ? `الرمز غير صحيح، تبقّت ${left} محاولات` : 'الرمز غير صحيح');
  }

  // Step 2 — the code is right: create the account/session atomically, using the code once.
  return inTransaction(ctx.db, async (db) => {
    const lock = await db.query(
      `SELECT id FROM otp_codes WHERE id = $1 AND consumed_at IS NULL AND attempts < $2 FOR UPDATE`,
      [otp.id, cfg.otpMaxAttempts],
    );
    if (!lock.rows[0]) throw badRequest('code_expired', 'انتهت صلاحية الرمز، اطلب رمزاً جديداً');

    let user = (await findUserByPhone(db, phone)) ?? null;

    // The store review account opens the customer app only: never the back office, and never a
    // staff, store or driver account (a fixed code must not reach orders, money or custody).
    if (cfg.reviewLogin?.phone === phone) {
      const role = user?.role as string | undefined;
      if (input.app !== 'customer' || (role && role !== 'customer')) {
        throw forbidden('هذا الرقم مخصّص لمراجعة المتجر ولا يفتح إلا حساب زبون.');
      }
    }

    if (input.app === 'admin') {
      // The back office never creates accounts: staff are added by an admin first.
      const staff = user
        ? await db.query(`SELECT is_active FROM staff_members WHERE user_id = $1`, [user.id])
        : { rows: [] };
      if (!staff.rows[0]?.is_active) {
        throw forbidden('هذا الرقم غير مسجّل كموظف في ستايلو. تواصل مع المدير.');
      }
    } else if (!user) {
      const fullName = input.fullName?.trim();
      // The code stays valid so the customer can resubmit it with their name.
      if (!fullName || fullName.length < 2) throw badRequest('name_required', 'أهلاً بك! اكتب اسمك لإنشاء الحساب');
      const created = await db.query(
        `INSERT INTO users (full_name, phone, role) VALUES ($1, $2, 'customer') RETURNING id, full_name, phone, role`,
        [fullName, phone],
      );
      user = created.rows[0];
    }
    const u = user!;

    await db.query(`UPDATE otp_codes SET consumed_at = $2 WHERE id = $1`, [otp.id, ctx.now]);
    // «كلمة مرور الطاقم»: a code proves the phone — it unlocks the password lock, allows a new
    // password for 15 minutes («نسيت كلمة المرور؟») and renews the general manager's 30 days.
    await db.query(
      `UPDATE users SET otp_verified_at = $2, password_failed = 0, password_locked_until = NULL WHERE id = $1`,
      [u.id, ctx.now],
    );

    // Signing in from a guest session: the guest's cart and favourites become the account's.
    let merged = false;
    if (input.app === 'customer' && input.guestUserId && input.guestUserId !== u.id) {
      merged = await mergeGuest(db, input.guestUserId, u.id as string);
    }

    const session = await createSession(db, ctx, u.id as string, input.app, input.userAgent);
    const team = await teamAccount(db, u.id as string);
    return {
      ...session,
      mergedGuestCart: merged,
      /** Staff, store owners and drivers without a password yet: the app asks for one now. */
      passwordSetupRequired: !!team && !team.hasPassword,
      user: { id: u.id as string, fullName: u.full_name as string, phone: u.phone as string, role: u.role as string },
    };
  });
}

export async function findUserByPhone(db: Queryable, phone: string) {
  const { rows } = await db.query(`SELECT id, full_name, phone, role FROM users WHERE phone = $1`, [phone]);
  return rows[0];
}

/** Bearer token → { userId, guest } (or null). Touches last_seen_at at most every 5 minutes. */
export async function resolveSession(
  db: Queryable,
  token: string,
  now: Date,
  adminSessionHours = 720,
): Promise<{ userId: string; guest: boolean } | null> {
  const { rows } = await db.query(
    `WITH s AS (
       UPDATE sessions SET last_seen_at = CASE WHEN last_seen_at < $2::timestamptz - interval '5 minutes'
                                               THEN $2 ELSE last_seen_at END,
              -- Back office: 30 days from the last use (never past absolute_expires_at).
              expires_at = CASE WHEN app = 'admin' AND absolute_expires_at IS NOT NULL
                                     AND last_seen_at < $2::timestamptz - interval '5 minutes'
                                THEN GREATEST(expires_at, LEAST($3::timestamptz, absolute_expires_at))
                                ELSE expires_at END
        WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2
        RETURNING user_id)
     SELECT s.user_id, u.role::text = 'guest' AS guest
       FROM s JOIN users u ON u.id = s.user_id
      WHERE u.deleted_at IS NULL`,
    [hashToken(token), now, new Date(now.getTime() + adminSessionHours * 3_600_000)],
  );
  const r = rows[0];
  return r ? { userId: r.user_id as string, guest: r.guest as boolean } : null;
}

// ----------------------------------------------------------------------------- sessions & refresh

export interface IssuedSession {
  token: string;
  expiresAt: string;
  /** Customers and guests only (back-office sessions last 30 days from their last use instead). */
  refreshToken?: string;
  refreshExpiresAt?: string;
}

const newSecret = () => randomBytes(32).toString('base64url');

export async function createSession(
  db: Queryable,
  ctx: Ctx,
  userId: string,
  app: AuthApp,
  userAgent?: string,
): Promise<IssuedSession> {
  const cfg = ctx.config.auth;
  const token = newSecret();
  if (app === 'admin') {
    // 30 days, renewed by use (resolveSession). The general manager's session never outlives the
    // 30 days after the last one-time code (the extra check, owner decision Dec 2026).
    const team = await teamAccount(db, userId);
    // Every new admin session gets a hard limit (sessions from before migration 0038 have none and
    // simply expire after their 12 hours): a year, or 30 days after the general manager's last code.
    const absolute =
      team?.generalManager && team.otpVerifiedAt
        ? new Date(team.otpVerifiedAt.getTime() + cfg.generalManagerOtpDays * 86_400_000)
        : new Date(ctx.now.getTime() + 365 * 86_400_000);
    let expiresAt = new Date(ctx.now.getTime() + cfg.adminSessionHours * 3_600_000);
    if (absolute < expiresAt) expiresAt = absolute;
    await db.query(
      `INSERT INTO sessions (user_id, token_hash, app, user_agent, created_at, last_seen_at, expires_at, absolute_expires_at)
       VALUES ($1, $2, 'admin', $3, $4, $4, $5, $6)`,
      [userId, hashToken(token), userAgent?.slice(0, 200) ?? null, ctx.now, expiresAt, absolute],
    );
    return { token, expiresAt: expiresAt.toISOString() };
  }
  const refreshToken = newSecret();
  const expiresAt = new Date(ctx.now.getTime() + cfg.customerAccessHours * 3_600_000);
  const refreshExpiresAt = new Date(ctx.now.getTime() + cfg.customerRefreshDays * 86_400_000);
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, app, user_agent, created_at, last_seen_at, expires_at,
                           refresh_hash, refresh_expires_at)
     VALUES ($1, $2, 'customer', $3, $4, $4, $5, $6, $7)`,
    [userId, hashToken(token), userAgent?.slice(0, 200) ?? null, ctx.now, expiresAt, hashToken(refreshToken), refreshExpiresAt],
  );
  return {
    token,
    expiresAt: expiresAt.toISOString(),
    refreshToken,
    refreshExpiresAt: refreshExpiresAt.toISOString(),
  };
}

/** Seconds during which a just-rotated refresh token may be replayed (its response was lost). */
const REFRESH_GRACE_SECONDS = 60;

/**
 * Exchanges a refresh token for a new access + refresh pair (the old refresh token stops working).
 * Replaying an already-rotated token after the grace period means it was copied: the session is
 * revoked and the person signs in again with a code.
 */
export async function refreshSession(ctx: Ctx, refreshToken: string): Promise<IssuedSession> {
  const cfg = ctx.config.auth;
  const h = hashToken(refreshToken);
  const expired = () => new AppError(401, 'session_expired', 'انتهت الجلسة، سجّل الدخول من جديد');
  const result = await inTransaction(ctx.db, async (db): Promise<IssuedSession | 'expired'> => {
    const { rows } = await db.query(
      `SELECT s.id, s.refresh_hash = $1 AS current, s.refreshed_at, s.refresh_expires_at, u.deleted_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE (s.refresh_hash = $1 OR s.previous_refresh_hash = $1) AND s.revoked_at IS NULL AND s.app = 'customer'
        FOR UPDATE OF s`,
      [h],
    );
    const s = rows[0];
    if (!s || s.deleted_at || (s.refresh_expires_at as Date) <= ctx.now) return 'expired';
    if (!s.current) {
      const age = s.refreshed_at ? (ctx.now.getTime() - (s.refreshed_at as Date).getTime()) / 1000 : Infinity;
      if (age > REFRESH_GRACE_SECONDS) {
        // Replayed old token: revoke (committed — the error is thrown after the transaction).
        await db.query(`UPDATE sessions SET revoked_at = $2 WHERE id = $1`, [s.id, ctx.now]);
        return 'expired';
      }
    }
    const token = newSecret();
    const next = newSecret();
    const expiresAt = new Date(ctx.now.getTime() + cfg.customerAccessHours * 3_600_000);
    const refreshExpiresAt = new Date(ctx.now.getTime() + cfg.customerRefreshDays * 86_400_000);
    await db.query(
      `UPDATE sessions SET token_hash = $2, expires_at = $3, refresh_hash = $4, refresh_expires_at = $5,
              previous_refresh_hash = CASE WHEN refresh_hash = $6 THEN $6 ELSE previous_refresh_hash END,
              refreshed_at = $7, last_seen_at = $7
        WHERE id = $1`,
      [s.id, hashToken(token), expiresAt, hashToken(next), refreshExpiresAt, h, ctx.now],
    );
    return { token, expiresAt: expiresAt.toISOString(), refreshToken: next, refreshExpiresAt: refreshExpiresAt.toISOString() };
  });
  if (result === 'expired') throw expired();
  return result;
}

/** An anonymous guest account + session: browsing, favourites and the cart, never checkout. */
export async function createGuest(ctx: Ctx, userAgent?: string) {
  return inTransaction(ctx.db, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO users (full_name, role) VALUES ('زائر', 'guest') RETURNING id`,
    );
    const session = await createSession(db, ctx, rows[0].id as string, 'customer', userAgent);
    return { ...session, user: { id: rows[0].id as string, role: 'guest' as const } };
  });
}

/**
 * Moves a guest's cart, favourites and shared carts to `userId`, then deletes the guest.
 * Cart rule (one store per cart): the guest cart is the newest intent — it replaces an account
 * cart from another store; from the same store the quantities add up (within stock).
 */
export async function mergeGuest(db: Queryable, guestId: string, userId: string): Promise<boolean> {
  const guest = await db.query(`SELECT 1 FROM users WHERE id = $1 AND role::text = 'guest' FOR UPDATE`, [guestId]);
  if (!guest.rows[0]) return false;
  const gc = await db.query(`SELECT store_id FROM carts WHERE user_id = $1`, [guestId]);
  let merged = false;
  if (gc.rows[0]) {
    const uc = await db.query(`SELECT store_id FROM carts WHERE user_id = $1 FOR UPDATE`, [userId]);
    if (uc.rows[0] && uc.rows[0].store_id !== gc.rows[0].store_id) {
      await db.query(`DELETE FROM carts WHERE user_id = $1`, [userId]);
    }
    await db.query(
      `INSERT INTO carts (user_id, store_id) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET updated_at = now()`,
      [userId, gc.rows[0].store_id],
    );
    await db.query(
      `INSERT INTO cart_items (user_id, variant_id, quantity)
       SELECT $1, ci.variant_id, ci.quantity FROM cart_items ci WHERE ci.user_id = $2
       ON CONFLICT (user_id, variant_id) DO UPDATE
         SET quantity = GREATEST(1, LEAST(cart_items.quantity + EXCLUDED.quantity, 20,
                                          (SELECT stock_qty FROM product_variants WHERE id = EXCLUDED.variant_id)))`,
      [userId, guestId],
    );
    merged = true;
  }
  await db.query(
    `INSERT INTO wishlist_items (user_id, product_id)
     SELECT $1, product_id FROM wishlist_items WHERE user_id = $2 ON CONFLICT DO NOTHING`,
    [userId, guestId],
  );
  await db.query(`UPDATE shared_carts SET owner_id = $1 WHERE owner_id = $2`, [userId, guestId]);
  await db.query(`DELETE FROM users WHERE id = $1 AND role::text = 'guest'`, [guestId]);
  return merged;
}

/** Deletes guests idle for `days` (they never have orders). Returns how many. */
export async function purgeIdleGuests(db: Queryable, now: Date, days: number): Promise<number> {
  const { rowCount } = await db.query(
    `DELETE FROM users u
      WHERE u.role::text = 'guest' AND u.phone IS NULL AND u.email IS NULL
        AND COALESCE((SELECT max(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id), u.created_at)
            < $1::timestamptz - make_interval(days => $2)`,
    [now, days],
  );
  return rowCount ?? 0;
}

export async function revokeSession(db: Queryable, token: string, now: Date) {
  await db.query(`UPDATE sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL`, [
    hashToken(token),
    now,
  ]);
}

/**
 * Staff, store owners and drivers («الطاقم»): who may have a password. Customers never do.
 * `generalManager` = an active super admin (a code every 30 days on top of the password).
 */
export async function teamAccount(db: Queryable, userId: string) {
  const { rows } = await db.query(
    `SELECT u.password_hash, u.otp_verified_at, u.role::text AS role,
            sm.is_active AS staff_active, sm.role_key,
            EXISTS (SELECT 1 FROM drivers d WHERE d.user_id = u.id AND d.is_active) AS driver_active
       FROM users u LEFT JOIN staff_members sm ON sm.user_id = u.id
      WHERE u.id = $1 AND u.deleted_at IS NULL`,
    [userId],
  );
  const r = rows[0];
  if (!r) return null;
  const team = r.staff_active === true || r.driver_active === true || r.role === 'vendor';
  if (!team) return null;
  return {
    hasPassword: typeof r.password_hash === 'string' && r.password_hash.startsWith('scrypt$'),
    otpVerifiedAt: (r.otp_verified_at as Date | null) ?? null,
    generalManager: r.staff_active === true && r.role_key === 'super_admin',
  };
}
