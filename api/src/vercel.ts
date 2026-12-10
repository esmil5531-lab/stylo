import type { IncomingMessage, ServerResponse } from 'node:http';

import type { FastifyInstance } from 'fastify';

import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { reportError } from './lib/sentry.js';

/**
 * Vercel entry point: the same Fastify app as `server.ts` (API + both websites), built once per
 * function instance and handed each request. No timers here: the periodic jobs come from Vercel
 * Cron (vercel.json → /v1/internal/cron/*). Packaged by scripts/vercel-build.mjs.
 */
let ready: Promise<FastifyInstance> | null = null;

// A stray rejected promise must not kill the whole function instance (Node exits with code 1 by
// default, which Vercel shows as FUNCTION_INVOCATION_FAILED for every request): log it instead.
process.on('unhandledRejection', (err) => {
  console.error('[stylo] unhandled rejection:', err);
  reportError(err, { code: 'unhandled_rejection' });
});

function instance(): Promise<FastifyInstance> {
  ready ??= (async () => {
    const config = loadConfig();
    const app = await buildApp({ pool: createPool(config.database), config });
    await app.ready();
    return app;
  })().catch((err) => {
    ready = null; // try again on the next request (e.g. the database was briefly unreachable)
    throw err;
  });
  return ready;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  let app: FastifyInstance;
  try {
    app = await instance();
  } catch (err) {
    console.error('[stylo] start-up failed:', err);
    reportError(err, { code: 'startup_failed' }); // only once Sentry started (config loaded)
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: { code: 'startup_failed', message: 'الخدمة غير متاحة مؤقتاً، حاول بعد قليل' } }));
    return;
  }
  await new Promise<void>((done) => {
    res.on('finish', done);
    res.on('close', done);
    app.server.emit('request', req, res);
  });
}
