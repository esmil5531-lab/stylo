import type { Queryable } from '../../db.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { mediaVariant } from '../../lib/media.js';
import { addDays, libyaToday, resolveRange, type ReportQuery } from '../admin/reports.admin.js';
import type { StaffContext } from '../admin/permissions.js';

/**
 * «الزوار والضغطات» + «التقرير اليومي» (migration 0040).
 *
 * Anonymous by design: the app/site makes up a random visitor id (and a session id renewed after
 * 30 idle minutes) and sends small batches of events. No account, name, phone or IP address is
 * stored with an event; staff, drivers and store accounts are not counted, nor robots.
 * Raw events are kept `retentionDays` (90) and summed every day into analytics_daily /
 * analytics_store_daily, which are kept for good (the daily reference).
 *
 * Definitions:
 *  - visitors (زوار) of a day = distinct devices that day; over a period the summary gives both
 *    the sum of daily visitors and, while the raw events are kept, the distinct devices.
 *  - new visitor (جديد) = the device was first seen that day.
 *  - funnel (مسار الطلب) per day: visitors → saw a product → added to cart → opened checkout →
 *    orders placed (from the orders table, not from events).
 */

const TZ = 'Africa/Tripoli';

export const EVENT_KINDS = [
  'page_view',
  'product_view',
  'store_view',
  'look_view',
  'category_view',
  'search',
  'banner_view',
  'banner_click',
  'add_to_cart',
  'checkout_start',
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const PLATFORMS = ['web', 'ios', 'android'] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface IncomingEvent {
  kind: EventKind;
  screen?: string;
  productId?: string;
  storeId?: string;
  storeSlug?: string;
  lookId?: string;
  bannerId?: string;
  category?: string;
  q?: string;
  source?: string;
}

export interface EventBatch {
  visitorId: string;
  sessionId: string;
  platform: Platform;
  events: IncomingEvent[];
}

const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|whatsapp|curl|wget|python|node-fetch|axios/i;
const TEAM_ROLES = new Set(['admin', 'staff', 'driver', 'vendor']);

export function isBot(userAgent: string | undefined): boolean {
  return !userAgent || BOT_UA.test(userAgent);
}

/** Where a web visit came from: the referrer's host only (no path, no query). */
export function cleanSource(source: string | undefined, ownHost?: string): string | null {
  if (!source) return null;
  let host = source.trim().toLowerCase();
  try {
    if (host.includes('/')) host = new URL(host.includes('://') ? host : `https://${host}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '').replace(/^m\./, '').replace(/^l\./, '').replace(/^lm\./, '');
  if (!/^[a-z0-9.-]{3,60}$/.test(host) || !host.includes('.')) return null;
  if (ownHost && (host === ownHost || host.endsWith(`.${ownHost}`))) return null;
  return host;
}

/** Search words as typed, tidied (lower case, single spaces, ≤ 60 characters). */
export function cleanQuery(q: string | undefined): string | null {
  const t = (q ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60);
  return t.length >= 1 ? t : null;
}

/** Records one batch. Returns how many events were kept (0 for robots, staff and drivers). */
export async function ingestEvents(ctx: Ctx, batch: EventBatch, userAgent: string | undefined): Promise<number> {
  if (!ctx.config.analytics.enabled || isBot(userAgent) || !batch.events.length) return 0;
  let signedIn = false;
  if (ctx.userId && !ctx.guest) {
    const { rows } = await ctx.db.query(`SELECT role::text AS role FROM users WHERE id = $1`, [ctx.userId]);
    if (rows[0] && TEAM_ROLES.has(rows[0].role)) return 0; // the team's own visits are not traffic
    signedIn = true;
  }

  const uuids = (pick: (e: IncomingEvent) => string | undefined) => [
    ...new Set(batch.events.map(pick).filter((v): v is string => !!v)),
  ];
  const [products, stores, looks, banners] = await Promise.all([
    lookup(ctx.db, `SELECT id::text, store_id::text AS store FROM products WHERE id = ANY($1::uuid[])`, uuids((e) => e.productId)),
    ctx.db.query(
      `SELECT id::text, slug FROM stores WHERE id = ANY($1::uuid[]) OR slug = ANY($2::text[])`,
      [uuids((e) => e.storeId), uuids((e) => e.storeSlug)],
    ),
    lookup(ctx.db, `SELECT id::text, store_id::text AS store FROM looks WHERE id = ANY($1::uuid[])`, uuids((e) => e.lookId)),
    lookup(ctx.db, `SELECT id::text, NULL AS store FROM banners WHERE id = ANY($1::uuid[])`, uuids((e) => e.bannerId)),
  ]);
  const storeById = new Set(stores.rows.map((r) => r.id as string));
  const storeBySlug = new Map(stores.rows.map((r) => [r.slug as string, r.id as string]));
  const ownHost = ctx.config.seo.siteUrl ? new URL(ctx.config.seo.siteUrl).hostname.replace(/^www\./, '') : undefined;

  const rows: unknown[][] = [];
  for (const e of batch.events) {
    const productId = e.productId && products.has(e.productId) ? e.productId : null;
    const lookId = e.lookId && looks.has(e.lookId) ? e.lookId : null;
    const bannerId = e.bannerId && banners.has(e.bannerId) ? e.bannerId : null;
    const storeId =
      (productId && products.get(productId)) ||
      (lookId && looks.get(lookId)) ||
      (e.storeId && storeById.has(e.storeId) ? e.storeId : null) ||
      (e.storeSlug ? (storeBySlug.get(e.storeSlug) ?? null) : null);
    // An event about a thing that does not exist is dropped (typos, old links, made-up ids).
    if ((e.kind === 'product_view' || e.kind === 'add_to_cart') && !productId) continue;
    if (e.kind === 'store_view' && !storeId) continue;
    if (e.kind === 'look_view' && !lookId) continue;
    if ((e.kind === 'banner_view' || e.kind === 'banner_click') && !bannerId) continue;
    const query = e.kind === 'search' ? cleanQuery(e.q) : null;
    if (e.kind === 'search' && !query) continue;
    const category = e.kind === 'category_view' ? (e.category?.trim().toLowerCase().slice(0, 80) || null) : null;
    if (e.kind === 'category_view' && !category) continue;
    rows.push([
      e.kind,
      e.screen?.slice(0, 40) ?? null,
      storeId,
      productId,
      lookId,
      bannerId,
      category,
      query,
      e.kind === 'page_view' ? cleanSource(e.source, ownHost) : null,
    ]);
  }
  if (!rows.length) return 0;

  const col = (i: number) => rows.map((r) => r[i]);
  await ctx.db.query(
    `INSERT INTO analytics_visitors (id, platform, first_seen_at, last_seen_at) VALUES ($1, $2, $3, $3)
     ON CONFLICT (id) DO UPDATE SET last_seen_at = GREATEST(analytics_visitors.last_seen_at, EXCLUDED.last_seen_at)`,
    [batch.visitorId, batch.platform, ctx.now],
  );
  await ctx.db.query(
    `INSERT INTO analytics_events
       (occurred_at, visitor_id, session_id, platform, signed_in, kind, screen, store_id, product_id,
        look_id, banner_id, category, query, source)
     SELECT $1, $2, $3, $4, $5, x.* FROM unnest($6::text[], $7::text[], $8::uuid[], $9::uuid[], $10::uuid[],
                                               $11::uuid[], $12::text[], $13::text[], $14::text[]) AS x`,
    [ctx.now, batch.visitorId, batch.sessionId, batch.platform, signedIn, col(0), col(1), col(2), col(3), col(4), col(5), col(6), col(7), col(8)],
  );
  return rows.length;
}

async function lookup(db: Queryable, sql: string, ids: string[]): Promise<Map<string, string | null>> {
  if (!ids.length) return new Map();
  const { rows } = await db.query(sql, [ids]);
  return new Map(rows.map((r) => [r.id as string, (r.store as string | null) ?? null]));
}

// ------------------------------------------------------------------ daily summaries

export interface DayRow {
  day: string;
  visitors: number;
  newVisitors: number;
  sessions: number;
  pageViews: number;
  webVisitors: number;
  appVisitors: number;
  signedInVisitors: number;
  productViewers: number;
  productViews: number;
  storeViews: number;
  bannerViews: number;
  bannerClicks: number;
  cartAdders: number;
  addToCart: number;
  checkoutStarters: number;
  orders: number;
  /** Distinct visitors in each Libya hour 0…23. */
  hourly: number[];
}

export interface StoreDayRow {
  day: string;
  visitors: number;
  storeViews: number;
  productViews: number;
  addToCart: number;
}

const emptyDay = (day: string): DayRow => ({
  day,
  visitors: 0,
  newVisitors: 0,
  sessions: 0,
  pageViews: 0,
  webVisitors: 0,
  appVisitors: 0,
  signedInVisitors: 0,
  productViewers: 0,
  productViews: 0,
  storeViews: 0,
  bannerViews: 0,
  bannerClicks: 0,
  cartAdders: 0,
  addToCart: 0,
  checkoutStarters: 0,
  orders: 0,
  hourly: Array(24).fill(0),
});

/** Libya day range as timestamps: $1 from day, $2 to day. */
const IN_RANGE = (col: string) =>
  `${col} >= ($1::date::timestamp AT TIME ZONE '${TZ}') AND ${col} < (($2::date + 1)::timestamp AT TIME ZONE '${TZ}')`;
const DAY_OF = (col: string) => `(${col} AT TIME ZONE '${TZ}')::date::text`;

/** The platform's numbers per day, computed from the raw events (and the orders table). */
export async function computeDays(db: Queryable, from: string, to: string): Promise<Map<string, DayRow>> {
  const [ev, hours, fresh, orders] = await Promise.all([
    db.query(
      `SELECT ${DAY_OF('occurred_at')} AS day,
              count(DISTINCT visitor_id)::int AS visitors,
              count(DISTINCT session_id)::int AS sessions,
              count(*) FILTER (WHERE kind = 'page_view')::int AS page_views,
              count(DISTINCT visitor_id) FILTER (WHERE platform = 'web')::int AS web_visitors,
              count(DISTINCT visitor_id) FILTER (WHERE platform <> 'web')::int AS app_visitors,
              count(DISTINCT visitor_id) FILTER (WHERE signed_in)::int AS signed_in_visitors,
              count(DISTINCT visitor_id) FILTER (WHERE kind = 'product_view')::int AS product_viewers,
              count(*) FILTER (WHERE kind = 'product_view')::int AS product_views,
              count(*) FILTER (WHERE kind = 'store_view')::int AS store_views,
              count(*) FILTER (WHERE kind = 'banner_view')::int AS banner_views,
              count(*) FILTER (WHERE kind = 'banner_click')::int AS banner_clicks,
              count(DISTINCT visitor_id) FILTER (WHERE kind = 'add_to_cart')::int AS cart_adders,
              count(*) FILTER (WHERE kind = 'add_to_cart')::int AS add_to_cart,
              count(DISTINCT visitor_id) FILTER (WHERE kind = 'checkout_start')::int AS checkout_starters
         FROM analytics_events WHERE ${IN_RANGE('occurred_at')} GROUP BY 1`,
      [from, to],
    ),
    db.query(
      `SELECT ${DAY_OF('occurred_at')} AS day,
              extract(hour FROM occurred_at AT TIME ZONE '${TZ}')::int AS hour,
              count(DISTINCT visitor_id)::int AS n
         FROM analytics_events WHERE ${IN_RANGE('occurred_at')} GROUP BY 1, 2`,
      [from, to],
    ),
    db.query(
      `SELECT ${DAY_OF('first_seen_at')} AS day, count(*)::int AS n
         FROM analytics_visitors WHERE ${IN_RANGE('first_seen_at')} GROUP BY 1`,
      [from, to],
    ),
    db.query(
      `SELECT ${DAY_OF('placed_at')} AS day, count(*)::int AS n FROM orders WHERE ${IN_RANGE('placed_at')} GROUP BY 1`,
      [from, to],
    ),
  ]);
  const out = new Map<string, DayRow>();
  const get = (day: string) => {
    let d = out.get(day);
    if (!d) out.set(day, (d = emptyDay(day)));
    return d;
  };
  for (const r of ev.rows) {
    Object.assign(get(r.day), {
      visitors: r.visitors,
      sessions: r.sessions,
      pageViews: r.page_views,
      webVisitors: r.web_visitors,
      appVisitors: r.app_visitors,
      signedInVisitors: r.signed_in_visitors,
      productViewers: r.product_viewers,
      productViews: r.product_views,
      storeViews: r.store_views,
      bannerViews: r.banner_views,
      bannerClicks: r.banner_clicks,
      cartAdders: r.cart_adders,
      addToCart: r.add_to_cart,
      checkoutStarters: r.checkout_starters,
    });
  }
  for (const r of hours.rows) get(r.day).hourly[r.hour] = r.n;
  for (const r of fresh.rows) get(r.day).newVisitors = r.n;
  for (const r of orders.rows) get(r.day).orders = r.n;
  return out;
}

/** One store's numbers per day, from the raw events. */
export async function computeStoreDays(db: Queryable, from: string, to: string, storeId: string | null) {
  const { rows } = await db.query(
    `SELECT ${DAY_OF('occurred_at')} AS day, store_id::text AS store_id,
            count(DISTINCT visitor_id)::int AS visitors,
            count(*) FILTER (WHERE kind = 'store_view')::int AS store_views,
            count(*) FILTER (WHERE kind = 'product_view')::int AS product_views,
            count(*) FILTER (WHERE kind = 'add_to_cart')::int AS add_to_cart
       FROM analytics_events
      WHERE ${IN_RANGE('occurred_at')} AND store_id IS NOT NULL
        AND kind IN ('store_view', 'product_view', 'add_to_cart', 'look_view')
        AND ($3::uuid IS NULL OR store_id = $3::uuid)
      GROUP BY 1, 2`,
    [from, to, storeId],
  );
  return rows.map((r) => ({
    storeId: r.store_id as string,
    day: r.day as string,
    visitors: r.visitors as number,
    storeViews: r.store_views as number,
    productViews: r.product_views as number,
    addToCart: r.add_to_cart as number,
  }));
}

/**
 * Daily job: sums every finished day still in the raw events into analytics_daily /
 * analytics_store_daily (yesterday and the day before are always re-summed), then deletes raw
 * events older than `retentionDays` and devices unseen for 400 days. Safe to run many times.
 */
export async function rollupAnalytics(db: Queryable, now: Date, retentionDays: number) {
  const today = libyaToday(now);
  const yesterday = addDays(today, -1);
  const oldest = await db.query(
    `SELECT ${DAY_OF('min(occurred_at)')} AS day FROM analytics_events WHERE occurred_at < ($1::date::timestamp AT TIME ZONE '${TZ}')`,
    [today],
  );
  let summed = 0;
  const first: string | null = oldest.rows[0]?.day ?? null;
  if (first) {
    const stored = await db.query(`SELECT day::text FROM analytics_daily WHERE day BETWEEN $1 AND $2`, [first, yesterday]);
    const done = new Set(stored.rows.map((r) => r.day as string));
    const todo: string[] = [];
    for (let d = first; d <= yesterday; d = addDays(d, 1)) {
      if (!done.has(d) || d >= addDays(today, -2)) todo.push(d);
    }
    if (todo.length) {
      const from = todo[0]!;
      const days = await computeDays(db, from, yesterday);
      const storeDays = await computeStoreDays(db, from, yesterday, null);
      for (const day of todo) {
        const r = days.get(day) ?? emptyDay(day);
        await db.query(
          `INSERT INTO analytics_daily (day, visitors, new_visitors, sessions, page_views, web_visitors, app_visitors,
             signed_in_visitors, product_viewers, product_views, store_views, banner_views, banner_clicks,
             cart_adders, add_to_cart, checkout_starters, orders, hourly, computed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
           ON CONFLICT (day) DO UPDATE SET visitors = EXCLUDED.visitors, new_visitors = EXCLUDED.new_visitors,
             sessions = EXCLUDED.sessions, page_views = EXCLUDED.page_views, web_visitors = EXCLUDED.web_visitors,
             app_visitors = EXCLUDED.app_visitors, signed_in_visitors = EXCLUDED.signed_in_visitors,
             product_viewers = EXCLUDED.product_viewers, product_views = EXCLUDED.product_views,
             store_views = EXCLUDED.store_views, banner_views = EXCLUDED.banner_views,
             banner_clicks = EXCLUDED.banner_clicks, cart_adders = EXCLUDED.cart_adders,
             add_to_cart = EXCLUDED.add_to_cart, checkout_starters = EXCLUDED.checkout_starters,
             orders = EXCLUDED.orders, hourly = EXCLUDED.hourly, computed_at = EXCLUDED.computed_at`,
          [day, r.visitors, r.newVisitors, r.sessions, r.pageViews, r.webVisitors, r.appVisitors, r.signedInVisitors,
           r.productViewers, r.productViews, r.storeViews, r.bannerViews, r.bannerClicks, r.cartAdders, r.addToCart,
           r.checkoutStarters, r.orders, r.hourly, now],
        );
        summed++;
      }
      const todoSet = new Set(todo);
      await db.query(`DELETE FROM analytics_store_daily WHERE day = ANY($1::date[])`, [todo]);
      for (const s of storeDays.filter((x) => todoSet.has(x.day))) {
        await db.query(
          `INSERT INTO analytics_store_daily (day, store_id, visitors, store_views, product_views, add_to_cart)
           SELECT $1, $2, $3, $4, $5, $6 WHERE EXISTS (SELECT 1 FROM stores WHERE id = $2)`,
          [s.day, s.storeId, s.visitors, s.storeViews, s.productViews, s.addToCart],
        );
      }
    }
  }
  // Raw events go only once their day is summed (every day before today is, just above).
  const purged = await db.query(
    `DELETE FROM analytics_events WHERE occurred_at < (($1::date - $2::int)::timestamp AT TIME ZONE '${TZ}')`,
    [today, retentionDays],
  );
  const visitors = await db.query(`DELETE FROM analytics_visitors WHERE last_seen_at < $1::timestamptz - interval '400 days'`, [now]);
  return { summedDays: summed, purgedEvents: purged.rowCount ?? 0, purgedVisitors: visitors.rowCount ?? 0 };
}

// ------------------------------------------------------------------ reports

function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The first day the raw events still cover (older days exist only as daily summaries). */
function rawFrom(now: Date, retentionDays: number) {
  return addDays(libyaToday(now), -retentionDays);
}

const sum = (rows: DayRow[], k: keyof Omit<DayRow, 'day' | 'hourly'>) => rows.reduce((a, r) => a + r[k], 0);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
/** A share that cannot exceed 100 % (orders also come from older apps that send no visits). */
const share = (a: number, b: number) => (b > 0 && a <= b ? pct(a, b) : null);

/** Full report («الزوار والضغطات»): `analytics.view`. */
export async function getVisitorReport(ctx: Ctx, q: ReportQuery) {
  const range = resolveRange(q, ctx.now);
  const retention = ctx.config.analytics.retentionDays;
  const rawStart = rawFrom(ctx.now, retention);
  const stored = await ctx.db.query(`SELECT *, day::text AS d FROM analytics_daily WHERE day BETWEEN $1 AND $2`, [range.from, range.to]);
  const storedDays = new Map<string, DayRow>(
    stored.rows.map((r) => [
      r.d as string,
      {
        day: '',
        visitors: r.visitors,
        newVisitors: r.new_visitors,
        sessions: r.sessions,
        pageViews: r.page_views,
        webVisitors: r.web_visitors,
        appVisitors: r.app_visitors,
        signedInVisitors: r.signed_in_visitors,
        productViewers: r.product_viewers,
        productViews: r.product_views,
        storeViews: r.store_views,
        bannerViews: r.banner_views,
        bannerClicks: r.banner_clicks,
        cartAdders: r.cart_adders,
        addToCart: r.add_to_cart,
        checkoutStarters: r.checkout_starters,
        orders: r.orders,
        hourly: r.hourly,
      },
    ]),
  );
  const liveFrom = range.from > rawStart ? range.from : rawStart;
  const live = liveFrom <= range.to ? await computeDays(ctx.db, liveFrom, range.to) : new Map<string, DayRow>();
  const daily = eachDay(range.from, range.to).map((day) => ({ ...(storedDays.get(day) ?? live.get(day) ?? emptyDay(day)), day }));

  const hourly = Array.from({ length: 24 }, (_, h) => daily.reduce((a, r) => a + (r.hourly[h] ?? 0), 0));
  const peak = hourly.reduce((best, n, h) => (n > hourly[best]! ? h : best), 0);

  // Lists come from the raw events, so they cover at most the last `retention` days.
  const listFrom = range.from > rawStart ? range.from : rawStart;
  const listsCovered = listFrom <= range.to;
  const lp = [listFrom, range.to];
  const empty = { rows: [] as Record<string, unknown>[] };
  const [unique, products, stores, looks, categories, searches, banners, screens, sources, platforms] = listsCovered
    ? await Promise.all([
        range.from >= rawStart
          ? ctx.db.query(`SELECT count(DISTINCT visitor_id)::int AS n FROM analytics_events WHERE ${IN_RANGE('occurred_at')}`, lp)
          : Promise.resolve({ rows: [{ n: null }] }),
        ctx.db.query(
          `WITH v AS (
             SELECT product_id, count(*) FILTER (WHERE kind = 'product_view')::int AS views,
                    count(DISTINCT visitor_id) FILTER (WHERE kind = 'product_view')::int AS viewers,
                    count(*) FILTER (WHERE kind = 'add_to_cart')::int AS adds
               FROM analytics_events WHERE ${IN_RANGE('occurred_at')} AND product_id IS NOT NULL
              GROUP BY 1 ORDER BY views DESC, adds DESC LIMIT 15)
           SELECT v.*, p.name_ar, s.name_ar AS store_name,
                  (SELECT pi.url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.sort_order LIMIT 1) AS image_url,
                  (SELECT COALESCE(SUM(oi.quantity), 0)::int FROM order_items oi JOIN orders o ON o.id = oi.order_id
                    WHERE oi.product_id = v.product_id AND o.status <> 'cancelled' AND ${IN_RANGE('o.placed_at')}) AS sold
             FROM v JOIN products p ON p.id = v.product_id JOIN stores s ON s.id = p.store_id
            ORDER BY v.views DESC, v.adds DESC`,
          lp,
        ),
        ctx.db.query(
          `SELECT e.store_id, s.name_ar, count(*) FILTER (WHERE kind = 'store_view')::int AS store_views,
                  count(*) FILTER (WHERE kind = 'product_view')::int AS product_views,
                  count(*) FILTER (WHERE kind = 'add_to_cart')::int AS adds,
                  count(DISTINCT visitor_id)::int AS visitors
             FROM analytics_events e JOIN stores s ON s.id = e.store_id
            WHERE ${IN_RANGE('occurred_at')} AND kind IN ('store_view', 'product_view', 'add_to_cart')
            GROUP BY 1, 2 ORDER BY visitors DESC, store_views DESC LIMIT 10`,
          lp,
        ),
        ctx.db.query(
          `SELECT e.look_id, l.title_ar AS title, count(*)::int AS views, count(DISTINCT visitor_id)::int AS visitors
             FROM analytics_events e JOIN looks l ON l.id = e.look_id
            WHERE ${IN_RANGE('occurred_at')} AND kind = 'look_view' GROUP BY 1, 2 ORDER BY views DESC LIMIT 10`,
          lp,
        ),
        ctx.db.query(
          `SELECT e.category AS slug, c.name_ar AS name, count(*)::int AS views
             FROM analytics_events e LEFT JOIN categories c ON c.slug = e.category
            WHERE ${IN_RANGE('occurred_at')} AND kind = 'category_view' GROUP BY 1, 2 ORDER BY views DESC LIMIT 10`,
          lp,
        ),
        ctx.db.query(
          `SELECT query, count(*)::int AS times, count(DISTINCT visitor_id)::int AS visitors
             FROM analytics_events WHERE ${IN_RANGE('occurred_at')} AND kind = 'search'
            GROUP BY 1 ORDER BY times DESC LIMIT 15`,
          lp,
        ),
        ctx.db.query(
          `SELECT e.banner_id, b.title_ar AS title, b.image_url,
                  count(*) FILTER (WHERE kind = 'banner_view')::int AS views,
                  count(*) FILTER (WHERE kind = 'banner_click')::int AS clicks
             FROM analytics_events e JOIN banners b ON b.id = e.banner_id
            WHERE ${IN_RANGE('occurred_at')} AND kind IN ('banner_view', 'banner_click')
            GROUP BY 1, 2, 3 ORDER BY clicks DESC, views DESC`,
          lp,
        ),
        ctx.db.query(
          `SELECT screen, count(*)::int AS views FROM analytics_events
            WHERE ${IN_RANGE('occurred_at')} AND kind = 'page_view' AND screen IS NOT NULL
            GROUP BY 1 ORDER BY views DESC LIMIT 12`,
          lp,
        ),
        ctx.db.query(
          `SELECT source, count(DISTINCT session_id)::int AS visits FROM analytics_events
            WHERE ${IN_RANGE('occurred_at')} AND kind = 'page_view' AND source IS NOT NULL
            GROUP BY 1 ORDER BY visits DESC LIMIT 10`,
          lp,
        ),
        ctx.db.query(
          `SELECT platform, count(DISTINCT visitor_id)::int AS visitors FROM analytics_events
            WHERE ${IN_RANGE('occurred_at')} GROUP BY 1`,
          lp,
        ),
      ])
    : [empty, empty, empty, empty, empty, empty, empty, empty, empty, empty];

  const t = {
    visitors: sum(daily, 'visitors'),
    newVisitors: sum(daily, 'newVisitors'),
    sessions: sum(daily, 'sessions'),
    pageViews: sum(daily, 'pageViews'),
    webVisitors: sum(daily, 'webVisitors'),
    appVisitors: sum(daily, 'appVisitors'),
    signedInVisitors: sum(daily, 'signedInVisitors'),
    productViewers: sum(daily, 'productViewers'),
    productViews: sum(daily, 'productViews'),
    storeViews: sum(daily, 'storeViews'),
    bannerViews: sum(daily, 'bannerViews'),
    bannerClicks: sum(daily, 'bannerClicks'),
    cartAdders: sum(daily, 'cartAdders'),
    addToCart: sum(daily, 'addToCart'),
    checkoutStarters: sum(daily, 'checkoutStarters'),
    orders: sum(daily, 'orders'),
  };
  const steps = [
    { key: 'visited', count: t.visitors },
    { key: 'viewedProduct', count: t.productViewers },
    { key: 'addedToCart', count: t.cartAdders },
    { key: 'startedCheckout', count: t.checkoutStarters },
    { key: 'ordered', count: t.orders },
  ];

  return {
    range,
    /** Lists (top products, banners…) cover only the raw events still kept (last N days). */
    retentionDays: retention,
    listsFrom: listsCovered ? listFrom : null,
    summary: {
      ...t,
      returningVisitors: Math.max(0, t.visitors - t.newVisitors),
      /** Distinct devices over the whole period (null when it starts before the raw events kept). */
      uniqueVisitors: (unique.rows[0]?.n as number | null | undefined) ?? null,
      pagesPerSession: t.sessions ? Math.round((t.pageViews / t.sessions) * 10) / 10 : null,
      conversionRate: share(t.orders, t.visitors),
      bannerCtr: pct(t.bannerClicks, t.bannerViews),
      peakHour: hourly[peak]! > 0 ? peak : null,
    },
    funnel: steps.map((s, i) => ({ ...s, ofVisitors: share(s.count, t.visitors), ofPrevious: i ? share(s.count, steps[i - 1]!.count) : null })),
    daily: daily.map(({ hourly: h, ...r }) => ({ ...r, peakHour: Math.max(...h) > 0 ? h.indexOf(Math.max(...h)) : null })),
    hourly,
    topProducts: products.rows.map((r) => ({
      id: r.product_id,
      name: r.name_ar,
      storeName: r.store_name,
      imageUrl: mediaVariant((r.image_url as string | null) ?? null, 320),
      views: r.views,
      viewers: r.viewers,
      addToCart: r.adds,
      sold: r.sold,
      addRate: pct(r.adds as number, r.viewers as number),
    })),
    topStores: stores.rows.map((r) => ({
      id: r.store_id,
      name: r.name_ar,
      visitors: r.visitors,
      storeViews: r.store_views,
      productViews: r.product_views,
      addToCart: r.adds,
    })),
    topLooks: looks.rows.map((r) => ({ id: r.look_id, title: r.title, views: r.views, visitors: r.visitors })),
    topCategories: categories.rows.map((r) => ({ slug: r.slug, name: r.name ?? r.slug, views: r.views })),
    topSearches: searches.rows.map((r) => ({ query: r.query, times: r.times, visitors: r.visitors })),
    banners: banners.rows.map((r) => ({
      id: r.banner_id,
      title: r.title,
      imageUrl: mediaVariant((r.image_url as string | null) ?? null, 320),
      views: r.views,
      clicks: r.clicks,
      ctr: pct(r.clicks as number, r.views as number),
    })),
    screens: screens.rows.map((r) => ({ screen: r.screen, views: r.views })),
    sources: sources.rows.map((r) => ({ source: r.source, visits: r.visits })),
    platforms: PLATFORMS.map((p) => ({
      platform: p,
      visitors: (platforms.rows.find((r) => r.platform === p)?.visitors as number | undefined) ?? 0,
    })),
  };
}

/**
 * One store's numbers («أرقام متجري»): the store's own team with `analytics.store` (their store only),
 * or Stylo staff with `analytics.view` for any store (`storeId` required).
 */
export async function getStoreVisitorReport(ctx: Ctx, staff: StaffContext, q: ReportQuery) {
  let storeId: string;
  if (staff.storeId) {
    if (!staff.permissions.has('analytics.store')) throw forbidden();
    storeId = staff.storeId;
  } else {
    if (!staff.permissions.has('analytics.view')) throw forbidden();
    if (!q.storeId) throw badRequest('store_required', 'اختر المتجر');
    storeId = q.storeId;
  }
  const range = resolveRange(q, ctx.now);
  const rawStart = rawFrom(ctx.now, ctx.config.analytics.retentionDays);
  const store = await ctx.db.query(`SELECT id, name_ar FROM stores WHERE id = $1`, [storeId]);
  if (!store.rows[0]) throw badRequest('store_not_found', 'المتجر غير موجود');

  const stored = await ctx.db.query(
    `SELECT day::text, visitors, store_views, product_views, add_to_cart FROM analytics_store_daily
      WHERE store_id = $1 AND day BETWEEN $2 AND $3`,
    [storeId, range.from, range.to],
  );
  const storedDays = new Map<string, StoreDayRow>(
    stored.rows.map((r) => [
      r.day,
      { day: r.day, visitors: r.visitors, storeViews: r.store_views, productViews: r.product_views, addToCart: r.add_to_cart },
    ]),
  );
  const storedAll = new Set(
    (await ctx.db.query(`SELECT day::text FROM analytics_daily WHERE day BETWEEN $1 AND $2`, [range.from, range.to])).rows.map(
      (r) => r.day as string,
    ),
  );
  const liveFrom = range.from > rawStart ? range.from : rawStart;
  const live = new Map(
    (liveFrom <= range.to ? await computeStoreDays(ctx.db, liveFrom, range.to, storeId) : []).map((r) => [r.day, r]),
  );
  const daily = eachDay(range.from, range.to).map((day) => {
    // A summed day is the reference (a store with no visits that day simply has no row).
    const s = storedDays.get(day) ?? (storedAll.has(day) ? undefined : live.get(day));
    return { day, visitors: s?.visitors ?? 0, storeViews: s?.storeViews ?? 0, productViews: s?.productViews ?? 0, addToCart: s?.addToCart ?? 0 };
  });
  const totals = daily.reduce(
    (a, r) => ({
      visitors: a.visitors + r.visitors,
      storeViews: a.storeViews + r.storeViews,
      productViews: a.productViews + r.productViews,
      addToCart: a.addToCart + r.addToCart,
    }),
    { visitors: 0, storeViews: 0, productViews: 0, addToCart: 0 },
  );
  const listFrom = range.from > rawStart ? range.from : rawStart;
  const products =
    listFrom <= range.to
      ? await ctx.db.query(
          `WITH v AS (
             SELECT product_id, count(*) FILTER (WHERE kind = 'product_view')::int AS views,
                    count(DISTINCT visitor_id) FILTER (WHERE kind = 'product_view')::int AS viewers,
                    count(*) FILTER (WHERE kind = 'add_to_cart')::int AS adds
               FROM analytics_events
              WHERE ${IN_RANGE('occurred_at')} AND store_id = $3 AND product_id IS NOT NULL
              GROUP BY 1 ORDER BY views DESC, adds DESC LIMIT 15)
           SELECT v.*, p.name_ar,
                  (SELECT pi.url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.sort_order LIMIT 1) AS image_url,
                  (SELECT COALESCE(SUM(oi.quantity), 0)::int FROM order_items oi JOIN orders o ON o.id = oi.order_id
                    WHERE oi.product_id = v.product_id AND o.status <> 'cancelled' AND ${IN_RANGE('o.placed_at')}) AS sold
             FROM v JOIN products p ON p.id = v.product_id
            ORDER BY v.views DESC, v.adds DESC`,
          [listFrom, range.to, storeId],
        )
      : { rows: [] as Record<string, unknown>[] };
  return {
    range,
    store: { id: store.rows[0].id as string, name: store.rows[0].name_ar as string },
    retentionDays: ctx.config.analytics.retentionDays,
    listsFrom: listFrom <= range.to ? listFrom : null,
    summary: { ...totals, addRate: pct(totals.addToCart, totals.productViews) },
    daily,
    topProducts: products.rows.map((r) => ({
      id: r.product_id,
      name: r.name_ar,
      imageUrl: mediaVariant((r.image_url as string | null) ?? null, 320),
      views: r.views,
      viewers: r.viewers,
      addToCart: r.adds,
      sold: r.sold,
    })),
  };
}
