import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import type { DatabaseConfig } from './lib/database.js';
import type { PushConfig } from './lib/push.js';
import type { WebPushConfig } from './lib/web-push.js';
import { normalisePhone } from './lib/phone.js';
import type { SeoConfig } from './seo.js';

/** api/src/config.ts and api/dist/config.js are both two levels below the repo root. */
const REPO_DIR = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

const bool = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true' || v === '1'));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().default('postgresql://stylo:stylo@localhost:5432/stylo_dev'),
  /** disable | require | verify — see lib/database.ts (unset = automatic per host). */
  DATABASE_SSL: z.enum(['disable', 'require', 'verify']).optional(),
  /** CA certificate file for DATABASE_SSL=verify (e.g. Supabase's prod-ca-2021.crt). */
  DATABASE_CA_FILE: z.string().optional(),
  /** Connections per server process. Default 10; 3 on Vercel (many short-lived instances). */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).optional(),
  /** Set by Vercel on every deployment: the API runs as a serverless function (api/src/vercel.ts). */
  VERCEL: z.string().optional(),
  /** Vercel Cron sends «Authorization: Bearer <CRON_SECRET>» to /v1/internal/cron/*. Unset = those routes are 404. */
  CRON_SECRET: z.string().min(16).optional(),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.string().default('info'),
  /** TESTS ONLY: trust the `x-user-id` header (never in production). */
  AUTH_DEV_HEADER: bool,
  DEV_USER_ID: z.guid().optional(),
  /** Secret mixed into one-time-code hashes. Required in production. */
  OTP_PEPPER: z.string().min(16).optional(),
  /** Return the code in the API response (development only — there is no SMS here). */
  OTP_DEV_ECHO: bool,
  /**
   * App Store / Google Play review account (off when unset): this ONE customer number signs in
   * with this fixed 6-digit code, without a WhatsApp message. Set both only while a review is
   * pending, remove them afterwards. Never a staff, store or driver number (refused).
   */
  REVIEW_LOGIN_PHONE: z.string().optional(),
  REVIEW_LOGIN_CODE: z
    .string()
    .regex(/^\d{6}$/, 'REVIEW_LOGIN_CODE must be 6 digits')
    .refine((c) => !/^(\d)\1{5}$/.test(c) && c !== '123456' && c !== '654321', 'REVIEW_LOGIN_CODE is too easy to guess')
    .optional(),
  /**
   * How codes and order updates reach people:
   * 'whatsapp' (WhatsApp Business Cloud API — the main channel), 'sms_http' (optional fallback),
   * 'console' (development: nothing is sent, the code is shown on screen).
   */
  MESSAGING_PROVIDER: z.enum(['console', 'whatsapp', 'sms_http']).default('console'),
  WHATSAPP_TOKEN: z.string().min(20).optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d{5,30}$/).optional(),
  WHATSAPP_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v21.0'),
  WHATSAPP_API_BASE: z.string().url().default('https://graph.facebook.com'),
  WHATSAPP_OTP_TEMPLATE: z.string().default('stylo_login_code'),
  WHATSAPP_ORDER_TEMPLATE: z.string().default('stylo_order_status'),
  WHATSAPP_TEMPLATE_LANG: z.string().default('ar'),
  /** Send order status updates to customers (WhatsApp/SMS). */
  NOTIFY_ORDER_STATUS: bool,
  /** Push notifications through Expo (default on, off in tests). */
  PUSH_NOTIFICATIONS: bool,
  /** Back-office Web Push (new-order alerts with the page closed): `npx web-push generate-vapid-keys`. */
  VAPID_PUBLIC_KEY: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/, 'VAPID_PUBLIC_KEY: URL-safe base64 public key').optional(),
  VAPID_PRIVATE_KEY: z.string().regex(/^[A-Za-z0-9_-]{40,50}$/, 'VAPID_PRIVATE_KEY: URL-safe base64 private key').optional(),
  /** Contact for the push services: mailto:… or https://… (default: PUBLIC_SITE_URL). */
  VAPID_SUBJECT: z.string().regex(/^(mailto:|https:\/\/)/).optional(),
  /** Only when «enhanced push security» is on in the Expo account. Server-only secret. */
  EXPO_ACCESS_TOKEN: z.string().optional(),
  /** Error monitoring (Sentry). Unset or invalid = off; never stops the server (lib/sentry.ts). */
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  /** DSNs baked into the websites at build time: their ingest hosts are allowed in the CSP. */
  EXPO_PUBLIC_SENTRY_DSN: z.string().optional(),
  VITE_SENTRY_DSN: z.string().optional(),
  VERCEL_ENV: z.string().optional(),
  VERCEL_GIT_COMMIT_SHA: z.string().optional(),
  SMS_HTTP_URL: z.string().url().optional(),
  SMS_HTTP_TOKEN: z.string().optional(),
  /** Folder with the built customer site (served at /) — see `npm run build:sites` at the repo root. */
  CUSTOMER_WEB_DIR: z.string().optional(),
  /** Folder with the built back office (served at /admin). */
  ADMIN_WEB_DIR: z.string().optional(),
  /** Public address of the site, e.g. https://stylo.ly (canonical links, sitemap, previews). */
  PUBLIC_SITE_URL: z.string().url().optional(),
  /** Let Google index the customer site. Default: on in production only (never index staging). */
  SEO_INDEXING: bool,
  /** Content of the google-site-verification meta tag (Google Search Console → HTML tag). */
  /** Accepts the bare value, the whole <meta …> tag or the DNS form «google-site-verification=…»;
   *  anything else is ignored (never stops the site from starting). */
  GOOGLE_SITE_VERIFICATION: z.string().optional().transform(googleVerificationToken),
  /** Apple Developer Team ID: serves /.well-known/apple-app-site-association (links open the iOS app). */
  APPLE_TEAM_ID: z.string().regex(/^[A-Z0-9]{10}$/, 'APPLE_TEAM_ID is 10 capitals/digits').optional(),
  /** SHA-256 fingerprint(s) of the Android signing certificate (comma-separated): serves /.well-known/assetlinks.json. */
  ANDROID_CERT_SHA256: z
    .string()
    .regex(/^([0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){31})(\s*,\s*[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){31})*$/, 'ANDROID_CERT_SHA256 = AA:BB:… (32 bytes), comma-separated')
    .optional(),
  /** iOS bundle id / Android package of the app (app.json). */
  APP_ID: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/).optional(),
  /** Behind a reverse proxy (Caddy/Nginx): trust X-Forwarded-* for protocol and client IP. */
  TRUST_PROXY: bool,
  /** Extra origins allowed to call the API from a browser (comma-separated). Same-origin needs none. */
  CORS_ORIGINS: z.string().optional(),
  /** Where uploaded photos go: 'local' (UPLOADS_DIR, served at /uploads/) or 'supabase' (Storage). */
  MEDIA_STORAGE: z.enum(['local', 'supabase']).default('local'),
  UPLOADS_DIR: z.string().optional(),
  /** Max size of one uploaded photo in MB (before compression). */
  /** Max upload in MB. Default 10; 4 on Vercel (its request limit is 4.5 MB; the back office shrinks big photos first). */
  MEDIA_MAX_MB: z.coerce.number().positive().max(50).optional(),
  /** Code requests per IP per hour. Default 30 in production, 1000 in development (test runs). */
  OTP_MAX_PER_IP_HOUR: z.coerce.number().int().positive().optional(),
  /**
   * Sign-in messages (SMS / WhatsApp) per Libya calendar day, all numbers together — protects the
   * Resala balance. Default 150 in production, off elsewhere; 0 = no cap. Staff and drivers are exempt.
   */
  SMS_DAILY_MAX: z.coerce.number().int().min(0).max(100_000).optional(),
  /** New guest sessions per IP per hour. Default 60 in production, 1000 in development. */
  GUEST_MAX_PER_IP_HOUR: z.coerce.number().int().positive().optional(),
  /** A pending order older than this (minutes) is flagged in the back office (late, unconfirmed). */
  PENDING_ALERT_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(15),
  /** «رنّة الطلب الجديد» in the store panel: minutes a new order rings (1–5, never longer). */
  STORE_RING_MINUTES: z.coerce.number().int().min(1).max(5).default(5),
  /** Cancel pending orders the store has not confirmed after this many minutes. 0 = never (default). */
  PENDING_AUTO_CANCEL_MINUTES: z.coerce.number().int().min(0).max(7 * 24 * 60).default(0),
  /** «إدارة العمليات»: a confirmed order still without a driver after this many minutes is late. */
  SLA_ASSIGN_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(20),
  /** «إدارة العمليات»: a shipped order not delivered after this many minutes is late. */
  SLA_DELIVERY_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(90),
  /** A driver position older than this (minutes) shows as «موقع قديم» on the operations map. */
  DRIVER_LOCATION_STALE_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(15),
  /** Days after delivery during which staff may record a return (the returns policy says 3). */
  RETURN_WINDOW_DAYS: z.coerce.number().int().min(0).max(60).default(3),
  /** Failed deliveries (refused / no answer) from which the back office warns about a customer. */
  REFUSAL_WARN_AT: z.coerce.number().int().min(1).max(20).default(2),
  /** Days the WhatsApp/SMS send log is kept (daily clean-up). */
  MESSAGE_LOG_DAYS: z.coerce.number().int().min(7).max(3650).default(180),
  /** «الزوار والضغطات»: anonymous visit counting (default on, off in tests unless a test turns it on). */
  ANALYTICS: bool,
  /** Days the raw visit events are kept before only the daily summaries remain. */
  ANALYTICS_RETENTION_DAYS: z.coerce.number().int().min(7).max(400).default(90),
  /** Extra request limits (see LimitsConfig). Default: on, except in tests. */
  RATE_LIMITS: bool,
  /** Requests per IP address per minute on /v1 (carrier NAT: many customers share one IP). */
  API_MAX_PER_IP_MINUTE: z.coerce.number().int().positive().default(1200),
  SUPABASE_URL: z.string().url().optional(),
  /** Supabase "service_role" key — server only, never in the app or the admin site. */
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
  SUPABASE_STORAGE_BUCKET: z.string().regex(/^[a-z0-9-]{3,63}$/).default('media'),
  DEFAULT_CITY: z.string().default('طرابلس'),
  // Delivery rules (amounts in LYD dirhams: 1 د.ل = 1000)
  SAME_CITY_TRANSIT_HOURS: z.coerce.number().nonnegative().default(3),
  INTERCITY_TRANSIT_HOURS: z.coerce.number().nonnegative().default(24),
  /**
   * Start of shared-cart links. Default: <PUBLIC_SITE_URL>/shared-cart/ — an https link that opens
   * the website for anyone, or the app directly where it is installed (app/universal links).
   */
  SHARE_LINK_BASE: z.string().optional(),
});

export interface DeliveryConfig {
  sameCityTransitHours: number;
  intercityTransitHours: number;
  /** Couriers deliver between these local (Libya, UTC+2) hours. */
  windowStartHour: number;
  windowEndHour: number;
}

export interface AuthConfig {
  /** Tests only: `x-user-id` header (and devUserId fallback) identify the user. */
  devHeader: boolean;
  devUserId?: string;
  otpPepper: string;
  /** Include the code in the request-code response (no SMS in development). */
  otpDevEcho: boolean;
  /** Store review account (REVIEW_LOGIN_PHONE/CODE): fixed code, customer app only. Unset = off. */
  reviewLogin?: { phone: string; code: string };
  otpTtlSeconds: number;
  otpMaxAttempts: number;
  /** At most this many codes per phone per hour. */
  otpMaxPerHour: number;
  /** At most this many code requests per IP address per hour (carrier NAT: keep it generous). */
  otpMaxPerIpHour: number;
  /** Sign-in messages per Libya day for everyone (0 = no cap); staff and drivers are exempt. */
  smsDailyMax: number;
  otpResendSeconds: number;
  /** Customer/guest access token lifetime; the app renews it silently with the refresh token. */
  customerAccessHours: number;
  /** Refresh token lifetime, renewed on every use: the code is asked once per device. */
  customerRefreshDays: number;
  /** Back-office sessions: this long after their last use (30 days). */
  adminSessionHours: number;
  /** The general manager signs in with a one-time code at least this often (password or not). */
  generalManagerOtpDays: number;
  /** Wrong staff passwords in a row before the account is locked for a while. */
  passwordMaxAttempts: number;
  /** First lock length; it doubles with every further series of wrong passwords (max 24 h). */
  passwordLockMinutes: number;
  /** Guests (cart without an account) idle longer than this are deleted. */
  guestRetentionDays: number;
  /** Guest sessions created per IP address per hour. */
  guestMaxPerIpHour: number;
}

export interface MessagingConfig {
  provider: 'console' | 'whatsapp' | 'sms_http';
  /**
   * Production without a real channel yet (no WhatsApp/SMS configured): the server still starts,
   * but sign-in codes cannot be delivered, so code requests answer 503 `messaging_not_configured`.
   */
  notConfigured?: boolean;
  whatsapp?: {
    token: string;
    phoneNumberId: string;
    apiVersion: string;
    apiBase: string;
    otpTemplate: string;
    orderTemplate: string;
    templateLang: string;
  };
  smsHttp?: { url: string; token?: string };
  notifyOrderStatus: boolean;
}

export interface MediaConfig {
  driver: 'local' | 'supabase';
  /** Folder for 'local' (always set: tests use a temp folder). */
  localDir: string;
  maxBytes: number;
  supabase?: { url: string; serviceKey: string; bucket: string };
}

export interface SentryConfig {
  /** Server DSN; undefined = monitoring off. */
  dsn?: string;
  environment: string;
  release?: string;
  /** `https://<ingest host>` of every DSN the websites may send to (CSP connect-src). */
  browserOrigins: string[];
}

function sentryConfig(e: {
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  EXPO_PUBLIC_SENTRY_DSN?: string;
  VITE_SENTRY_DSN?: string;
  VERCEL_ENV?: string;
  VERCEL_GIT_COMMIT_SHA?: string;
  NODE_ENV: string;
}): SentryConfig {
  const dsn = parseSentryDsn(e.SENTRY_DSN);
  const origins = [e.SENTRY_DSN, e.EXPO_PUBLIC_SENTRY_DSN, e.VITE_SENTRY_DSN]
    .map(parseSentryDsn)
    .filter((d): d is string => Boolean(d))
    .map((d) => new URL(d).origin);
  return {
    dsn,
    environment: e.SENTRY_ENVIRONMENT?.trim() || e.VERCEL_ENV || e.NODE_ENV,
    release: e.VERCEL_GIT_COMMIT_SHA || undefined,
    browserOrigins: [...new Set(origins)],
  };
}

/** A Sentry DSN (`https://<key>@<host>/<project id>`), or undefined for anything else. */
export function parseSentryDsn(value: string | undefined): string | undefined {
  const v = value?.trim();
  if (!v || !/^https:\/\/[^@\s/]+@[^/\s@]+\/\d+$/.test(v)) return undefined;
  try {
    new URL(v);
    return v;
  } catch {
    return undefined;
  }
}

export interface Config {
  env: 'development' | 'test' | 'production';
  databaseUrl: string;
  database: DatabaseConfig;
  /** Running as a Vercel function: no timers, no local disk (jobs come from Vercel Cron). */
  serverless: boolean;
  /** Bearer secret of the /v1/internal/cron/* routes (Vercel Cron). */
  cronSecret?: string;
  port: number;
  host: string;
  logLevel: string;
  auth: AuthConfig;
  messaging: MessagingConfig;
  web: { customerDir?: string; adminDir?: string };
  media: MediaConfig;
  limits: LimitsConfig;
  orderAlerts: OrderAlertsConfig;
  maintenance: { messageLogDays: number };
  /** «الزوار والضغطات» (modules/analytics). */
  analytics: { enabled: boolean; retentionDays: number };
  returns: { windowDays: number; refusalWarnAt: number };
  seo: SeoConfig;
  push: PushConfig;
  webPush?: WebPushConfig;
  sentry: SentryConfig;
  /** App links: https links of the site open the installed app (see lib/app-links.ts). */
  appLinks: { appId: string; appleTeamId?: string; androidCertSha256: string[] };
  trustProxy: boolean;
  /** true = reflect any origin (development); otherwise the listed origins only. */
  corsOrigins: true | string[];
  defaultCity: string;
  currency: 'LYD';
  delivery: DeliveryConfig;
  shareLinkBase: string;
}

/**
 * In-memory request limits (one server process). The sign-in code limits live in AuthConfig and
 * are always on; these protect the rest: brute force, spam orders, upload floods, scraping.
 */
export interface LimitsConfig {
  enabled: boolean;
  apiPerIpMinute: number;
  /** Code checks per IP per hour (guessing codes across many numbers). */
  otpVerifyPerIpHour: number;
  refreshPerIpHour: number;
  checkoutPerUserHour: number;
  sharePerUserHour: number;
  reviewsPerUserHour: number;
  uploadsPerUserHour: number;
  /** «الصق رابط الموقع»: Google Maps links read per account per hour. */
  mapsLinksPerUserHour: number;
  /** Visit-event batches (POST /v1/events) per IP per minute. */
  eventsPerIpMinute: number;
}

/** «تنبيهات الطلبات»: when an unconfirmed order counts as late, and the optional auto-cancel. */
export interface OrderAlertsConfig {
  pendingAlertMinutes: number;
  /** «رنّة الطلب الجديد»: a store's new order rings in its panel for at most this many minutes (≤ 5). */
  ringMinutes: number;
  /** «إدارة العمليات» delays (minutes): no driver yet after confirmation / still on the road. */
  assignMinutes: number;
  deliveryMinutes: number;
  driverLocationStaleMinutes: number;
  /** 0 = off. Otherwise pending orders older than this are cancelled (restocked, customer told). */
  autoCancelPendingMinutes: number;
}

/**
 * Only the database settings, for scripts that just talk to PostgreSQL (migrate, bootstrap,
 * db:check, cleanup). They must not depend on the server's other settings: on a Vercel production
 * build `migrate` runs before WhatsApp, Storage keys… are complete, and a missing app secret must
 * not stop the schema from being updated.
 */
export function loadDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const e = EnvSchema.pick({
    DATABASE_URL: true,
    DATABASE_SSL: true,
    DATABASE_CA_FILE: true,
    DATABASE_POOL_MAX: true,
    VERCEL: true,
  }).parse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  return {
    url: e.DATABASE_URL,
    ssl: e.DATABASE_SSL,
    caFile: e.DATABASE_CA_FILE,
    poolMax: e.DATABASE_POOL_MAX ?? (e.VERCEL ? 3 : 10),
  };
}

function normaliseReviewPhone(raw: string): string {
  try {
    return normalisePhone(raw);
  } catch {
    throw new Error('REVIEW_LOGIN_PHONE must be a Libyan mobile number (e.g. 0912345678)');
  }
}

/** The token Google Search Console gives («HTML tag» method), from whatever was pasted. */
export function googleVerificationToken(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const v = raw.trim();
  const fromTag = /content\s*=\s*["']([^"']+)["']/i.exec(v)?.[1];
  const fromDns = /^google-site-verification\s*[=:]\s*(\S+)$/i.exec(v)?.[1];
  const token = (fromTag ?? fromDns ?? v).trim();
  return /^[A-Za-z0-9_-]{10,100}$/.test(token) ? token : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Empty values in .env (e.g. `WHATSAPP_TOKEN=`) mean "not set".
  const e = EnvSchema.parse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  // A Vercel production deployment is production even when NODE_ENV was not set there (owner's
  // Vercel project, Dec 2026: the sign-in code was echoed on stylo.ly because NODE_ENV was unset).
  const vercelProduction = e.NODE_ENV !== 'test' && e.VERCEL_ENV === 'production';
  const production = e.NODE_ENV === 'production' || vercelProduction;

  if (production) {
    // Fail fast instead of running an insecure production server. A Vercel production found only
    // through VERCEL_ENV keeps running without OTP_PEPPER (taking the site down would be worse):
    // its pepper is then derived from the secret database address, never the public default.
    if (!e.OTP_PEPPER && !vercelProduction) throw new Error('OTP_PEPPER is required in production');
    if (!e.PUBLIC_SITE_URL?.startsWith('https://')) {
      throw new Error('PUBLIC_SITE_URL must be the https:// address of the site in production');
    }
    // No real channel yet (WhatsApp not approved): start anyway — the site, the catalogue and the
    // back office's pages work — but sign-in codes are refused with a clear message (see
    // MessagingConfig.notConfigured), never shown or logged. Set MESSAGING_PROVIDER=whatsapp to fix.
  }
  if (e.VERCEL && e.NODE_ENV !== 'test' && e.MEDIA_STORAGE !== 'supabase') {
    // A serverless function has no lasting disk: photos must go to Supabase Storage.
    throw new Error('On Vercel set MEDIA_STORAGE=supabase (with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY)');
  }
  if (e.MESSAGING_PROVIDER === 'whatsapp' && (!e.WHATSAPP_TOKEN || !e.WHATSAPP_PHONE_NUMBER_ID)) {
    throw new Error('MESSAGING_PROVIDER=whatsapp needs WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID');
  }
  if (Boolean(e.VAPID_PUBLIC_KEY) !== Boolean(e.VAPID_PRIVATE_KEY)) {
    throw new Error('Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (back-office push), or neither');
  }
  if (Boolean(e.REVIEW_LOGIN_PHONE) !== Boolean(e.REVIEW_LOGIN_CODE)) {
    throw new Error('Set both REVIEW_LOGIN_PHONE and REVIEW_LOGIN_CODE (store review account), or neither');
  }
  if (e.MEDIA_STORAGE === 'supabase' && (!e.SUPABASE_URL || !e.SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error('MEDIA_STORAGE=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  }
  if (e.MESSAGING_PROVIDER === 'sms_http' && !e.SMS_HTTP_URL) {
    throw new Error('MESSAGING_PROVIDER=sms_http needs SMS_HTTP_URL');
  }

  return {
    env: production ? 'production' : e.NODE_ENV,
    databaseUrl: e.DATABASE_URL,
    database: loadDatabaseConfig(env),
    serverless: Boolean(e.VERCEL),
    cronSecret: e.CRON_SECRET,
    port: e.PORT,
    host: e.HOST,
    logLevel: e.LOG_LEVEL,
    auth: {
      devHeader: !production && (e.AUTH_DEV_HEADER ?? false),
      devUserId: production ? undefined : e.DEV_USER_ID,
      otpPepper:
        e.OTP_PEPPER ??
        (production
          ? createHash('sha256').update(`stylo-otp-pepper:${e.DATABASE_URL}`).digest('hex')
          : 'stylo-dev-pepper-not-for-production'),
      // Development only: the code is also shown on screen. Never in production, and never on any
      // Vercel deployment that sends real messages (a preview with SMS/WhatsApp configured).
      otpDevEcho:
        !production && !(e.VERCEL && e.MESSAGING_PROVIDER !== 'console') && (e.OTP_DEV_ECHO ?? true),
      reviewLogin:
        e.REVIEW_LOGIN_PHONE && e.REVIEW_LOGIN_CODE
          ? { phone: normaliseReviewPhone(e.REVIEW_LOGIN_PHONE), code: e.REVIEW_LOGIN_CODE }
          : undefined,
      otpTtlSeconds: 300,
      otpMaxAttempts: 5,
      otpMaxPerHour: 5,
      otpMaxPerIpHour: e.OTP_MAX_PER_IP_HOUR ?? (production ? 30 : 1000),
      smsDailyMax: e.SMS_DAILY_MAX ?? (production ? 150 : 0),
      otpResendSeconds: 30,
      customerAccessHours: 24,
      customerRefreshDays: 180,
      adminSessionHours: 720,
      generalManagerOtpDays: 30,
      passwordMaxAttempts: 5,
      passwordLockMinutes: 15,
      guestRetentionDays: 30,
      guestMaxPerIpHour: e.GUEST_MAX_PER_IP_HOUR ?? (production ? 60 : 1000),
    },
    messaging: {
      provider: e.MESSAGING_PROVIDER,
      notConfigured: production && e.MESSAGING_PROVIDER === 'console',
      whatsapp:
        e.WHATSAPP_TOKEN && e.WHATSAPP_PHONE_NUMBER_ID
          ? {
              token: e.WHATSAPP_TOKEN,
              phoneNumberId: e.WHATSAPP_PHONE_NUMBER_ID,
              apiVersion: e.WHATSAPP_API_VERSION,
              apiBase: e.WHATSAPP_API_BASE.replace(/\/$/, ''),
              otpTemplate: e.WHATSAPP_OTP_TEMPLATE,
              orderTemplate: e.WHATSAPP_ORDER_TEMPLATE,
              templateLang: e.WHATSAPP_TEMPLATE_LANG,
            }
          : undefined,
      smsHttp: e.SMS_HTTP_URL ? { url: e.SMS_HTTP_URL, token: e.SMS_HTTP_TOKEN } : undefined,
      notifyOrderStatus: e.NOTIFY_ORDER_STATUS ?? e.NODE_ENV !== 'test',
    },
    // Defaults (outside tests): the build folders in this repo, wherever the server is started from —
    // so an older api/.env without these lines still serves both sites after `npm run build`.
    web: {
      customerDir: e.CUSTOMER_WEB_DIR ?? (e.NODE_ENV === 'test' ? undefined : REPO_DIR('mobile/dist')),
      adminDir: e.ADMIN_WEB_DIR ?? (e.NODE_ENV === 'test' ? undefined : REPO_DIR('admin/dist')),
    },
    media: {
      driver: e.MEDIA_STORAGE,
      localDir: e.UPLOADS_DIR ?? REPO_DIR('uploads'),
      maxBytes: Math.round((e.MEDIA_MAX_MB ?? (e.VERCEL ? 4 : 10)) * 1_048_576),
      supabase:
        e.SUPABASE_URL && e.SUPABASE_SERVICE_ROLE_KEY
          ? { url: e.SUPABASE_URL.replace(/\/$/, ''), serviceKey: e.SUPABASE_SERVICE_ROLE_KEY, bucket: e.SUPABASE_STORAGE_BUCKET }
          : undefined,
    },
    maintenance: { messageLogDays: e.MESSAGE_LOG_DAYS },
    analytics: { enabled: e.ANALYTICS ?? e.NODE_ENV !== 'test', retentionDays: e.ANALYTICS_RETENTION_DAYS },
    returns: { windowDays: e.RETURN_WINDOW_DAYS, refusalWarnAt: e.REFUSAL_WARN_AT },
    orderAlerts: {
      pendingAlertMinutes: e.PENDING_ALERT_MINUTES,
      ringMinutes: e.STORE_RING_MINUTES,
      assignMinutes: e.SLA_ASSIGN_MINUTES,
      deliveryMinutes: e.SLA_DELIVERY_MINUTES,
      driverLocationStaleMinutes: e.DRIVER_LOCATION_STALE_MINUTES,
      autoCancelPendingMinutes: e.PENDING_AUTO_CANCEL_MINUTES,
    },
    limits: {
      enabled: e.RATE_LIMITS ?? e.NODE_ENV !== 'test',
      apiPerIpMinute: e.API_MAX_PER_IP_MINUTE,
      otpVerifyPerIpHour: 60,
      refreshPerIpHour: 600,
      checkoutPerUserHour: 20,
      sharePerUserHour: 30,
      reviewsPerUserHour: 30,
      uploadsPerUserHour: 300,
      mapsLinksPerUserHour: 60,
      eventsPerIpMinute: 300,
    },
    seo: {
      siteUrl: e.PUBLIC_SITE_URL?.replace(/\/$/, ''),
      indexing: e.SEO_INDEXING ?? production,
      googleSiteVerification: e.GOOGLE_SITE_VERIFICATION,
    },
    push: {
      enabled: e.PUSH_NOTIFICATIONS ?? e.NODE_ENV !== 'test',
      url: 'https://exp.host/--/api/v2/push/send',
      accessToken: e.EXPO_ACCESS_TOKEN,
    },
    webPush:
      e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY
        ? {
            publicKey: e.VAPID_PUBLIC_KEY,
            privateKey: e.VAPID_PRIVATE_KEY,
            subject: e.VAPID_SUBJECT ?? e.PUBLIC_SITE_URL?.replace(/\/$/, '') ?? 'https://stylo.ly',
          }
        : undefined,
    sentry: sentryConfig(e),
    appLinks: {
      appId: e.APP_ID ?? 'com.stylo.app',
      appleTeamId: e.APPLE_TEAM_ID,
      androidCertSha256: (e.ANDROID_CERT_SHA256 ?? '').split(',').map((f) => f.trim().toUpperCase()).filter(Boolean),
    },
    trustProxy: e.TRUST_PROXY ?? production,
    corsOrigins: e.CORS_ORIGINS
      ? e.CORS_ORIGINS.split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean)
      : production
        ? []
        : true,
    defaultCity: e.DEFAULT_CITY,
    currency: 'LYD',
    delivery: {
      sameCityTransitHours: e.SAME_CITY_TRANSIT_HOURS,
      intercityTransitHours: e.INTERCITY_TRANSIT_HOURS,
      windowStartHour: 10,
      windowEndHour: 22,
    },
    shareLinkBase:
      e.SHARE_LINK_BASE ?? (e.PUBLIC_SITE_URL ? `${e.PUBLIC_SITE_URL.replace(/\/$/, '')}/shared-cart/` : '/shared-cart/'),
  };
}
