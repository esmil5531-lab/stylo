/**
 * The back-office session token (from phone + code sign-in). Kept in localStorage so a refresh
 * keeps you signed in; the server keeps admin sessions 30 days from their last use (the general
 * manager: 30 days after the last code) and ends them on «تسجيل الخروج» or a new password.
 */
const KEY = 'stylo-admin-session';

export function getToken(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string) {
  try {
    localStorage.setItem(KEY, token);
  } catch {
    /* private mode: the session lasts for this page only */
  }
  window.dispatchEvent(new Event('stylo-session'));
}

export function clearToken() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event('stylo-session'));
}

/**
 * «نسيت كلمة المرور؟»: set right before signing in with a code, so the back office asks for a new
 * password first (the server allows it without the old one for 15 minutes after the code).
 */
const RESET_KEY = 'stylo-admin-password-reset';

export function markPasswordReset(on: boolean) {
  try {
    if (on) sessionStorage.setItem(RESET_KEY, '1');
    else sessionStorage.removeItem(RESET_KEY);
  } catch {
    /* ignore */
  }
}

export function passwordResetPending(): boolean {
  try {
    return sessionStorage.getItem(RESET_KEY) === '1';
  } catch {
    return false;
  }
}
