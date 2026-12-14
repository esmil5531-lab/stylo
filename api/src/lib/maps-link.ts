import type { LatLng } from './geo.js';

/**
 * «الصق رابط موقعك من خرائط قوقل»: reads the pin out of what a customer pastes — a Google Maps
 * link (any common form) or plain "32.88, 13.19". Short share links (maps.app.goo.gl, goo.gl/maps)
 * carry no coordinates: they are followed, redirect by redirect, ONLY while every hop stays on a
 * Google host (no request ever goes anywhere the customer chooses = no SSRF).
 */

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const toWestern = (s: string) =>
  s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

const valid = (lat: number, lng: number): LatLng | null =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;

const PAIR = /(-?\d{1,2}(?:\.\d+)?)\s*[,،]\s*\+?(-?\d{1,3}(?:\.\d+)?)/;

/** The pin in a full Google Maps URL or a "lat,lng" text, or null. No network. */
export function parseMapsLocation(input: string): LatLng | null {
  let text = toWestern(input.trim());
  try {
    text = decodeURIComponent(text);
  } catch {
    // keep the raw text
  }
  // The place itself (!3d lat !4d lng) is more exact than the camera position (@lat,lng).
  const place = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(text);
  if (place) return valid(Number(place[1]), Number(place[2]));
  const param = /[?&](?:q|query|ll|destination|center|daddr|sll)=(?:loc:)?\s*(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)/.exec(text);
  if (param) return valid(Number(param[1]), Number(param[2]));
  const at = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(text);
  if (at) return valid(Number(at[1]), Number(at[2]));
  const search = /\/maps\/(?:search|place|dir)\/(?:[^/]*\/)?(-?\d+(?:\.\d+)?),\s*\+?(-?\d+(?:\.\d+)?)/.exec(text);
  if (search) return valid(Number(search[1]), Number(search[2]));
  // Plain "32.887, 13.191" (only when the text is nothing else).
  if (!/^https?:/i.test(text)) {
    const plain = new RegExp(`^${PAIR.source}$`).exec(text);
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
 * Pin from anything pasted: parsed directly when possible, else (short link) followed through at
 * most 5 Google redirects with a 5 s budget. null = no location found.
 */
export async function resolveMapsLocation(input: string, fetchImpl: FetchLike = (url, init) => fetch(url, init)): Promise<LatLng | null> {
  const direct = parseMapsLocation(input);
  if (direct) return direct;
  const m = /https?:\/\/[^\s]+/i.exec(input.trim());
  if (!m) return null;
  let url: URL;
  try {
    url = new URL(m[0]);
  } catch {
    return null;
  }
  const deadline = Date.now() + 5_000;
  for (let hop = 0; hop < 5; hop++) {
    if (url.protocol !== 'https:' || !isGoogleMapsHost(url.hostname)) return null;
    const left = deadline - Date.now();
    if (left <= 0) return null;
    let res: Response;
    try {
      res = await fetchImpl(url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(left),
        headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) StyloAddress/1.0' },
      });
    } catch {
      return null;
    }
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      const next = parseMapsLocation(location);
      if (next) return next;
      try {
        url = new URL(location, url);
      } catch {
        return null;
      }
      continue;
    }
    if (!res.ok) return null;
    // Some pages put the final URL in the HTML (og:url / canonical) instead of a redirect.
    const body = (await res.text()).slice(0, 200_000);
    const inPage = /https:\/\/www\.google\.[a-z.]+\/maps\/[^"'\s<>]+/.exec(body);
    return inPage ? parseMapsLocation(inPage[0].replace(/&amp;/g, '&')) : null;
  }
  return null;
}
