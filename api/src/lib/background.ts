/**
 * Work that runs after the response (WhatsApp order updates…). On a normal server the promise
 * simply runs on. On Vercel the function may be frozen once the response is sent, so the promise
 * is handed to the platform's `waitUntil` (the request context Vercel puts on globalThis — what
 * `@vercel/functions` reads), which keeps the function alive until it settles.
 */
type VercelContext = { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined };

export function inBackground(task: Promise<unknown>): void {
  const ctx = (globalThis as Record<symbol, VercelContext | undefined>)[Symbol.for('@vercel/request-context')];
  ctx?.get?.()?.waitUntil?.(task.catch(() => undefined));
}
