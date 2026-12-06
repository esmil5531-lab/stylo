import { timingSafeEqual } from 'node:crypto';

import type { FastifyInstance, FastifyRequest } from 'fastify';

import { AppError } from '../../lib/errors.js';
import { autoCancel, dailyCleanup } from './jobs.js';

/**
 * Scheduled jobs for hosting without a lasting process (Vercel Cron, see vercel.json):
 *   GET /v1/internal/cron/daily        daily clean-up
 *   GET /v1/internal/cron/auto-cancel  pending orders past PENDING_AUTO_CANCEL_MINUTES
 * Vercel sends «Authorization: Bearer <CRON_SECRET>». Without CRON_SECRET the routes do not exist.
 */
export async function cronRoutes(app: FastifyInstance) {
  const secret = app.config.cronSecret;
  if (!secret) return;
  const expected = Buffer.from(`Bearer ${secret}`);
  const check = (req: FastifyRequest) => {
    const got = Buffer.from(req.headers.authorization ?? '');
    if (got.length !== expected.length || !timingSafeEqual(got, expected)) {
      throw new AppError(401, 'unauthorized', 'غير مصرّح');
    }
  };
  app.get('/internal/cron/daily', async (req) => {
    check(req);
    return { ok: true, ...(await dailyCleanup(app)) };
  });
  app.get('/internal/cron/auto-cancel', async (req) => {
    check(req);
    return { ok: true, ...(await autoCancel(app)) };
  });
}
