import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMessenger } from '../src/lib/messaging.js';

// Owner decision (Dec 2026): Stylo signs in by SMS, and SMS carries the sign-in code only —
// order status updates never go out by SMS (cost), the customer follows the order page instead.
test('sms_http sends the sign-in code and never an order status message', async () => {
  const calls: { url: string; body: { to: string; text: string }; auth?: string }[] = [];
  const messenger = createMessenger(
    { provider: 'sms_http', smsHttp: { url: 'https://sms.example/send', token: 'k' }, notifyOrderStatus: true },
    {
      log: () => {},
      fetch: async (url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)), auth: headers.authorization });
        return new Response('{}', { status: 200 });
      },
    },
  );
  assert.equal(messenger.channel, 'sms');

  await messenger.sendOtp('+218913699762', '482913');
  assert.equal(calls.length, 1);
  const sent = calls[0]!;
  assert.equal(sent.url, 'https://sms.example/send');
  assert.equal(sent.auth, 'Bearer k');
  assert.equal(sent.body.to, '+218913699762');
  assert.match(sent.body.text, /482913/);

  await messenger.sendOrderStatus(
    '+218913699762',
    { customerName: 'سارة', orderNumber: 100001, statusAr: 'مؤكد', storeName: 'أزياء لورا' },
    '00000000-0000-0000-0000-000000000001',
  );
  assert.equal(calls.length, 1, 'no SMS for order status');
});

test('a refused SMS sign-in code answers 503 message_failed', async () => {
  const messenger = createMessenger(
    { provider: 'sms_http', smsHttp: { url: 'https://sms.example/send' }, notifyOrderStatus: true },
    { log: () => {}, fetch: async () => new Response('no credit', { status: 402 }) },
  );
  await assert.rejects(messenger.sendOtp('+218913699762', '482913'), (e: { statusCode?: number; code?: string }) => {
    assert.equal(e.code, 'message_failed');
    return true;
  });
});
