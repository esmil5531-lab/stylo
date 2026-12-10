/**
 * Error monitoring (Sentry) is optional: with SENTRY_DSN empty or invalid nothing changes and the
 * server still starts in production; with a DSN, the websites' CSP lets the browser reach the
 * ingest host, and events never carry personal data.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ErrorEvent } from '@sentry/node';

import { loadConfig, parseSentryDsn } from '../src/config.js';
import { contentSecurityPolicy, securityHeaders } from '../src/lib/security-headers.js';
import { initSentry, reportError, scrubEvent, sentryActive } from '../src/lib/sentry.js';

const PROD = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://stylo:stylo@localhost:5432/stylo_test',
  OTP_PEPPER: 'p'.repeat(40),
  PUBLIC_SITE_URL: 'https://stylo.example',
};
const DSN = 'https://abc123def@o4501.ingest.us.sentry.io/4507';

describe('Sentry (error monitoring)', () => {
  it('is off without a DSN, and an empty or invalid one never stops production', () => {
    for (const value of [undefined, '', '   ', 'not-a-dsn', 'http://k@host/1', 'https://host/1']) {
      const config = loadConfig({ ...PROD, ...(value === undefined ? {} : { SENTRY_DSN: value }) });
      assert.equal(config.sentry.dsn, undefined, String(value));
      assert.deepEqual(config.sentry.browserOrigins, []);
    }
    assert.equal(initSentry(loadConfig(PROD).sentry), false);
    assert.equal(sentryActive(), false);
    // Reporting while off is a harmless no-op.
    assert.doesNotThrow(() => reportError(new Error('x'), { route: '/v1/x' }));
  });

  it('reads a DSN, the environment and the release', () => {
    assert.equal(parseSentryDsn(` ${DSN} `), DSN);
    const config = loadConfig({ ...PROD, SENTRY_DSN: DSN, VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_SHA: 'abc' });
    assert.equal(config.sentry.dsn, DSN);
    assert.equal(config.sentry.environment, 'preview');
    assert.equal(config.sentry.release, 'abc');
    assert.equal(loadConfig({ ...PROD, SENTRY_DSN: DSN, SENTRY_ENVIRONMENT: 'staging' }).sentry.environment, 'staging');
  });

  it('allows the ingest hosts of the API and website DSNs in the CSP, nothing else', () => {
    const config = loadConfig({
      ...PROD,
      SENTRY_DSN: DSN,
      EXPO_PUBLIC_SENTRY_DSN: 'https://k2@o9.ingest.de.sentry.io/12',
      VITE_SENTRY_DSN: DSN,
    });
    assert.deepEqual(config.sentry.browserOrigins, ['https://o4501.ingest.us.sentry.io', 'https://o9.ingest.de.sentry.io']);
    const csp = contentSecurityPolicy('<html></html>', { production: true, connectOrigins: config.sentry.browserOrigins });
    assert.match(csp, /connect-src 'self' https:\/\/o4501\.ingest\.us\.sentry\.io https:\/\/o9\.ingest\.de\.sentry\.io;/);
    assert.match(contentSecurityPolicy('', { production: true }), /connect-src 'self';/);
    // JSON answers keep their strict policy.
    const json = securityHeaders('/v1/home', 'application/json', '{}', { production: true, connectOrigins: config.sentry.browserOrigins });
    assert.equal(json['content-security-policy'], "default-src 'none'; frame-ancestors 'none'");
  });

  it('strips personal data from events', () => {
    const event = scrubEvent({
      type: undefined,
      user: { id: 'u1', ip_address: '1.2.3.4' },
      request: {
        url: 'https://stylo.example/v1/orders?phone=0912345678',
        headers: { authorization: 'Bearer secret' },
        cookies: { a: 'b' },
        data: { phone: '0912345678' },
        query_string: 'phone=0912345678',
      },
    } as ErrorEvent);
    assert.equal(event.user, undefined);
    assert.deepEqual(event.request, { url: 'https://stylo.example/v1/orders' });
  });
});
