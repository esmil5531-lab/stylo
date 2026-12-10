import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { Id, IdParams } from '../../lib/validation.js';
import { DELIVERY_FAILURE_KEYS } from '../orders/delivery-failure.js';
import { notifyOrderStatus } from '../orders/notify.js';
import {
  deliverOrder,
  failDelivery,
  getDriverHome,
  getDriverOrder,
  listDriverOrders,
  loadDriver,
  markOrdersSeen,
  pickUpOrder,
  saveDriverLocation,
  setDriverStatus,
  type DriverCtx,
} from './driver.service.js';
import type { Ctx } from '../../lib/context.js';

/** A position inside Libya (same bounds as the operations map). */
const Point = z.object({ lat: z.number().min(19).max(34), lng: z.number().min(9).max(26) });
/** Order actions may carry where the driver is («تحديث الموقع عند تغيير حالة الطلب»). */
/** «شاهد الطلب»: the active orders the app has shown on screen. */
const SeenBody = z.object({ ids: z.array(Id).min(1).max(50) });

const WithLocation = z.object({ location: Point.optional() }).passthrough();

async function noteLocation(ctx: Ctx, driver: DriverCtx, body: unknown) {
  const parsed = WithLocation.safeParse(body ?? {});
  if (parsed.success && parsed.data.location) await saveDriverLocation(ctx, driver, parsed.data.location);
}

/** Driver mode (`/v1/driver`). Every route answers only for an active driver. */
export async function driverRoutes(app: FastifyInstance) {
  app.get('/me', async (req) => {
    const ctx = app.ctx(req);
    return getDriverHome(ctx, await loadDriver(ctx));
  });

  app.patch('/me/status', async (req) => {
    const ctx = app.ctx(req);
    const { status } = z.object({ status: z.enum(['available', 'offline']) }).parse(req.body);
    return setDriverStatus(ctx, await loadDriver(ctx), status);
  });

  /** Last position for «إدارة العمليات» (ignored while offline). */
  app.put('/me/location', async (req) => {
    const ctx = app.ctx(req);
    const point = Point.parse(req.body);
    return saveDriverLocation(ctx, await loadDriver(ctx), point);
  });

  app.get('/orders', async (req) => {
    const ctx = app.ctx(req);
    return listDriverOrders(ctx, await loadDriver(ctx));
  });

  app.post('/orders/seen', async (req) => {
    const ctx = app.ctx(req);
    const { ids } = SeenBody.parse(req.body);
    return markOrdersSeen(ctx, await loadDriver(ctx), ids);
  });

  app.get('/orders/:id', async (req) => {
    const ctx = app.ctx(req);
    const { id } = IdParams.parse(req.params);
    return getDriverOrder(ctx, await loadDriver(ctx), id);
  });

  app.post('/orders/:id/picked-up', async (req) => {
    const ctx = app.ctx(req);
    const { id } = IdParams.parse(req.params);
    const driver = await loadDriver(ctx);
    await noteLocation(ctx, driver, req.body);
    const order = await pickUpOrder(ctx, driver, id);
    notifyOrderStatus(app, id);
    return order;
  });

  /** «تعذّر التسليم»: reason required (list), note optional → cancelled, items back to stock. */
  app.post('/orders/:id/failed', async (req) => {
    const ctx = app.ctx(req);
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({ reason: z.enum(DELIVERY_FAILURE_KEYS), note: z.string().trim().max(200).optional(), location: Point.optional() })
      .parse(req.body);
    const driver = await loadDriver(ctx);
    await noteLocation(ctx, driver, req.body);
    const order = await failDelivery(ctx, driver, id, body.reason, body.note);
    notifyOrderStatus(app, id);
    return order;
  });

  app.post('/orders/:id/delivered', async (req) => {
    const ctx = app.ctx(req);
    const { id } = IdParams.parse(req.params);
    const { code } = z.object({ code: z.string().max(8).optional() }).passthrough().parse(req.body ?? {});
    const driver = await loadDriver(ctx);
    await noteLocation(ctx, driver, req.body);
    const order = await deliverOrder(ctx, driver, id, code);
    notifyOrderStatus(app, id);
    return order;
  });
}
