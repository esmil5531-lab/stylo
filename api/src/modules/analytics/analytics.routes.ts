import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { enforceLimit, optionalLimiter } from '../../lib/rate-limit.js';
import { EVENT_KINDS, ingestEvents, PLATFORMS } from './analytics.service.js';

const Uuid = z.guid();
const Text = (max: number) => z.string().trim().max(max).optional();

const Batch = z.object({
  visitorId: Uuid,
  sessionId: Uuid,
  platform: z.enum(PLATFORMS),
  events: z
    .array(
      z.object({
        kind: z.enum(EVENT_KINDS),
        screen: z.string().trim().max(40).regex(/^[a-z0-9_/\-[\]()]*$/i).optional(),
        productId: Uuid.optional(),
        storeId: Uuid.optional(),
        storeSlug: Text(80),
        lookId: Uuid.optional(),
        bannerId: Uuid.optional(),
        category: Text(80),
        q: Text(80),
        source: Text(200),
      }),
    )
    .min(1)
    .max(30),
});

/**
 * POST /v1/events — anonymous visit counting from the app and the website (no sign-in needed).
 * Always answers 204 for a valid batch, even when nothing is kept (robots, staff), so the app has
 * nothing to retry or show.
 */
export async function analyticsRoutes(app: FastifyInstance) {
  const perIp = optionalLimiter(app.config.limits.enabled, app.config.limits.eventsPerIpMinute, 60_000);
  app.post('/events', async (req, reply) => {
    enforceLimit(perIp, req.ip, reply);
    const batch = Batch.parse(req.body);
    await ingestEvents(app.ctx(req), batch, req.headers['user-agent']);
    return reply.status(204).send();
  });
}
