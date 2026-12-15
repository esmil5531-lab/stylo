import { clearToken, getToken } from '@/lib/session';

/** Same-origin `/v1` (Vite proxies it to the API in development), unless VITE_API_URL is set. */
const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '/v1';

/** Error with an Arabic message from the API, safe to show as-is. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network', 'تعذّر الاتصال بالخادم. تأكد أن الـ API يعمل على المنفذ 4000');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Expired or revoked session: back to the sign-in screen.
    if (res.status === 401 && token) clearToken();
    const e = data?.error;
    throw new ApiError(res.status, e?.code ?? 'http_error', e?.message ?? 'حدث خطأ غير متوقع', e?.details);
  }
  return data as T;
}

export function errorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : 'حدث خطأ غير متوقع';
}

export function qs(params: Record<string, string | number | undefined>): string {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  return p.length ? `?${p.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
}

export type UploadPurpose = 'product' | 'banner' | 'look' | 'category' | 'logo';
export interface UploadedImage {
  id: string;
  url: string;
  urls: { sm: string; md: string; lg: string };
  width: number;
  height: number;
}

/** Longest side and size above which a photo is shrunk in the browser before it is sent. */
const UPLOAD_MAX_SIDE = 2400;
const UPLOAD_SHRINK_ABOVE = 2.5 * 1_048_576;

/**
 * Phone photos are often 4–12 MB: shrink big ones in the browser (≤ 2400 px, JPEG 0.9) so the
 * upload is quick on mobile networks and under the 4.5 MB request limit of serverless hosting
 * (Vercel). The server still resizes to 320/800/1600. Anything the browser cannot draw (HEIC on
 * some browsers) is sent unchanged.
 */
export async function shrinkPhoto(file: File, keepTransparency = false): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || !/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, UPLOAD_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= UPLOAD_SHRINK_ABOVE) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // A logo keeps its transparency (WebP with alpha); photos become JPEG on white.
    if (!keepTransparency) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((ok) =>
      keepTransparency ? canvas.toBlob(ok, 'image/webp', 0.95) : canvas.toBlob(ok, 'image/jpeg', 0.9),
    );
    if (keepTransparency && blob && blob.type !== 'image/webp') return file; // no WebP encoder: send as is
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

/** Sends one photo (raw body, its own content type); the API checks, resizes and stores it. */
export async function uploadImage(file: Blob, purpose: UploadPurpose): Promise<UploadedImage> {
  const body = file instanceof File ? await shrinkPhoto(file, purpose === 'logo') : file;
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': body.type || 'application/octet-stream' };
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${BASE}/admin/uploads?purpose=${purpose}`, { method: 'POST', headers, body });
  } catch {
    throw new ApiError(0, 'network', 'تعذّر رفع الصورة، تحقق من الاتصال');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) clearToken();
    const e = data?.error;
    const fallback = res.status === 413 ? 'حجم الصورة كبير جداً' : 'تعذّر رفع الصورة';
    throw new ApiError(res.status, e?.code ?? 'http_error', e?.message ?? fallback, e?.details);
  }
  return data as UploadedImage;
}
