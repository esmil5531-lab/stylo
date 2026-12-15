import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';

import { resolveApiUrl } from '@/api/client';
import { getToken } from '@/lib/session';

/**
 * «الزوار والضغطات» — anonymous visit counting (POST /v1/events, migration 0040).
 * The device gets a random id (never the account, phone or name) and a visit id renewed after
 * 30 idle minutes. Events wait in a small queue and leave in batches (every few seconds, when the
 * app goes to the background or the tab is closed). Nothing here can ever break a screen: every
 * failure is silent and the queue is simply dropped.
 */

export type VisitEvent = {
  kind:
    | 'page_view'
    | 'product_view'
    | 'store_view'
    | 'look_view'
    | 'category_view'
    | 'search'
    | 'banner_view'
    | 'banner_click'
    | 'add_to_cart'
    | 'checkout_start';
  screen?: string;
  productId?: string;
  storeSlug?: string;
  lookId?: string;
  bannerId?: string;
  category?: string;
  q?: string;
  source?: string;
};

const VISITOR_KEY = 'stylo.visitor';
const SESSION_KEY = 'stylo.visit';
const IDLE_MS = 30 * 60_000;
const FLUSH_MS = 4000;
const MAX_BATCH = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

let visitorId: string | null = null;
let session: { id: string; last: number; fresh: boolean } | null = null;
let queue: VisitEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let started = false;

function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const b = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Website: read at once (localStorage is synchronous), so a closing tab can still send its batch. */
function webVisitor(): string {
  if (visitorId) return visitorId;
  let id: string | null = null;
  try {
    id = globalThis.localStorage?.getItem(VISITOR_KEY) ?? null;
  } catch {
    id = null;
  }
  if (!isUuid(id)) {
    id = newId();
    try {
      globalThis.localStorage?.setItem(VISITOR_KEY, id);
    } catch {
      /* storage blocked: a new id each page load, still anonymous */
    }
  }
  visitorId = id;
  return id;
}

async function loadVisitor(): Promise<string> {
  if (visitorId) return visitorId;
  if (Platform.OS === 'web') return webVisitor();
  let id: string | null = null;
  try {
    id = await SecureStore.getItemAsync(VISITOR_KEY);
  } catch {
    id = null;
  }
  if (!isUuid(id)) {
    id = newId();
    try {
      await SecureStore.setItemAsync(VISITOR_KEY, id);
    } catch {
      /* storage blocked: a new id each launch, still anonymous */
    }
  }
  visitorId = id;
  return id;
}

/** The current visit; a new one after 30 idle minutes (kept per tab on the website). */
function currentSession(now = Date.now()) {
  if (!session && Platform.OS === 'web') {
    try {
      const saved = JSON.parse(globalThis.sessionStorage?.getItem(SESSION_KEY) ?? 'null');
      if (saved && isUuid(saved.id) && typeof saved.last === 'number') session = { id: saved.id, last: saved.last, fresh: false };
    } catch {
      /* ignore */
    }
  }
  if (!session || now - session.last > IDLE_MS) session = { id: newId(), last: now, fresh: true };
  else session.last = now;
  if (Platform.OS === 'web') {
    try {
      globalThis.sessionStorage?.setItem(SESSION_KEY, JSON.stringify({ id: session.id, last: session.last }));
    } catch {
      /* ignore */
    }
  }
  return session;
}

function start() {
  if (started) return;
  started = true;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    // The tab is being closed or hidden: send what is waiting (keepalive survives the unload).
    window.addEventListener('pagehide', () => void flush(true));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void flush(true);
    });
  } else {
    AppState.addEventListener('change', (s) => {
      if (s !== 'active') void flush();
    });
  }
}

export function track(event: VisitEvent) {
  try {
    start();
    const s = currentSession();
    if (event.kind === 'page_view' && s.fresh) {
      s.fresh = false;
      // Where the visit came from (website): the referrer's host only, worked out by the server.
      if (Platform.OS === 'web' && typeof document !== 'undefined' && document.referrer) event = { ...event, source: document.referrer.slice(0, 200) };
    }
    queue.push(event);
    if (queue.length >= 20) void flush();
    else if (!timer) timer = setTimeout(() => void flush(), FLUSH_MS);
  } catch {
    /* never break a screen */
  }
}

async function flush(unloading = false) {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!queue.length) return;
  const events = queue.slice(0, MAX_BATCH);
  queue = queue.slice(MAX_BATCH);
  try {
    const id = Platform.OS === 'web' ? webVisitor() : await loadVisitor();
    const platform = Platform.OS === 'web' ? 'web' : Platform.OS === 'ios' ? 'ios' : 'android';
    const body = JSON.stringify({ visitorId: id, sessionId: currentSession().id, platform, events });
    const url = `${resolveApiUrl()}/events`;
    // A closing tab: the browser only promises to deliver a beacon (it carries no sign-in header).
    if (unloading && typeof navigator !== 'undefined' && navigator.sendBeacon?.(url, new Blob([body], { type: 'application/json' }))) {
      return;
    }
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const token = getToken();
    if (token) headers.authorization = `Bearer ${token}`; // lets the server leave the team's own visits out
    await fetch(url, { method: 'POST', headers, body, keepalive: unloading });
  } catch {
    /* offline: these few events are simply not counted */
  }
  if (queue.length) timer = setTimeout(() => void flush(), FLUSH_MS);
}

/** A page opened: its kind (for «الصفحات الأكثر فتحاً») and the thing it shows. */
export function trackPath(pathname: string, params: Record<string, string | string[] | undefined>) {
  const parts = pathname.split('/').filter(Boolean);
  const first = parts[0] ?? '';
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  if (first === 'driver' || first === 'staff-password') return; // the team at work
  const screen =
    first === ''
      ? 'home'
      : ['product', 'store', 'look', 'products', 'categories', 'cart', 'wishlist', 'orders', 'shared-cart', 'login', 'legal'].includes(first)
        ? first
        : ['account', 'profile', 'addresses', 'delete-account', 'notifications'].includes(first)
          ? 'account'
          : 'other';
  track({ kind: 'page_view', screen });
  const id = parts[1] ? decodeURIComponent(parts[1]) : undefined;
  if (first === 'product' && isUuid(id)) track({ kind: 'product_view', productId: id });
  if (first === 'store' && id) track({ kind: 'store_view', storeSlug: id.slice(0, 80) });
  if (first === 'look' && isUuid(id)) track({ kind: 'look_view', lookId: id });
  if (first === 'products') {
    const category = one(params.category);
    const q = one(params.q);
    if (category) track({ kind: 'category_view', category: category.slice(0, 80) });
    if (q?.trim()) track({ kind: 'search', q: q.trim().slice(0, 80) });
  }
}

const bannersSeen = new Set<string>();
/** A banner shown in the home carousel (once per banner per app launch / page load). */
export function trackBannerView(id: string) {
  if (!isUuid(id) || bannersSeen.has(id)) return;
  bannersSeen.add(id);
  track({ kind: 'banner_view', bannerId: id });
}
