/**
 * Resala sign-in codes by SMS (owner decision Dec 2026): SMS_HTTP_URL = https://dev.resala.ly/api/v1/pins.
 * Resala makes up the 6-digit code, sends it with the service name STYLO and returns it; the server
 * keeps only its hash and checks the customer's input against it. Never the sandbox (`test`).
 */
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';
import { createMessenger, isResalaPins, resalaPinsUrl } from '../src/lib/messaging.js';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://stylo:stylo@localhost:5432/stylo_test';
const ROOT = fileURLToPath(new URL('../../database/', import.meta.url));
const RESALA = 'https://dev.resala.ly/api/v1/pins';

interface Sent {
  url: string;
  auth?: string;
  body: { phone: string };
}

function fakeResala(sent: Sent[], answer: () => Response) {
  return async (url: string, init: RequestInit) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    sent.push({ url, auth: headers.authorization, body: JSON.parse(String(init.body)) });
    return answer();
  };
}

const pinAnswer = (pin: string) =>
  new Response(JSON.stringify({ id: 'p_1', pin, content: `STYLO: ${pin}`, sender_name: 'STYLO' }), { status: 201 });

describe('Resala /pins messenger', () => {
  it('recognises the pins URL and never keeps the sandbox flag', () => {
    assert.equal(isResalaPins(RESALA), true);
    assert.equal(isResalaPins(`${RESALA}/`), true);
    assert.equal(isResalaPins('https://sms.example/send'), false);
    const u = new URL(resalaPinsUrl(`${RESALA}?test=true`));
    assert.equal(u.searchParams.get('test'), null);
    assert.equal(u.searchParams.get('service_name'), 'STYLO');
    assert.equal(u.searchParams.get('len'), '6');
  });

  it('posts the phone in international form and returns Resala\'s pin', async () => {
    const sent: Sent[] = [];
    const m = createMessenger(
      { provider: 'sms_http', smsHttp: { url: RESALA, token: 'k' }, notifyOrderStatus: true },
      { log: () => {}, fetch: fakeResala(sent, () => pinAnswer('384219')) },
    );
    assert.equal(m.channel, 'sms');
    assert.equal(await m.sendOtp('+218913699762', '000000'), '384219');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.body.phone, '218913699762');
    assert.equal(sent[0]!.auth, 'Bearer k');
    assert.match(sent[0]!.url, /service_name=STYLO/);
    assert.doesNotMatch(sent[0]!.url, /test=/);
    // No order status SMS.
    await m.sendOrderStatus('+218913699762', { customerName: 'س', orderNumber: 1, statusAr: 'مؤكد', storeName: 'x' });
    assert.equal(sent.length, 1);
  });

  it('a pin nested under data is read too; a refusal or a missing pin is 503 message_failed', async () => {
    const nested = createMessenger(
      { provider: 'sms_http', smsHttp: { url: RESALA, token: 'k' }, notifyOrderStatus: true },
      { log: () => {}, fetch: async () => new Response(JSON.stringify({ data: { id: 7, pin: 551200 } }), { status: 201 }) },
    );
    assert.equal(await nested.sendOtp('+218913699762', '000000'), '551200');

    for (const answer of [
      () => new Response('{"message":"insufficient balance"}', { status: 402 }),
      () => new Response('{"id":"x"}', { status: 201 }),
      () => new Response('{"pin":"12ab"}', { status: 201 }),
    ]) {
      const m = createMessenger(
        { provider: 'sms_http', smsHttp: { url: RESALA, token: 'k' }, notifyOrderStatus: true },
        { log: () => {}, fetch: async () => answer() },
      );
      await assert.rejects(m.sendOtp('+218913699762', '000000'), (e: { code?: string }) => e.code === 'message_failed');
    }
  });
});

describe('sign-in with a Resala code', () => {
  let pool: Pool;
  let app: FastifyInstance;
  const sent: Sent[] = [];
  let nextPin = '384219';

  before(async () => {
    pool = createPool(TEST_DB);
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    const files = (await readdir(`${ROOT}migrations`)).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) await pool.query(await readFile(`${ROOT}migrations/${f}`, 'utf8'));
    await pool.query(await readFile(`${ROOT}seeds/dev_seed.sql`, 'utf8'));
    // The dev seed wipes users; re-apply the owner's general manager (as seed.ts does).
    const gm = files.find((f) => f.startsWith('0018_'))!;
    await pool.query(await readFile(`${ROOT}migrations/${gm}`, 'utf8'));
    app = await buildApp({
      pool,
      config: loadConfig({
        NODE_ENV: 'test',
        DATABASE_URL: TEST_DB,
        MESSAGING_PROVIDER: 'sms_http',
        SMS_HTTP_URL: RESALA,
        SMS_HTTP_TOKEN: 'k',
      }),
      fetch: fakeResala(sent, () => pinAnswer(nextPin)),
      logger: false,
    });
  });

  after(async () => {
    await app?.close();
    await pool?.end();
  });

  it('the general manager signs in to the back office with the code Resala sent', async () => {
    const req = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: '0913699762' } });
    assert.equal(req.statusCode, 200, req.body);
    assert.equal(req.json().channel, 'sms');
    assert.equal(sent.at(-1)!.body.phone, '218913699762');

    // A code other than Resala's is refused.
    const wrong = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: { phone: '0913699762', code: '000000', app: 'admin' },
    });
    assert.equal(wrong.statusCode, 400, wrong.body);

    const ok = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: { phone: '0913699762', code: nextPin, app: 'admin' },
    });
    assert.equal(ok.statusCode, 200, ok.body);
    const me = await app.inject({
      method: 'GET',
      url: '/v1/admin/me',
      headers: { authorization: `Bearer ${ok.json().token}` },
    });
    assert.equal(me.json().role.key, 'super_admin');

    // The pin is never written to the message log.
    const log = await pool.query(`SELECT * FROM message_log WHERE purpose = 'otp'`);
    assert.equal(log.rows.length, 1);
    assert.ok(!JSON.stringify(log.rows).includes(nextPin));
    assert.equal(log.rows[0].status, 'sent');
  });
});
