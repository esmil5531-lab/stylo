import { request } from '@/api/client';

/**
 * «إشعارات الطلبات على هذا الجهاز» (Web Push): the browser subscribes with the server's public
 * key and sends the subscription to `/v1/admin/push/subscription`; the service worker
 * (`public/sw.js`) shows each new order even with the back office closed.
 */
export function webPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const base = import.meta.env.BASE_URL; // /admin/
  return navigator.serviceWorker.register(`${base}sw.js`, { scope: base });
}

/** Subscribes this browser (permission must already be granted) and tells the server. */
export async function enableWebPush(publicKey: string): Promise<void> {
  const reg = await registration();
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await request('PUT', '/admin/push/subscription', { endpoint: json.endpoint, keys: json.keys });
}

/** Before signing out: this browser stops receiving the account's alerts. */
export async function disableWebPush(): Promise<void> {
  if (!webPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await request('DELETE', `/admin/push/subscription?endpoint=${encodeURIComponent(sub.endpoint)}`).catch(() => undefined);
    await sub.unsubscribe();
  } catch {
    /* nothing to undo */
  }
}
