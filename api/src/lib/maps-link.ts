import type { LatLng } from './geo.js';

/**
 * «الصق رابط موقعك من خرائط قوقل» / «موقع المتجر على خرائط قوقل»: reads the pin out of what is
 * pasted — a Google Maps link (any common form), plain "32.88, 13.19" or degrees
 * (32°53'14"N 13°11'28"E). Short share links (maps.app.goo.gl, goo.gl/maps) carry no coordinates:
 * they are followed, hop by hop, ONLY while every hop stays on a Google host over https (no
 * request ever goes anywhere the person chooses = no SSRF). Share links of a named place often end
 * on `?q=<name>&ftid=…` without coordinates; the pin is then read from the Google Maps page itself
 * (its preview image `staticmap?center=` / `markers=`, its embedded links, or its initial state).
 */

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const MAX_HOPS = 8;
const BUDGET_MS = 9_000;
/** A desktop browser: mobile agents get app-download pages instead of plain redirects. */
const BROWSER_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'accept-language': 'en-US,en;q=0.8,ar;q=0.6',
  accept: 'text/html,application/xhtml+xml',
  // Skips the cookie-consent interstitial some regions get.
  cookie: 'CONSENT=YES+; SOCS=CAI',
};

const toWestern = (s: string) =>
  s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.');

const valid = (lat: number, lng: number): LatLng | null =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)
    ? { lat, lng }
    : null;

const NUM = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
const PAIR = new RegExp(String.raw`^${NUM}\s*[,،]\s*\+?${NUM}$`);
/** 32°53'14.0"N 13°11'28.7"E (minutes/seconds optional). */
const DMS = /(\d{1,2})°\s*(?:(\d{1,2})['’′]\s*)?(?:(\d{1,2}(?:\.\d+)?)["”″]\s*)?([NS])[\s,+]*(\d{1,3})°\s*(?:(\d{1,2})['’′]\s*)?(?:(\d{1,2}(?:\.\d+)?)["”″]\s*)?([EW])/i;

function dms(text: string): LatLng | null {
  const m = DMS.exec(text);
  if (!m) return null;
  const part = (d?: string, mi?: string, s?: string) => Number(d ?? 0) + Number(mi ?? 0) / 60 + Number(s ?? 0) / 3600;
  const lat = part(m[1], m[2], m[3]) * (m[4]!.toUpperCase() === 'S' ? -1 : 1);
  const lng = part(m[5], m[6], m[7]) * (m[8]!.toUpperCase() === 'W' ? -1 : 1);
  return valid(Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6);
}

function decodeAll(text: string): string {
  let t = text
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u002f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .replace(/\+/g, ' ');
  for (let i = 0; i < 3; i++) {
    try {
      const d = decodeURIComponent(t);
      if (d === t) break;
      t = d;
    } catch {
      break;
    }
  }
  return t;
}

/** The pin in a full Google Maps URL or a "lat,lng" / degrees text, or null. No network. */
export function parseMapsLocation(input: string): LatLng | null {
  const text = decodeAll(toWestern(input.trim()));
  // The place itself (!3d lat !4d lng) is more exact than the camera position (@lat,lng).
  const place = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(text);
  if (place) return valid(Number(place[1]), Number(place[2]));
  const param = new RegExp(
    String.raw`[?&](?:q|query|ll|sll|destination|daddr|center|markers|viewpoint|cbll)=(?:loc:|[^&]*?\|)?\s*${NUM}\s*,\s*\+?${NUM}`,
  ).exec(text);
  if (param) return valid(Number(param[1]), Number(param[2]));
  const search = new RegExp(String.raw`/maps/(?:search|place|dir)/(?:[^/]*/)?${NUM},\s*\+?${NUM}`).exec(text);
  if (search) return valid(Number(search[1]), Number(search[2]));
  const at = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(text);
  if (at) return valid(Number(at[1]), Number(at[2]));
  const degrees = dms(text);
  if (degrees) return degrees;
  // Plain "32.887, 13.191" (only when the text is nothing else).
  if (!/^https?:/i.test(text)) {
    const plain = PAIR.exec(text);
    if (plain) return valid(Number(plain[1]), Number(plain[2]));
  }
  return null;
}

/** Hosts whose links we may follow (Google Maps and its short-link services). */
export function isGoogleMapsHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h === 'maps.app.goo.gl' ||
    h === 'goo.gl' ||
    h === 'g.co' ||
    h === 'maps.google.com' ||
    h === 'google.com' ||
    h === 'www.google.com' ||
    /^(www\.|maps\.)?google\.com\.ly$/.test(h) ||
    h === 'consent.google.com'
  );
}

/**
 * The pin inside a Google Maps HTML page, or the next Google Maps link to follow. Pages of a named
 * place keep it in the preview image (`staticmap?center=lat%2Clng`), in embedded /maps/ links and
 * in `APP_INITIALIZATION_STATE=[[[zoom,lng,lat]…`.
 */
/**
 * Google's server page of a text search (`?q=<name>` without coordinates) is not resolved yet: its
 * preview and initial state show the default world view centred on the USA (37.0625, -95.677068).
 * That is never a pin.
 */
const isDefaultView = (p: LatLng) => Math.abs(p.lat - 37.0625) < 0.01 && Math.abs(p.lng + 95.677068) < 0.01;
const pagePoint = (lat: number, lng: number): LatLng | null => {
  const p = valid(lat, lng);
  return p && !isDefaultView(p) ? p : null;
};

export function readMapsPage(html: string): { location: LatLng | null; next: string | null } {
  const page = decodeAll(html.slice(0, 600_000));
  for (const staticMap of page.matchAll(/staticmap\?[^"'<>\s]*?(?:markers|center)=(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/g)) {
    const p = pagePoint(Number(staticMap[1]), Number(staticMap[2]));
    if (p) return { location: p, next: null };
  }
  const urls = page.match(/https:\/\/(?:www\.|maps\.)?google\.[a-z.]+\/maps[^"'\s<>\\]*/g) ?? [];
  for (const u of urls) {
    const p = parseMapsLocation(u);
    if (p && !isDefaultView(p)) return { location: p, next: null };
  }
  const state = /APP_INITIALIZATION_STATE\s*=\s*\[\[\[\s*-?\d+(?:\.\d+)?\s*,\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*\]/.exec(page);
  if (state) {
    // [distance, lng, lat]
    const p = pagePoint(Number(state[2]), Number(state[1]));
    if (p) return { location: p, next: null };
  }
  const refresh = /http-equiv=["']?refresh["']?[^>]*url=([^"'>\s]+)/i.exec(page) ?? /location\.(?:replace|href)\s*\(?\s*=?\s*["']([^"']+)["']/.exec(page);
  return { location: null, next: refresh?.[1] ?? urls[0] ?? null };
}

/**
 * Pin from anything pasted: parsed directly when possible, else (short link) followed through at
 * most 8 Google hops within 9 s. null = no location found.
 */
export async function resolveMapsLocation(input: string, fetchImpl: FetchLike = (url, init) => fetch(url, init)): Promise<LatLng | null> {
  const direct = parseMapsLocation(input);
  if (direct) return direct;
  const m = /https?:\/\/[^\s"'<>]+/i.exec(toWestern(input.trim()));
  if (!m) return null;
  let url: URL;
  try {
    url = new URL(m[0]);
  } catch {
    return null;
  }
  const deadline = Date.now() + BUDGET_MS;
  const seen = new Set<string>();
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    if (url.protocol !== 'https:' || !isGoogleMapsHost(url.hostname)) return null;
    const href = url.toString();
    if (seen.has(href)) return null;
    seen.add(href);
    const left = deadline - Date.now();
    if (left <= 0) return null;
    let res: Response;
    try {
      res = await fetchImpl(href, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(left),
        headers: BROWSER_HEADERS,
      });
    } catch {
      return null;
    }
    const location = res.headers.get('location');
    let next: string | null = null;
    if (res.status >= 300 && res.status < 400 && location) {
      let target: URL;
      try {
        target = new URL(location, url);
      } catch {
        return null;
      }
      // Coordinates are trusted only from Google's own addresses.
      if (target.protocol !== 'https:' || !isGoogleMapsHost(target.hostname)) return null;
      const found = parseMapsLocation(location);
      if (found) return found;
      next = location;
    } else if (res.ok) {
      const page = readMapsPage(await res.text());
      if (page.location) return page.location;
      next = page.next;
    } else {
      return null;
    }
    if (!next) return null;
    try {
      url = new URL(next, url);
    } catch {
      return null;
    }
    // The consent page carries the real address in `continue=`.
    if (url.hostname === 'consent.google.com') {
      const cont = url.searchParams.get('continue');
      if (cont) {
        const found = parseMapsLocation(cont);
        if (found) return found;
        try {
          url = new URL(cont);
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * The Google Maps link inside what was pasted (https, Google host), as typed — kept for a store
 * when no pin can be read from it (the driver opens it as is). null = no such link.
 */
export function googleMapsLinkOf(input: string): string | null {
  const m = /https?:\/\/[^\s"'<>]+/i.exec(toWestern(input.trim()));
  if (!m) return null;
  try {
    const url = new URL(m[0]);
    if (url.protocol !== 'https:' || !isGoogleMapsHost(url.hostname) || url.href.length > 2000) return null;
    const h = url.hostname.toLowerCase();
    // Only map pages: never google.com/url?q=… or a search page that leads elsewhere.
    if (h !== 'maps.app.goo.gl' && h !== 'maps.google.com' && !url.pathname.startsWith('/maps')) return null;
    if (h === 'consent.google.com') return null;
    return url.href;
  } catch {
    return null;
  }
}
