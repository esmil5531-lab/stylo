import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { CITIES } from '../../lib/cities.js';
import { getServiceCities } from '../../lib/coverage.js';
import { badRequest } from '../../lib/errors.js';
import { inTripoli, nearestDistrict, roundPoint } from '../../lib/geo.js';
import { resolveMapsLocation } from '../../lib/maps-link.js';
import { enforceLimit, optionalLimiter } from '../../lib/rate-limit.js';
import { requireAccount } from '../../lib/context.js';
import { IdParams } from '../../lib/validation.js';
import {
  createAddress,
  deleteAddress,
  listAddresses,
  setDefaultAddress,
  updateAddress,
  updateProfile,
} from './addresses.service.js';
import { removePushToken, savePushToken } from './push-tokens.service.js';
import { deleteAccount, getMe } from './users.service.js';

const Optional = (max: number) => z.string().trim().max(max).nullish();

// Update schemas must not carry defaults (.partial() would apply them) — see CLAUDE.md.
const Point = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
const AddressFields = z.object({
  label: Optional(30),
  recipientName: z.string().trim().min(2, 'اكتب اسم المستلم').max(80),
  phone: z.string().trim().min(9).max(20),
  /** «حدّد موقعك على الخريطة» (Tripoli only; sets the city and the neighbourhood). */
  location: Point.optional(),
  city: z.enum(CITIES, { message: 'اختر المدينة من القائمة' }).optional(),
  district: Optional(60),
  street: z.string().trim().max(160).nullish().refine((v) => !v || v.length >= 2, 'اكتب الشارع'),
  building: Optional(60),
  landmark: Optional(120),
});
const PushToken = z
  .string()
  .regex(/^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{10,200}\]$/, 'رمز الإشعارات غير صالح');
const AddressCreate = AddressFields.extend({ isDefault: z.boolean().optional() });
const AddressUpdate = AddressFields.partial().extend({ isDefault: z.literal(true).optional() });

export async function usersRoutes(app: FastifyInstance) {
  const mapsLinks = optionalLimiter(app.config.limits.enabled, app.config.limits.mapsLinksPerUserHour, 3_600_000);
  app.get('/me', async (req) => getMe(app.ctx(req)));

  /** «تعديل الاسم». */
  app.patch('/me', async (req) => {
    const body = z
      .object({ fullName: z.string().trim().min(2, 'الاسم قصير جداً').max(80, 'الاسم طويل جداً') })
      .parse(req.body);
    await updateProfile(app.ctx(req), body);
    return getMe(app.ctx(req));
  });

  /** Cities Stylo delivers to (the address city must be one of them). */
  /** «حذف حسابي»: erases the personal data (see deleteAccount). */
  app.delete('/me', async (req) => deleteAccount(app.ctx(req)));

  /** «الإشعارات الفورية»: this device's Expo push token (after sign-in) / removed at sign-out. */
  app.put('/me/push-token', async (req) => {
    const body = z.object({ token: PushToken, platform: z.enum(['ios', 'android']) }).parse(req.body);
    return savePushToken(app.ctx(req), body);
  });
  app.delete('/me/push-token', async (req) => {
    const { token } = z.object({ token: PushToken }).parse(req.query);
    return removePushToken(app.ctx(req), token);
  });

  /** Every city an address may use, and the ones Stylo delivers to now (Tripoli at launch). */
  app.get('/cities', async () => ({ items: CITIES, served: await getServiceCities(app.db) }));

  // ------------------------------------------------------------ «عناويني»
  app.get('/me/addresses', async (req) => ({ items: await listAddresses(app.ctx(req)) }));

  app.post('/me/addresses', async (req, reply) => {
    const body = AddressCreate.parse(req.body);
    reply.status(201);
    return createAddress(app.ctx(req), body);
  });

  app.patch('/me/addresses/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return updateAddress(app.ctx(req), id, AddressUpdate.parse(req.body));
  });

  /**
   * «الصق رابط موقعك من خرائط قوقل»: the pin in a pasted Google Maps link (short links followed on
   * Google hosts only) or "lat,lng", with its neighbourhood and whether Stylo delivers there.
   */
  app.post('/me/addresses/locate', async (req, reply) => {
    const ctx = app.ctx(req);
    const userId = requireAccount(ctx);
    enforceLimit(mapsLinks, userId, reply);
    const { link } = z.object({ link: z.string().trim().min(3, 'الصق رابط الموقع').max(2000) }).parse(req.body);
    const found = await resolveMapsLocation(link, app.mapsFetch);
    if (!found) {
      throw badRequest('location_not_found', 'لم نتمكن من قراءة الموقع من هذا الرابط. جرّب نسخه من زر «مشاركة» في خرائط قوقل، أو اضغط مطولاً على المكان في خرائط قوقل وانسخ الإحداثيات (مثل 32.8872, 13.1913) والصقها هنا');
    }
    const point = roundPoint(found);
    const served = inTripoli(point);
    return { location: point, inArea: served, district: served ? nearestDistrict(point) : null };
  });

  app.post('/me/addresses/:id/default', async (req) => {
    const { id } = IdParams.parse(req.params);
    return { items: await setDefaultAddress(app.ctx(req), id) };
  });

  app.delete('/me/addresses/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return { items: await deleteAddress(app.ctx(req), id) };
  });
}
