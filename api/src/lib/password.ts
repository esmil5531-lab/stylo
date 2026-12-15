import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * Staff passwords («كلمة مرور الطاقم», migration 0038). Stored only as
 * `scrypt$<log2 N>$<r>$<p>$<salt b64url>$<hash b64url>`: a random 16-byte salt per password and a
 * slow, memory-hard hash (scrypt, 32 MB), so a leaked database cannot be turned back into passwords
 * quickly. Comparison is constant-time. Passwords are never logged nor returned.
 */

const LOG_N = 15;
const R = 8;
const P = 1;
const KEY_LEN = 32;
const MAX_MEM = 64 * 1024 * 1024;

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

function scryptAsync(password: string, salt: Buffer, keyLen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFC'), salt, keyLen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEY_LEN, { N: 2 ** LOG_N, r: R, p: P, maxmem: MAX_MEM });
  return `scrypt$${LOG_N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

/** A real hash of a random secret: checked when the account does not exist, so timing tells nothing. */
let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(randomBytes(16).toString('hex'));
  return dummy;
}

export function isPasswordHash(stored: string | null | undefined): stored is string {
  return typeof stored === 'string' && /^scrypt\$\d{1,2}\$\d{1,2}\$\d{1,2}\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/.test(stored);
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!isPasswordHash(stored)) return false;
  const [, logN, r, p, salt, hash] = stored.split('$') as [string, string, string, string, string, string];
  const expected = Buffer.from(hash, 'base64url');
  const N = 2 ** Number(logN);
  if (N > 2 ** 17 || expected.length !== KEY_LEN) return false;
  const key = await scryptAsync(password.slice(0, PASSWORD_MAX), Buffer.from(salt, 'base64url'), expected.length, {
    N,
    r: Number(r),
    p: Number(p),
    maxmem: MAX_MEM,
  });
  return timingSafeEqual(key, expected);
}

/** Passwords anyone would try first (lower-cased comparison). */
const COMMON = new Set([
  '12345678', '123456789', '1234567890', '0123456789', '87654321', '11111111', '00000000', '12121212',
  '11223344', '12344321', 'password', 'password1', 'password123', 'passw0rd', 'qwerty123', 'qwertyuiop',
  'abcd1234', 'abc12345', 'a1234567', '1q2w3e4r', '1qaz2wsx', 'iloveyou', 'admin123', 'administrator',
  'welcome1', 'letmein1', 'stylo123', 'stylo1234', 'stylostylo', 'libya123', 'tripoli1', 'tripoli123',
  '20262026', '20252025', 'asdfghjk', 'zxcvbnm1',
]);

/** Why a new password is refused (Arabic, shown under the field), or null when it is fine. */
export function passwordProblem(password: string, phone: string | null): string | null {
  if (password.length < PASSWORD_MIN) return `كلمة المرور ${PASSWORD_MIN} أحرف على الأقل`;
  if (password.length > PASSWORD_MAX) return `كلمة المرور ${PASSWORD_MAX} حرفاً على الأكثر`;
  if (/^\s|\s$/.test(password)) return 'لا تبدأ كلمة المرور أو تنتهي بمسافة';
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return 'كلمة المرور سهلة التخمين، اختر غيرها';
  const digits = password.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, '');
  const local = (phone ?? '').replace(/^\+218/, '');
  if (local && digits.length >= 8 && (`0${local}`.includes(digits) || local.includes(digits) || digits.includes(local))) {
    return 'لا تستخدم رقم هاتفك ككلمة مرور';
  }
  return null;
}
