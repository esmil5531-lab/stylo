import type { Queryable } from '../../db.js';
import { inTransaction } from '../../db.js';
import { requireAccount, type Ctx } from '../../lib/context.js';
import { AppError, badRequest, forbidden } from '../../lib/errors.js';
import { dummyHash, hashPassword, isPasswordHash, passwordProblem, verifyPassword } from '../../lib/password.js';
import { normalisePhone } from '../../lib/phone.js';
import { createSession, hashToken, mergeGuest, teamAccount, type AuthApp } from './auth.service.js';

/**
 * «كلمة مرور الطاقم» (migration 0038, owner request Dec 2026) — fewer sign-in messages for staff,
 * store owners and drivers; customers are untouched (they never have a password).
 *
 *  - First sign-in with a code → the app asks for a password (`passwordSetupRequired`).
 *  - Then: POST /auth/password/login { phone, password, app } → the same session a code gives.
 *  - «نسيت كلمة المرور؟» = sign in with a code, then PUT /auth/password within 15 minutes.
 *  - The general manager also needs a code every 30 days (`second_factor_required`).
 *
 * Wrong passwords: one message for every failure (unknown number, customer, wrong password), the
 * same hashing work in every case, and after 5 in a row the account is locked 15 minutes (doubling
 * with each further series, max 24 h). A code always works, so a lock never shuts anyone out.
 */

const INVALID = () => new AppError(401, 'invalid_credentials', 'رقم الهاتف أو كلمة المرور غير صحيحة');

/** A new password may replace an existing one without the current password this long after a code. */
const RESET_WINDOW_MS = 15 * 60_000;

export interface PasswordLoginInput {
  phone: string;
  password: string;
  app: AuthApp;
  userAgent?: string;
  guestUserId?: string | null;
}

function lockMinutes(ctx: Ctx, failed: number): number {
  const { passwordMaxAttempts: max, passwordLockMinutes: base } = ctx.config.auth;
  const series = Math.floor(failed / max);
  return Math.min(24 * 60, base * 2 ** Math.max(0, series - 1));
}

/** Records a wrong password (outside any transaction, so it is never rolled back). */
async function recordFailure(ctx: Ctx, userId: string) {
  const max = ctx.config.auth.passwordMaxAttempts;
  const { rows } = await ctx.db.query<{ password_failed: number }>(
    `UPDATE users SET password_failed = password_failed + 1 WHERE id = $1 RETURNING password_failed`,
    [userId],
  );
  const failed = rows[0]?.password_failed ?? 0;
  if (failed > 0 && failed % max === 0) {
    const until = new Date(ctx.now.getTime() + lockMinutes(ctx, failed) * 60_000);
    await ctx.db.query(`UPDATE users SET password_locked_until = $2 WHERE id = $1`, [userId, until]);
  }
}

function lockedError(until: Date, now: Date) {
  const minutes = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
  return new AppError(
    429,
    'password_locked',
    `محاولات خاطئة كثيرة. حاول بعد ${minutes} دقيقة، أو ادخل برمز SMS عبر «نسيت كلمة المرور؟»`,
    { retryAfter: minutes * 60 },
  );
}

export async function passwordLogin(ctx: Ctx, input: PasswordLoginInput) {
  const phone = normalisePhone(input.phone);
  const { rows } = await ctx.db.query(
    `SELECT id, full_name, phone, role::text AS role, password_hash, password_locked_until
       FROM users WHERE phone = $1 AND deleted_at IS NULL`,
    [phone],
  );
  const user = rows[0];
  const stored = isPasswordHash(user?.password_hash) ? (user.password_hash as string) : null;
  const team = user && stored ? await teamAccount(ctx.db, user.id as string) : null;

  if (user && team && user.password_locked_until && (user.password_locked_until as Date) > ctx.now) {
    throw lockedError(user.password_locked_until as Date, ctx.now);
  }
  // Same work whether the account exists or not: the answer time tells nothing.
  const ok = await verifyPassword(input.password, stored ?? (await dummyHash()));
  if (!user || !team || !stored || !ok) {
    if (user && team && stored) await recordFailure(ctx, user.id as string);
    throw INVALID();
  }

  if (input.app === 'admin') {
    const staff = await ctx.db.query(`SELECT is_active FROM staff_members WHERE user_id = $1`, [user.id]);
    if (!staff.rows[0]?.is_active) throw forbidden('هذا الرقم غير مسجّل كموظف في ستايلو. تواصل مع المدير.');
  }
  // The general manager: a one-time code at least every 30 days, password or not.
  const days = ctx.config.auth.generalManagerOtpDays;
  if (team.generalManager && (!team.otpVerifiedAt || ctx.now.getTime() - team.otpVerifiedAt.getTime() > days * 86_400_000)) {
    await ctx.db.query(`UPDATE users SET password_failed = 0, password_locked_until = NULL WHERE id = $1`, [user.id]);
    throw new AppError(
      403,
      'second_factor_required',
      `للحماية: حساب المدير العام يؤكَّد برمز SMS مرة كل ${days} يوماً. أرسلنا لك الخطوة التالية.`,
    );
  }

  return inTransaction(ctx.db, async (db) => {
    await db.query(`UPDATE users SET password_failed = 0, password_locked_until = NULL WHERE id = $1`, [user.id]);
    let merged = false;
    if (input.app === 'customer' && input.guestUserId && input.guestUserId !== user.id) {
      merged = await mergeGuest(db, input.guestUserId, user.id as string);
    }
    const session = await createSession(db, ctx, user.id as string, input.app, input.userAgent);
    return {
      ...session,
      mergedGuestCart: merged,
      passwordSetupRequired: false,
      user: { id: user.id as string, fullName: user.full_name as string, phone: user.phone as string, role: user.role as string },
    };
  });
}

/**
 * Sets or changes the caller's password (team accounts only). A first password needs nothing more
 * than the session; replacing one needs the current password, or a code in the last 15 minutes
 * («نسيت كلمة المرور؟»). Every other session of the account is signed out.
 */
export async function setPassword(
  ctx: Ctx,
  input: { password: string; currentPassword?: string },
  currentToken: string | null,
) {
  const userId = requireAccount(ctx);
  const team = await teamAccount(ctx.db, userId);
  if (!team) throw forbidden('كلمة المرور متاحة لحسابات الطاقم فقط (الموظفون والمتاجر والمندوبون)');
  const { rows } = await ctx.db.query(`SELECT phone, password_hash FROM users WHERE id = $1`, [userId]);
  const u = rows[0];

  if (team.hasPassword) {
    const recentCode = team.otpVerifiedAt && ctx.now.getTime() - team.otpVerifiedAt.getTime() <= RESET_WINDOW_MS;
    if (!recentCode) {
      if (!input.currentPassword) {
        throw badRequest('current_password_required', 'اكتب كلمة المرور الحالية، أو استخدم «نسيت كلمة المرور؟»');
      }
      if (!(await verifyPassword(input.currentPassword, u.password_hash as string))) {
        await recordFailure(ctx, userId);
        throw badRequest('invalid_current_password', 'كلمة المرور الحالية غير صحيحة');
      }
    }
  }
  const problem = passwordProblem(input.password, (u.phone as string | null) ?? null);
  if (problem) throw badRequest('weak_password', problem);

  const hash = await hashPassword(input.password);
  await inTransaction(ctx.db, async (db) => {
    await db.query(
      `UPDATE users SET password_hash = $2, password_set_at = $3, password_failed = 0, password_locked_until = NULL
        WHERE id = $1`,
      [userId, hash, ctx.now],
    );
    // A new password signs out every other device (this one stays signed in).
    await db.query(
      `UPDATE sessions SET revoked_at = $3
        WHERE user_id = $1 AND revoked_at IS NULL AND ($2::text IS NULL OR token_hash <> $2)`,
      [userId, currentToken ? hashToken(currentToken) : null, ctx.now],
    );
  });
  return { ok: true, passwordSetAt: ctx.now.toISOString() };
}

/** For /me screens: null = not a team account; else whether a password must still be set. */
export async function passwordState(db: Queryable, userId: string) {
  const team = await teamAccount(db, userId);
  return team ? { passwordSet: team.hasPassword } : null;
}
