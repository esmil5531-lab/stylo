import type { MessagingConfig } from '../config.js';
import type { Queryable } from '../db.js';
import { AppError } from './errors.js';

/**
 * Outgoing messages to customers, staff and drivers.
 *
 * Main channel: **WhatsApp Business Cloud API** (Meta Graph API). Business-initiated messages must
 * use pre-approved templates, so we use two:
 *  - WHATSAPP_OTP_TEMPLATE   — an *Authentication* template: body {{1}} = code, plus the
 *                              "copy code" URL button that Meta requires for this category.
 *  - WHATSAPP_ORDER_TEMPLATE — a *Utility* template: {{1}} name, {{2}} order number, {{3}} status, {{4}} store.
 *
 * Providers:
 *  - console  : development. Nothing leaves the server; the OTP is echoed on screen (devCode).
 *  - whatsapp : POST https://graph.facebook.com/{version}/{phoneNumberId}/messages (Bearer WHATSAPP_TOKEN).
 *  - sms_http : Resala when SMS_HTTP_URL ends with `/pins` (https://dev.resala.ly/api/v1/pins):
 *               POST ?service_name=STYLO&len=6 with { phone: "2189…" } — Resala makes the 6-digit
 *               code, sends it and returns it (`pin`); we keep only its hash, as for our own codes.
 *               Never `test` (sandbox). Any other URL: POSTs { to, text } — **sign-in codes only** (owner decision Dec 2026,
 *               to keep the SMS bill low): order status updates are not sent by SMS; the customer
 *               follows the order on its page («متابعة الطلب») and through app push.
 *
 * Every send is written to `message_log` (never the code itself).
 */

export type Channel = 'whatsapp' | 'sms' | 'console';

export interface OrderStatusMessage {
  customerName: string;
  orderNumber: number;
  statusAr: string;
  storeName: string;
}

export interface Messenger {
  readonly channel: Channel;
  /**
   * Throws AppError(503) when the provider refuses: the customer must know the code did not go out.
   * A provider that makes up its own code (Resala `/pins`) returns the code it sent; the caller then
   * stores that one instead of `code`.
   */
  sendOtp(to: string, code: string): Promise<string | void>;
  /** Never throws: order notifications must not break the order flow. */
  sendOrderStatus(to: string, msg: OrderStatusMessage, orderId?: string): Promise<void>;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** E.164 without the plus, as WhatsApp expects: +218912345678 → 218912345678. */
export function waRecipient(phone: string): string {
  return phone.replace(/^\+/, '');
}

export function buildWhatsAppOtpPayload(cfg: { otpTemplate: string; templateLang: string }, to: string, code: string) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: waRecipient(to),
    type: 'template',
    template: {
      name: cfg.otpTemplate,
      language: { code: cfg.templateLang },
      components: [
        { type: 'body', parameters: [{ type: 'text', text: code }] },
        // Authentication templates carry a "copy code" button whose parameter is the code.
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
      ],
    },
  };
}

export function buildWhatsAppOrderPayload(
  cfg: { orderTemplate: string; templateLang: string },
  to: string,
  msg: OrderStatusMessage,
) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: waRecipient(to),
    type: 'template',
    template: {
      name: cfg.orderTemplate,
      language: { code: cfg.templateLang },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: msg.customerName },
            { type: 'text', text: `#${msg.orderNumber}` },
            { type: 'text', text: msg.statusAr },
            { type: 'text', text: msg.storeName },
          ],
        },
      ],
    },
  };
}

export function orderStatusText(msg: OrderStatusMessage): string {
  return `ستايلو: مرحباً ${msg.customerName}، طلبك ⁦#${msg.orderNumber}⁩ من «${msg.storeName}» أصبح «${msg.statusAr}».`;
}

interface ResalaPin {
  id?: string | number;
  pin?: string | number;
}

/** SMS_HTTP_URL pointing at Resala's code endpoint (…/api/v1/pins). */
export function isResalaPins(url: string): boolean {
  try {
    return new URL(url).pathname.replace(/\/+$/, '').endsWith('/pins');
  } catch {
    return false;
  }
}

/**
 * The Resala request URL: service_name=STYLO (the name in the message), len=6 (our sign-in screen).
 * `test` (sandbox: no SMS) is always removed, even if someone left it in SMS_HTTP_URL.
 */
export function resalaPinsUrl(base: string): string {
  const u = new URL(base);
  u.searchParams.delete('test');
  u.searchParams.set('service_name', 'STYLO');
  u.searchParams.set('len', '6');
  return u.toString();
}

interface Deps {
  db?: Queryable;
  log: (msg: string) => void;
  fetch?: FetchLike;
}

export function createMessenger(cfg: MessagingConfig, deps: Deps): Messenger {
  const doFetch: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));

  async function record(row: {
    channel: Channel;
    purpose: 'otp' | 'order_status';
    to: string;
    template?: string | null;
    orderId?: string;
    ok: boolean;
    providerId?: string | null;
    error?: string | null;
  }) {
    if (!deps.db) return;
    try {
      await deps.db.query(
        `INSERT INTO message_log (channel, purpose, to_phone, template, order_id, status, provider_id, error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          row.channel,
          row.purpose,
          row.to,
          row.template ?? null,
          row.orderId ?? null,
          row.ok ? 'sent' : 'failed',
          row.providerId ?? null,
          row.error?.slice(0, 500) ?? null,
        ],
      );
    } catch (err) {
      deps.log(`[messaging] could not write message_log: ${(err as Error).message}`);
    }
  }

  async function post(url: string, token: string | undefined, body: unknown) {
    const r = await postJson(url, token, body);
    if (!r.ok) return r;
    let providerId: string | null = null;
    try {
      providerId = (JSON.parse(r.text) as { messages?: { id?: string }[] }).messages?.[0]?.id ?? null;
    } catch {
      /* not JSON (SMS adapters) */
    }
    return { ok: true as const, providerId };
  }

  async function postJson(url: string, token: string | undefined, body: unknown) {
    try {
      const res = await doFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      const text = await res.text().catch(() => '');
      if (!res.ok) return { ok: false as const, error: `HTTP ${res.status} ${text.slice(0, 300)}` };
      return { ok: true as const, text };
    } catch (err) {
      return { ok: false as const, error: (err as Error).message };
    }
  }

  if (cfg.provider === 'whatsapp' && cfg.whatsapp) {
    const wa = cfg.whatsapp;
    const url = `${wa.apiBase}/${wa.apiVersion}/${wa.phoneNumberId}/messages`;
    return {
      channel: 'whatsapp',
      async sendOtp(to, code) {
        const r = await post(url, wa.token, buildWhatsAppOtpPayload(wa, to, code));
        await record({ channel: 'whatsapp', purpose: 'otp', to, template: wa.otpTemplate, ...r });
        if (!r.ok) {
          deps.log(`[whatsapp] OTP to ${to} failed: ${r.error}`);
          throw new AppError(503, 'message_failed', 'تعذّر إرسال الرمز عبر واتساب، حاول بعد قليل');
        }
      },
      async sendOrderStatus(to, msg, orderId) {
        const r = await post(url, wa.token, buildWhatsAppOrderPayload(wa, to, msg));
        await record({ channel: 'whatsapp', purpose: 'order_status', to, template: wa.orderTemplate, orderId, ...r });
        if (!r.ok) deps.log(`[whatsapp] order update to ${to} failed: ${r.error}`);
      },
    };
  }

  if (cfg.provider === 'sms_http' && cfg.smsHttp && isResalaPins(cfg.smsHttp.url)) {
    const sms = cfg.smsHttp;
    const url = resalaPinsUrl(sms.url);
    return {
      channel: 'sms',
      async sendOtp(to) {
        const r = await postJson(url, sms.token, { phone: waRecipient(to) });
        let pin: string | undefined;
        let providerId: string | null = null;
        let error: string | null = r.ok ? null : r.error;
        if (r.ok) {
          try {
            const j = JSON.parse(r.text) as ResalaPin & { data?: ResalaPin };
            const p = j.pin ?? j.data?.pin;
            pin = p == null ? undefined : String(p);
            const id = j.id ?? j.data?.id;
            providerId = id == null ? null : String(id);
          } catch {
            /* handled below */
          }
          // The sign-in screen takes 6 digits: anything else cannot be checked.
          if (!pin || !/^\d{6}$/.test(pin)) {
            pin = undefined;
            error = 'resala: no 6-digit pin in the answer';
          }
        }
        // Never the pin itself in the log.
        await record({ channel: 'sms', purpose: 'otp', to, template: 'resala_pins', ok: !!pin, providerId, error });
        if (!pin) {
          deps.log(`[sms] Resala code to ${to} failed: ${error}`);
          throw new AppError(503, 'message_failed', 'تعذّر إرسال الرسالة، حاول بعد قليل');
        }
        return pin;
      },
      // SMS carries sign-in codes only (owner decision Dec 2026): no order status messages, no cost.
      async sendOrderStatus() {},
    };
  }

  if (cfg.provider === 'sms_http' && cfg.smsHttp) {
    const sms = cfg.smsHttp;
    return {
      channel: 'sms',
      async sendOtp(to, code) {
        const r = await post(sms.url, sms.token, {
          to,
          text: `رمز الدخول إلى ستايلو: ${code}\nصالح لمدة 5 دقائق. لا تشاركه مع أحد.`,
        });
        await record({ channel: 'sms', purpose: 'otp', to, ...r });
        if (!r.ok) throw new AppError(503, 'message_failed', 'تعذّر إرسال الرسالة، حاول بعد قليل');
      },
      // SMS carries sign-in codes only (owner decision Dec 2026): no order status messages, no cost.
      async sendOrderStatus() {},
    };
  }

  return {
    channel: 'console',
    async sendOtp(to) {
      if (cfg.notConfigured) {
        // Production without WhatsApp/SMS yet: never pretend a code was sent.
        deps.log(`[messaging] OTP for ${to} refused: no messaging channel configured (MESSAGING_PROVIDER)`);
        await record({ channel: 'console', purpose: 'otp', to, ok: false, error: 'messaging_not_configured' });
        throw new AppError(503, 'messaging_not_configured', 'خدمة إرسال رمز الدخول غير مفعّلة بعد، حاول لاحقاً');
      }
      // The code itself is shown on screen in development (devCode); keep it out of the logs.
      deps.log(`[messaging:console] OTP for ${to} (shown on screen in development)`);
      await record({ channel: 'console', purpose: 'otp', to, ok: true });
    },
    async sendOrderStatus(to, msg, orderId) {
      deps.log(`[messaging:console] to=${to} ${orderStatusText(msg)}`);
      await record({ channel: 'console', purpose: 'order_status', to, orderId, ok: true });
    },
  };
}
