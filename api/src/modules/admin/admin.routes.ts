import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AUDIENCES } from '../../lib/audience.js';
import { z } from 'zod';

import { enforceLimit, optionalLimiter } from '../../lib/rate-limit.js';
import { Id, IdParams } from '../../lib/validation.js';
import { getOrderAlerts, RING_STOP_ACTIONS, stopOrderRing } from './alerts.admin.js';
import { getStoreBank, updateStoreBank, verifyStoreBank } from './bank.admin.js';
import { setCustomerBlocked } from './customers.admin.js';
import { createReturn, RETURN_REASONS } from './returns.admin.js';
import { assignDriver, changeOrderStatus, getOrder, listOrders, ORDER_STATUSES } from './orders.admin.js';
import {
  createProduct,
  getProduct,
  listProducts,
  listProductStores,
  PRODUCT_STATUSES,
  setProductStatus,
  updateProduct,
} from './products.admin.js';
import {
  cancelPayout,
  createPayout,
  getPayout,
  listBalances,
  listPayouts,
  markPayoutPaid,
  previewPayout,
  confirmPayoutReceived,
} from './payouts.admin.js';
import { getReport } from './reports.admin.js';
import { getStoreVisitorReport, getVisitorReport } from '../analytics/analytics.service.js';
import {
  createCategory,
  deleteCategory,
  listAdminCategories,
  reorderCategories,
  updateCategory,
} from './categories.admin.js';
import { CATEGORY_ICONS } from '../../lib/category-icons.js';
import { isMediaUrl, storeImage, type MediaPurpose } from '../../lib/media.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { BANNER_LINK, createBanner, deleteBanner, listBanners, reorderBanners, updateBanner } from './banners.admin.js';
import {
  createLook,
  deleteLook,
  getAdminLook,
  listAdminLooks,
  LOOK_MAX_ITEMS,
  reorderLooks,
  updateLook,
} from './looks.admin.js';
import {
  getDriverCustody,
  getDriverDebt,
  getSettlement,
  listCustody,
  listSettlements,
  recordDebtPayment,
  settleCustody,
} from './custody.admin.js';
import { notifyDriverAssigned, notifyOrderStatus } from '../orders/notify.js';
import { isPushEndpoint } from '../../lib/web-push.js';
import { DELIVERY_FAILURE_KEYS } from '../orders/delivery-failure.js';
import { listAdminReviews, setReviewHidden } from '../reviews/reviews.service.js';
import {
  createDriver,
  createStaff,
  createStore,
  DRIVER_STATUSES,
  getDashboard,
  getStore,
  listDrivers,
  listRoles,
  listStaff,
  listStores,
  STORE_STATUSES,
  updateDriver,
  updateStaff,
  updateOwnStore,
  updateStore,
  VEHICLES,
} from './people.admin.js';
import {
  loadStaff,
  PERMISSIONS,
  redactFinance,
  requirePermission,
  STAFF_TASK_KEYS,
  STAFF_TASKS,
  type Permission,
  type StaffContext,
} from './permissions.js';
import { getServiceCities } from '../../lib/coverage.js';
import { passwordState } from '../auth/password.service.js';
import {
  createOffer,
  getDeliveryPricing,
  listCityCaps,
  setCityCap,
  storeDeliveryPricing,
  updateOffer,
} from './delivery-pricing.admin.js';
import { LAUNCH_RESET_PHRASE, planLaunchReset } from '../../lib/launch-reset.js';
import { checkMediaStorage } from '../../lib/media-check.js';
import { getOperations, setStoreLocation } from './operations.admin.js';
import { googleMapsLinkOf, resolveMapsLocation } from '../../lib/maps-link.js';
import { nearestDistrict, roundPoint } from '../../lib/geo.js';

declare module 'fastify' {
  interface FastifyRequest {
    staff: StaffContext | null;
  }
}

/** LYD amounts arrive in dirhams (integers). 0–500 د.ل is a sane range for a delivery fee. */
/** A point inside Libya (operations map). */
export const LibyaPoint = z.object({ lat: z.number().min(19).max(34), lng: z.number().min(9).max(26) });

const Dirhams = z.number().int().min(0).max(500_000);
const Name = z.string().trim().min(2).max(80);
const Phone = z.string().trim().min(9).max(20);
const Email = z.string().trim().email().max(120).nullish().or(z.literal(''));
const City = z.string().trim().min(2).max(40);
const OptionalPhone = z.string().trim().max(20).nullish().or(z.literal(''));
/** Basis points: 1000 = 10%. Commission above 50% is almost certainly a typo. */
const CommissionBps = z.number().int().min(0).max(5000);
/** YYYY-MM-DD (Libya calendar day). */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Update schemas must NOT carry defaults: zod's .partial() still applies them, which would
// silently reset fields the client did not send. Defaults live only on the create schemas.
/** «شعار المتجر»: an uploaded logo (/uploads/…webp) or an http(s) link; null = the written name. */
const LogoUrl = z.string().trim().max(500).refine(isMediaUrl, 'رابط الشعار غير صالح');

const StoreFields = z.object({
  nameAr: Name,
  nameEn: z.string().trim().max(80).nullish(),
  logoText: z.string().trim().max(12).nullish(),
  logoUrl: LogoUrl.nullish(),
  city: City,
  district: z.string().trim().max(60).nullish(),
  addressLine: z.string().trim().max(160).nullish(),
  phone: OptionalPhone,
  deliveryFee: Dirhams,
  prepHours: z.number().int().min(0).max(72),
  status: z.enum(STORE_STATUSES),
  isFeatured: z.boolean(),
  commissionBps: CommissionBps,
});
const StoreCreate = StoreFields.extend({
  prepHours: StoreFields.shape.prepHours.default(4),
  status: StoreFields.shape.status.default('pending_review'),
  isFeatured: StoreFields.shape.isFeatured.default(false),
  commissionBps: CommissionBps.optional(),
  owner: z.object({ fullName: Name, phone: Phone, email: Email }),
});
const StoreUpdate = StoreFields.partial();
// What a store may change about itself («إعدادات متجري»).
const StoreProfile = StoreFields.pick({
  nameAr: true,
  nameEn: true,
  logoText: true,
  logoUrl: true,
  district: true,
  addressLine: true,
  phone: true,
  prepHours: true,
}).partial();

/** An uploaded photo (/uploads/…webp) or an http(s) link. */
const MediaUrl = z.string().trim().max(500).refine(isMediaUrl, 'رابط صورة غير صالح');

// Categories: update schema without defaults (see the note above).
const CategoryFields = z.object({
  nameAr: z.string().trim().min(2, 'اسم القسم قصير جداً').max(40),
  nameEn: z.string().trim().max(40).nullish(),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'الرابط المختصر: حروف لاتينية صغيرة وأرقام وشرطات فقط')
    .max(60)
    .nullish()
    .or(z.literal('')),
  parentId: Id.nullish(),
  icon: z.enum(CATEGORY_ICONS).nullish(),
  color: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .nullish(),
  imageUrl: MediaUrl.nullish().or(z.literal('')),
  isActive: z.boolean(),
});
const CategoryCreate = CategoryFields.extend({ isActive: z.boolean().default(true) });
const CategoryUpdate = CategoryFields.partial();

// Banners & looks: update schemas without defaults (see the note above).
const IsoDate = z.iso.datetime({ offset: true });
const BannerFields = z.object({
  title: z.string().trim().min(2, 'اكتب عنوان البنر').max(60),
  subtitle: z.string().trim().max(90).nullish(),
  cta: z.string().trim().max(24).nullish(),
  imageUrl: MediaUrl.nullish().or(z.literal('')),
  designed: z.boolean(),
  link: z
    .string()
    .trim()
    .regex(BANNER_LINK, 'الرابط يجب أن يفتح صفحة داخل التطبيق')
    .nullish()
    .or(z.literal('')),
  isActive: z.boolean(),
  startsAt: IsoDate.nullish(),
  endsAt: IsoDate.nullish(),
});
const BannerCreate = BannerFields.extend({ isActive: z.boolean().default(true), designed: z.boolean().default(false) });
const BannerUpdate = BannerFields.partial();

const LookFields = z.object({
  storeId: Id.optional(),
  title: z.string().trim().min(2, 'اكتب اسم اللوك').max(60),
  subtitle: z.string().trim().max(90).nullish(),
  coverUrl: MediaUrl.nullish().or(z.literal('')),
  isActive: z.boolean(),
  isFeatured: z.boolean().optional(),
  productIds: z.array(Id).min(1).max(LOOK_MAX_ITEMS),
});
const LookCreate = LookFields.extend({ isActive: z.boolean().default(true) });
const LookUpdate = LookFields.partial();

const ProductBody = z.object({
  storeId: Id.optional(),
  categoryId: Id.nullish(),
  nameAr: Name,
  nameEn: z.string().trim().max(80).nullish(),
  brand: z.string().trim().max(60).nullish(),
  descriptionAr: z.string().trim().max(2000).nullish(),
  basePrice: z.number().int().min(1).max(100_000_000),
  compareAtPrice: z.number().int().min(1).max(100_000_000).nullish(),
  status: z.enum(PRODUCT_STATUSES),
  isFeatured: z.boolean().optional(),
  /** «كمّل اللوك»: نسائي / رجالي / أطفال / للجميع; null = تلقائي (from category + name). */
  audience: z.enum(AUDIENCES).nullish(),
  images: z.array(MediaUrl).max(8).default([]),
  /** «صورة اللون»: photo URL → the colour it shows (one of the variants' colours); null = none. */
  imageColors: z.record(z.string().max(2048), z.string().trim().max(30).nullable()).optional(),
  variants: z
    .array(
      z.object({
        id: Id.optional(),
        size: z.string().trim().max(20).nullish(),
        colorName: z.string().trim().max(30).nullish(),
        colorHex: z
          .string()
          .regex(/^#[0-9A-Fa-f]{6}$/)
          .nullish(),
        sku: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9-]{3,40}$/, 'رمز SKU: حروف لاتينية وأرقام وشرطات فقط')
          .nullish()
          .or(z.literal('')),
        price: z.number().int().min(1).max(100_000_000).nullish(),
        stock: z.number().int().min(0).max(100_000),
      }),
    )
    .min(1)
    .max(100),
});

const StaffBody = z.object({
  fullName: Name,
  phone: Phone,
  email: Email,
  roleKey: z.string().min(2).max(40),
  storeId: Id.nullish(),
  jobTitle: z.string().trim().max(60).nullish(),
  tasks: z.array(z.enum(STAFF_TASK_KEYS)).max(5).optional(),
});

const DriverFields = z.object({
  city: City,
  vehicle: z.enum(VEHICLES),
  plateNumber: z.string().trim().max(20).nullish(),
});
const DriverCreate = DriverFields.extend({
  fullName: Name,
  phone: Phone,
  vehicle: DriverFields.shape.vehicle.default('motorcycle'),
});
const DriverUpdate = DriverFields.partial().extend({
  status: z.enum(DRIVER_STATUSES).optional(),
  isActive: z.boolean().optional(),
});

/**
 * Back office ("لوحة الإدارة") under /v1/admin. Every request resolves the staff member first;
 * each route then checks one permission. Store employees are automatically scoped to their store.
 */
export async function adminRoutes(app: FastifyInstance) {
  app.decorateRequest('staff', null);
  app.addHook('preHandler', async (req) => {
    req.staff = await loadStaff(app.ctx(req));
  });
  // Commission figures are for the general manager only: strip them for everyone else.
  app.addHook('preSerialization', async (req, _reply, payload) => {
    const staff = req.staff;
    if (!staff || staff.permissions.has('finance.view')) return payload;
    return redactFinance(payload);
  });

  const can = (req: FastifyRequest, permission: Permission) => {
    const staff = req.staff!;
    requirePermission(staff, permission);
    return staff;
  };

  app.get('/me', async (req) => {
    const s = req.staff!;
    return {
      id: s.userId,
      fullName: s.fullName,
      role: { key: s.roleKey, name: s.roleName },
      store: s.storeId ? { id: s.storeId, name: s.storeName } : null,
      permissions: [...s.permissions],
      /** «تكليف المهام»: e.g. ['products'] opens the focused «مهمة المنتجات» screen. */
      tasks: s.tasks,
      /** Cities Stylo delivers to now (stores elsewhere are hidden from customers). */
      serviceCities: await getServiceCities(app.db),
      /** «كلمة مرور الطاقم»: false = the back office asks for one before anything else (0038). */
      passwordSet: (await passwordState(app.db, s.userId))?.passwordSet ?? true,
      /** «سقف رسوم التوصيل» per served city (null = none), so the stores form can warn. */
      deliveryCaps: await listCityCaps(app.db),
    };
  });

  // ------------------------------------------------------------ «التوصيل والعروض» (migration 0037)
  const OfferFields = {
    storeId: Id.nullable(),
    title: z.string().trim().min(2).max(60),
    kind: z.enum(['fixed', 'percent', 'free']),
    value: Dirhams,
    minSubtotal: z.number().int().positive().max(100_000_000).nullable(),
    startsAt: IsoDate,
    endsAt: IsoDate,
    isActive: z.boolean(),
  };
  // PATCH: every field optional, no defaults (they would reset what the client did not send).
  const OfferCreate = z.object(OfferFields);
  const OfferUpdate = z.object(OfferFields).partial();
  app.get('/delivery-pricing', async (req) => {
    can(req, 'delivery.pricing');
    return getDeliveryPricing(app.ctx(req));
  });
  app.put('/delivery-pricing/cities/:city', async (req) => {
    can(req, 'delivery.pricing');
    const { city } = z.object({ city: z.string().trim().min(2).max(40) }).parse(req.params);
    const { maxFee } = z.object({ maxFee: Dirhams.nullable() }).parse(req.body);
    return setCityCap(app.ctx(req), city, maxFee);
  });
  app.post('/delivery-offers', async (req, reply) => {
    const staff = can(req, 'delivery.pricing');
    const body = OfferCreate.parse(req.body);
    reply.status(201);
    return createOffer(app.ctx(req), staff, body);
  });
  app.patch('/delivery-offers/:id', async (req) => {
    can(req, 'delivery.pricing');
    const { id } = IdParams.parse(req.params);
    return updateOffer(app.ctx(req), id, OfferUpdate.parse(req.body));
  });
  /** The store's own view (read-only): its city's cap and the offers that cover it. */
  app.get('/my-store/delivery-pricing', async (req) => {
    const staff = can(req, 'store.profile');
    if (!staff.storeId) return { cap: null, offers: [] };
    return storeDeliveryPricing(app.ctx(req), staff.storeId);
  });

  app.get('/dashboard', async (req) => getDashboard(app.ctx(req), can(req, 'dashboard.view')));

  // ------------------------------------------------------------ stores
  app.get('/stores', async (req) => {
    const q = z.object({ status: z.enum(STORE_STATUSES).optional(), q: z.string().max(60).optional() }).parse(req.query);
    return { items: await listStores(app.ctx(req), can(req, 'stores.read'), { status: q.status, search: q.q }) };
  });
  app.post('/stores', async (req, reply) => {
    const staff = can(req, 'stores.write');
    const body = StoreCreate.parse(req.body);
    reply.status(201);
    return createStore(app.ctx(req), staff, body);
  });
  app.patch('/stores/:id', async (req) => {
    const staff = can(req, 'stores.write');
    const { id } = IdParams.parse(req.params);
    return updateStore(app.ctx(req), staff, id, StoreUpdate.parse(req.body));
  });

  // ------------------------------------------------------------ store bank account (payouts)
  const BankBody = z.object({
    bankName: z.string().trim().min(2).max(80),
    accountName: z.string().trim().min(2).max(120),
    iban: z.string().trim().min(15).max(40),
    accountNumber: z.string().trim().max(30).nullish(),
  });
  app.get('/my-store/bank', async (req) => {
    const staff = can(req, 'store.profile');
    if (!staff.storeId) throw forbidden('هذه الصفحة لموظفي المتاجر');
    return getStoreBank(app.db, staff.storeId);
  });
  app.put('/my-store/bank', async (req) => {
    const staff = can(req, 'store.profile');
    if (!staff.storeId) throw forbidden('هذه الصفحة لموظفي المتاجر');
    return updateStoreBank(app.ctx(req), staff, staff.storeId, BankBody.parse(req.body));
  });
  app.get('/stores/:id/bank', async (req) => {
    can(req, 'stores.bank');
    return getStoreBank(app.db, IdParams.parse(req.params).id);
  });
  app.put('/stores/:id/bank', async (req) => {
    const staff = can(req, 'stores.bank');
    return updateStoreBank(app.ctx(req), staff, IdParams.parse(req.params).id, BankBody.parse(req.body));
  });
  app.post('/stores/:id/bank/verify', async (req) => {
    const staff = can(req, 'stores.bank');
    return verifyStoreBank(app.ctx(req), staff, IdParams.parse(req.params).id);
  });

  // ------------------------------------------------------------ a store's own settings
  app.get('/my-store', async (req) => {
    const staff = can(req, 'store.profile');
    if (!staff.storeId) return { store: null };
    return { store: await getStore(app.db, staff.storeId) };
  });
  app.patch('/my-store', async (req) => {
    const staff = can(req, 'store.profile');
    return { store: await updateOwnStore(app.ctx(req), staff, StoreProfile.parse(req.body)) };
  });
  /** A pin and/or the pasted Google Maps link (kept when it has no readable pin). mapsLink omitted = unchanged. */
  const StoreLocationBody = z.object({
    location: LibyaPoint.nullable(),
    mapsLink: z
      .string()
      .trim()
      .max(2000)
      .refine((v) => googleMapsLinkOf(v) === v, 'رابط خرائط قوقل غير صالح')
      .nullable()
      .optional(),
  });
  /** «موقع المتجر على خرائط قوقل» set by the store itself (null = back to its written address). */
  app.put('/my-store/location', async (req) => {
    const staff = can(req, 'store.profile');
    if (!staff.storeId) throw forbidden('هذه الصفحة لموظفي المتاجر');
    const { location, mapsLink } = StoreLocationBody.parse(req.body);
    return setStoreLocation(app.ctx(req), staff.storeId, location, mapsLink);
  });
  /**
   * Reads a pasted Google Maps link (full or maps.app.goo.gl short link, followed on Google hosts
   * only) or "lat,lng" into a point — for a store's location. Nothing is saved here.
   */
  const mapsLinks = optionalLimiter(app.config.limits.enabled, app.config.limits.mapsLinksPerUserHour, 3_600_000);
  app.post('/maps/locate', async (req, reply) => {
    const staff = req.staff!;
    if (!staff.permissions.has('stores.write') && !(staff.storeId && staff.permissions.has('store.profile'))) {
      throw forbidden('ليست لديك صلاحية لتعديل موقع المتجر');
    }
    enforceLimit(mapsLinks, staff.userId, reply);
    const { link } = z.object({ link: z.string().trim().min(3, 'الصق رابط الموقع').max(2000) }).parse(req.body);
    const found = await resolveMapsLocation(link, app.mapsFetch);
    const mapsLink = googleMapsLinkOf(link);
    // A real Google Maps link whose pin Google does not give away (a named place shared from the
    // app): accepted all the same — the store keeps the link and the driver opens it as is.
    if (!found && mapsLink) return { location: null, district: null, link: mapsLink };
    if (!found) {
      throw badRequest('location_not_found', 'لم نتمكن من قراءة الموقع من هذا الرابط. جرّب نسخه من زر «مشاركة» في خرائط قوقل، أو اضغط مطولاً على المكان في خرائط قوقل وانسخ الإحداثيات (مثل 32.8872, 13.1913) والصقها هنا');
    }
    const point = roundPoint(found);
    if (!LibyaPoint.safeParse(point).success) throw badRequest('outside_libya', 'هذا الموقع خارج ليبيا');
    return { location: point, district: nearestDistrict(point), link: mapsLink };
  });

  // ------------------------------------------------------------ products & sizes
  // ------------------------------------------------------------ photo uploads
  // The body is the image itself (Content-Type: image/*), not multipart: simpler for the browser and
  // no file parsing library. The purpose decides the permission.
  app.addContentTypeParser(/^image\//, { parseAs: 'buffer', bodyLimit: app.config.media.maxBytes + 1 }, (_req, body, done) =>
    done(null, body),
  );
  const UPLOAD_PERMISSION: Record<MediaPurpose, Permission> = {
    product: 'products.write',
    banner: 'banners.manage',
    look: 'looks.manage',
    category: 'categories.manage',
    logo: 'stores.write', // or a store's own team with store.profile (below)
  };
  const uploads = optionalLimiter(app.config.limits.enabled, app.config.limits.uploadsPerUserHour, 3_600_000);
  app.post('/uploads', async (req, reply) => {
    const { purpose } = z.object({ purpose: z.enum(['product', 'banner', 'look', 'category', 'logo']) }).parse(req.query);
    // «شعار المتجر»: Stylo staff who edit stores, or a store's own team for its logo.
    const own = req.staff?.storeId && req.staff.permissions.has('store.profile');
    const staff = purpose === 'logo' && own ? req.staff! : can(req, UPLOAD_PERMISSION[purpose]);
    enforceLimit(uploads, staff.userId, reply, 'upload_limit', 'صور كثيرة خلال ساعة، حاول بعد قليل');
    if (!Buffer.isBuffer(req.body)) {
      throw badRequest('image_required', 'أرسل الصورة نفسها (JPG أو PNG أو WebP)');
    }
    const ctx = app.ctx(req);
    const img = await storeImage(app.media, req.body, purpose, ctx.now, app.config.media.maxBytes);
    const { rows } = await ctx.db.query(
      `INSERT INTO media (purpose, store_id, storage, key, url, width, height, bytes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [purpose, staff.storeId, app.media.driver, img.key, img.url, img.width, img.height, img.bytes, staff.userId],
    );
    reply.status(201);
    return { id: rows[0].id as string, ...img };
  });

  // ------------------------------------------------------------ reviews (التقييمات) — moderation
  app.get('/reviews', async (req) => {
    can(req, 'reviews.manage');
    const q = z
      .object({
        hidden: z.enum(['true', 'false']).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(30),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .parse(req.query);
    return listAdminReviews(app.db, {
      hidden: q.hidden === undefined ? undefined : q.hidden === 'true',
      limit: q.limit,
      offset: q.offset,
    });
  });

  app.post('/reviews/:id/visibility', async (req) => {
    const staff = can(req, 'reviews.manage');
    const { id } = IdParams.parse(req.params);
    const { hidden } = z.object({ hidden: z.boolean() }).parse(req.body);
    return setReviewHidden(app.db, staff.userId, id, hidden);
  });

  // ------------------------------------------------------------ banners (البنرات)
  app.get('/banners', async (req) => {
    can(req, 'banners.manage');
    return { items: await listBanners(app.ctx(req)) };
  });
  app.post('/banners', async (req, reply) => {
    const staff = can(req, 'banners.manage');
    reply.status(201);
    return createBanner(app.ctx(req), staff, BannerCreate.parse(req.body));
  });
  app.patch('/banners/:id', async (req) => {
    can(req, 'banners.manage');
    const { id } = IdParams.parse(req.params);
    return updateBanner(app.ctx(req), id, BannerUpdate.parse(req.body));
  });
  app.delete('/banners/:id', async (req) => {
    can(req, 'banners.manage');
    const { id } = IdParams.parse(req.params);
    return deleteBanner(app.ctx(req), id);
  });
  app.post('/banners/reorder', async (req) => {
    can(req, 'banners.manage');
    const { ids } = z.object({ ids: z.array(Id).min(1).max(100) }).parse(req.body);
    return { items: await reorderBanners(app.ctx(req), ids) };
  });

  // ------------------------------------------------------------ looks («كمّل اللوك»)
  app.get('/looks', async (req) => {
    const staff = can(req, 'looks.manage');
    const q = z.object({ storeId: Id.optional() }).parse(req.query);
    return { items: await listAdminLooks(app.ctx(req), staff, q) };
  });
  app.get('/looks/:id', async (req) => {
    const staff = can(req, 'looks.manage');
    const { id } = IdParams.parse(req.params);
    return getAdminLook(app.ctx(req), staff, id);
  });
  app.post('/looks', async (req, reply) => {
    const staff = can(req, 'looks.manage');
    reply.status(201);
    return createLook(app.ctx(req), staff, LookCreate.parse(req.body));
  });
  app.patch('/looks/:id', async (req) => {
    const staff = can(req, 'looks.manage');
    const { id } = IdParams.parse(req.params);
    return updateLook(app.ctx(req), staff, id, LookUpdate.parse(req.body));
  });
  app.delete('/looks/:id', async (req) => {
    const staff = can(req, 'looks.manage');
    const { id } = IdParams.parse(req.params);
    return deleteLook(app.ctx(req), staff, id);
  });
  app.post('/looks/reorder', async (req) => {
    const staff = can(req, 'looks.manage');
    if (staff.storeId) throw forbidden('ترتيب اللوكات في الصفحة الرئيسية من فريق ستايلو');
    const { ids } = z.object({ ids: z.array(Id).min(1).max(500) }).parse(req.body);
    return { items: await reorderLooks(app.ctx(req), staff, ids) };
  });

  // ------------------------------------------------------------ categories (الأقسام)
  app.get('/categories', async (req) => {
    // Managers see every category; staff filing products see the visible ones.
    const staff = req.staff!;
    if (!staff.permissions.has('categories.manage')) requirePermission(staff, 'products.read');
    return { items: await listAdminCategories(app.ctx(req), staff) };
  });
  app.post('/categories', async (req, reply) => {
    can(req, 'categories.manage');
    reply.status(201);
    return createCategory(app.ctx(req), CategoryCreate.parse(req.body));
  });
  app.patch('/categories/:id', async (req) => {
    can(req, 'categories.manage');
    const { id } = IdParams.parse(req.params);
    return updateCategory(app.ctx(req), id, CategoryUpdate.parse(req.body));
  });
  app.delete('/categories/:id', async (req) => {
    can(req, 'categories.manage');
    const { id } = IdParams.parse(req.params);
    return deleteCategory(app.ctx(req), id);
  });
  app.post('/categories/reorder', async (req) => {
    const staff = can(req, 'categories.manage');
    const body = z.object({ parentId: Id.nullable(), ids: z.array(Id).min(1).max(200) }).parse(req.body);
    await reorderCategories(app.ctx(req), body);
    return { items: await listAdminCategories(app.ctx(req), staff) };
  });

  // ------------------------------------------------------------ products & sizes
  app.get('/products', async (req) => {
    const staff = can(req, 'products.read');
    const q = z
      .object({
        status: z.enum(PRODUCT_STATUSES).optional(),
        storeId: Id.optional(),
        categoryId: Id.optional(),
        q: z.string().trim().max(60).optional(),
        lowStock: z.enum(['true', 'false']).optional(),
      })
      .parse(req.query);
    return {
      items: await listProducts(app.ctx(req), staff, { ...q, search: q.q, lowStock: q.lowStock === 'true' }),
    };
  });
  app.get('/products/:id', async (req) => {
    const staff = can(req, 'products.read');
    const { id } = IdParams.parse(req.params);
    return getProduct(app.ctx(req), staff, id);
  });
  app.post('/products', async (req, reply) => {
    const staff = can(req, 'products.write');
    reply.status(201);
    return createProduct(app.ctx(req), staff, ProductBody.parse(req.body));
  });
  app.put('/products/:id', async (req) => {
    const staff = can(req, 'products.write');
    const { id } = IdParams.parse(req.params);
    return updateProduct(app.ctx(req), staff, id, ProductBody.parse(req.body));
  });
  /** «نشر / إخفاء» in one tap (the focused «مهمة المنتجات» screen and the products list). */
  app.patch('/products/:id/status', async (req) => {
    const staff = can(req, 'products.write');
    const { id } = IdParams.parse(req.params);
    const { status } = z.object({ status: z.enum(PRODUCT_STATUSES) }).parse(req.body);
    return setProductStatus(app.ctx(req), staff, id, status);
  });
  /** Stores a product can be filed under (name + city only — no money, no contacts). */
  app.get('/product-stores', async (req) => ({ items: await listProductStores(app.ctx(req), can(req, 'products.write')) }));

  // ------------------------------------------------------------ payouts (تسوية المستحقات)
  app.get('/payouts/balances', async (req) => ({ items: await listBalances(app.ctx(req), can(req, 'payouts.read')) }));
  app.get('/payouts/preview', async (req) => {
    const staff = can(req, 'payouts.manage');
    const q = z.object({ storeId: Id, from: Day, to: Day }).parse(req.query);
    return previewPayout(app.ctx(req), staff, q);
  });
  app.get('/payouts', async (req) => {
    const staff = can(req, 'payouts.read');
    const q = z.object({ storeId: Id.optional(), status: z.enum(['pending', 'paid']).optional() }).parse(req.query);
    return { items: await listPayouts(app.ctx(req), staff, q) };
  });
  app.get('/payouts/:id', async (req) => {
    const staff = can(req, 'payouts.read');
    const { id } = IdParams.parse(req.params);
    return getPayout(app.ctx(req), staff, id);
  });
  app.post('/payouts', async (req, reply) => {
    const staff = can(req, 'payouts.manage');
    const body = z
      .object({ storeId: Id, from: Day, to: Day, note: z.string().trim().max(300).optional() })
      .parse(req.body);
    reply.status(201);
    return createPayout(app.ctx(req), staff, body);
  });
  app.post('/payouts/:id/paid', async (req) => {
    const staff = can(req, 'payouts.manage');
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({
        method: z.enum(['bank_transfer', 'cash']),
        reference: z.string().trim().max(80).optional(),
        receivedBy: z.string().trim().max(80).optional(),
        note: z.string().trim().max(300).optional(),
      })
      .parse(req.body);
    return markPayoutPaid(app.ctx(req), staff, id, body);
  });
  // «تأكيد الاستلام» by the store's own team.
  app.post('/payouts/:id/confirm', async (req) => {
    const staff = can(req, 'payouts.read');
    const { id } = IdParams.parse(req.params);
    return confirmPayoutReceived(app.ctx(req), staff, id);
  });
  app.delete('/payouts/:id', async (req) => {
    can(req, 'payouts.manage');
    const { id } = IdParams.parse(req.params);
    return cancelPayout(app.ctx(req), id);
  });

  // ------------------------------------------------------------ driver cash custody (عُهدة المناديب)
  app.get('/custody', async (req) => {
    can(req, 'custody.read');
    return listCustody(app.ctx(req));
  });
  app.get('/custody/settlements', async (req) => {
    can(req, 'custody.read');
    const q = z
      .object({ driverId: Id.optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(req.query);
    return { items: await listSettlements(app.ctx(req), q) };
  });
  app.get('/custody/settlements/:id', async (req) => {
    const staff = can(req, 'custody.read');
    const { id } = IdParams.parse(req.params);
    return getSettlement(app.ctx(req), staff, id);
  });
  app.get('/custody/:id', async (req) => {
    const staff = can(req, 'custody.read');
    const { id } = IdParams.parse(req.params);
    return getDriverCustody(app.ctx(req), staff, id);
  });
  /** «مستحق على المندوب»: balance + history (shortfalls, repayments, waivers). */
  app.get('/custody/:id/debt', async (req) => {
    can(req, 'custody.read');
    const { id } = IdParams.parse(req.params);
    return getDriverDebt(app.db, id);
  });
  app.post('/custody/:id/debt/payments', async (req, reply) => {
    const staff = can(req, 'custody.manage');
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({
        kind: z.enum(['payment', 'waiver']),
        amount: z.number().int().min(1).max(1_000_000_000),
        expectedOwed: z.number().int().optional(),
        note: z.string().trim().max(300).optional(),
      })
      .parse(req.body);
    reply.status(201);
    return recordDebtPayment(app.ctx(req), staff, { driverId: id, ...body });
  });
  app.post('/custody/:id/settle', async (req, reply) => {
    const staff = can(req, 'custody.manage');
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({
        amountReceived: z.number().int().min(0).max(1_000_000_000),
        expectedAmount: z.number().int().min(0).optional(),
        note: z.string().trim().max(300).optional(),
      })
      .parse(req.body);
    reply.status(201);
    return settleCustody(app.ctx(req), staff, { driverId: id, ...body });
  });

  // ------------------------------------------------------------ reports
  app.get('/reports', async (req) => {
    const staff = can(req, 'reports.view');
    const q = z.object({ from: Day.optional(), to: Day.optional(), storeId: Id.optional() }).parse(req.query);
    return getReport(app.ctx(req), staff, q);
  });

  // «الزوار والضغطات»: the full report (Stylo) and one store's numbers (its owner, or Stylo).
  app.get('/analytics', async (req) => {
    can(req, 'analytics.view');
    const q = z.object({ from: Day.optional(), to: Day.optional() }).parse(req.query);
    return getVisitorReport(app.ctx(req), q);
  });
  app.get('/analytics/store', async (req) => {
    const q = z.object({ from: Day.optional(), to: Day.optional(), storeId: Id.optional() }).parse(req.query);
    return getStoreVisitorReport(app.ctx(req), req.staff!, q);
  });

  // ------------------------------------------------------------ staff & roles
  app.get('/roles', async (req) => {
    can(req, 'staff.read');
    return {
      items: await listRoles(app.ctx(req)),
      permissions: PERMISSIONS,
      tasks: Object.entries(STAFF_TASKS).map(([key, t]) => ({ key, label: t.label, permissions: t.permissions })),
    };
  });
  app.get('/staff', async (req) => {
    can(req, 'staff.read');
    return { items: await listStaff(app.ctx(req)) };
  });
  app.post('/staff', async (req, reply) => {
    const staff = can(req, 'staff.write');
    reply.status(201);
    return createStaff(app.ctx(req), staff, StaffBody.parse(req.body));
  });
  app.patch('/staff/:id', async (req) => {
    const staff = can(req, 'staff.write');
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({
        roleKey: z.string().min(2).max(40).optional(),
        storeId: Id.nullish(),
        jobTitle: z.string().trim().max(60).nullish(),
        isActive: z.boolean().optional(),
        tasks: z.array(z.enum(STAFF_TASK_KEYS)).max(5).optional(),
      })
      .parse(req.body);
    return updateStaff(app.ctx(req), staff, id, body);
  });

  // ------------------------------------------------------------ drivers
  app.get('/drivers', async (req) => {
    can(req, 'drivers.read');
    const q = z.object({ status: z.enum(DRIVER_STATUSES).optional(), city: z.string().max(40).optional() }).parse(req.query);
    return { items: await listDrivers(app.ctx(req), q) };
  });
  app.post('/drivers', async (req, reply) => {
    const staff = can(req, 'drivers.write');
    reply.status(201);
    return createDriver(app.ctx(req), staff, DriverCreate.parse(req.body));
  });
  app.patch('/drivers/:id', async (req) => {
    can(req, 'drivers.write');
    const { id } = IdParams.parse(req.params);
    return updateDriver(app.ctx(req), id, DriverUpdate.parse(req.body));
  });

  // ------------------------------------------------------------ orders
  app.get('/orders', async (req) => {
    const staff = can(req, 'orders.read');
    const q = z
      .object({
        status: z.enum(ORDER_STATUSES).optional(),
        storeId: Id.optional(),
        q: z.string().trim().max(60).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(25),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .parse(req.query);
    return listOrders(app.ctx(req), staff, { ...q, search: q.q });
  });
  app.get('/orders/:id', async (req) => {
    const staff = can(req, 'orders.read');
    const { id } = IdParams.parse(req.params);
    return getOrder(app.ctx(req), staff, id);
  });
  app.post('/orders/:id/status', async (req) => {
    const staff = can(req, 'orders.update_status');
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({
        to: z.enum(ORDER_STATUSES),
        note: z.string().trim().max(200).optional(),
        cancelReason: z.string().trim().max(200).optional(),
        /** Required for shipped → cancelled (failed delivery). */
        failureReason: z.enum(DELIVERY_FAILURE_KEYS).optional(),
      })
      .parse(req.body);
    const order = await changeOrderStatus(app.ctx(req), staff, id, body);
    notifyOrderStatus(app, id);
    return order;
  });
  /** «المرتجعات»: pieces of a delivered order coming back (restock + deducted from the store's payout). */
  app.post('/orders/:id/returns', async (req, reply) => {
    const staff = can(req, 'returns.manage');
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({
        items: z.array(z.object({ orderItemId: Id, quantity: z.number().int().min(1).max(999) })).min(1).max(50),
        reason: z.enum(RETURN_REASONS),
        note: z.string().trim().max(300).optional(),
        restock: z.boolean().optional(),
      })
      .parse(req.body);
    reply.status(201);
    return createReturn(app.ctx(req), staff, id, body);
  });

  /** «حظر الزبون»: a blocked customer cannot check out (browsing stays open). */
  app.post('/customers/:id/block', async (req) => {
    const staff = can(req, 'customers.block');
    const { id } = IdParams.parse(req.params);
    const body = z.object({ blocked: z.boolean(), reason: z.string().trim().max(200).optional() }).parse(req.body);
    return setCustomerBlocked(app.ctx(req), staff, id, body);
  });

  /** «إدارة العمليات»: map, live orders by stage with delays, drivers with custody and position. */
  app.get('/operations', async (req) => getOperations(app.ctx(req), can(req, 'operations.view')));
  /** Pin a store on the operations map (null = back to its district). */
  app.put('/stores/:id/location', async (req) => {
    can(req, 'stores.write');
    const { id } = IdParams.parse(req.params);
    const { location, mapsLink } = StoreLocationBody.parse(req.body);
    return setStoreLocation(app.ctx(req), id, location, mapsLink);
  });
  /** «تصفير الإطلاق»: what the launch reset would erase. Read only — the reset is a command-line tool. */
  app.get('/launch-reset', async (req) => {
    can(req, 'launch.reset');
    return {
      plan: await planLaunchReset(app.ctx(req).db),
      command: `npm run launch:reset -- --execute --confirm ${LAUNCH_RESET_PHRASE}`,
      executed: false,
    };
  });

  /**
   * «فحص تخزين الصور» (general manager): bucket exists, public, accepts WebP, a test photo uploads
   * and opens from its public link, then is deleted. `fix` creates the bucket / makes it public.
   */
  app.post('/media/check', async (req) => {
    can(req, 'launch.reset');
    const { fix } = z.object({ fix: z.boolean().optional() }).parse(req.body ?? {});
    return checkMediaStorage(app.config.media, app.mediaFetch, { fix: fix === true });
  });

  /** «تنبيهات الطلبات»: new / late pending orders (+ orders without a driver for dispatch). */
  app.get('/alerts', async (req) => getOrderAlerts(app.ctx(req), can(req, 'orders.read')));
  /** «استلمت» / «إيقاف الرنّة»: a store's team stops the new-order ring (own store only, once per order). */
  app.post('/alerts/ring/stop', async (req) => {
    const staff = can(req, 'orders.read');
    const body = z
      .object({ orderIds: z.array(Id).min(1).max(20), action: z.enum(RING_STOP_ACTIONS) })
      .parse(req.body);
    return stopOrderRing(app.ctx(req), staff, [...new Set(body.orderIds)], body.action);
  });
  /** «إشعارات الطلبات على هذا الجهاز» (Web Push): the browser's subscription for new-order alerts. */
  app.get('/push', async (req) => {
    can(req, 'orders.read');
    return { enabled: app.webPusher.enabled, publicKey: app.webPusher.publicKey };
  });
  app.put('/push/subscription', async (req) => {
    const staff = can(req, 'orders.read');
    if (!app.webPusher.enabled) throw conflict('push_not_configured', 'الإشعارات غير مفعّلة على الخادم بعد');
    const body = z
      .object({
        endpoint: z.string().max(1000).refine(isPushEndpoint, 'عنوان الإشعارات غير مقبول'),
        keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
      })
      .parse(req.body);
    await app.db.query(
      `INSERT INTO web_push_subscriptions (endpoint, user_id, p256dh, auth) VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh,
              auth = EXCLUDED.auth, last_seen_at = now()`,
      [body.endpoint, staff.userId, body.keys.p256dh, body.keys.auth],
    );
    return { ok: true };
  });
  app.delete('/push/subscription', async (req) => {
    const staff = can(req, 'orders.read');
    const { endpoint } = z.object({ endpoint: z.string().max(1000) }).parse(req.query);
    await app.db.query(`DELETE FROM web_push_subscriptions WHERE endpoint = $1 AND user_id = $2`, [endpoint, staff.userId]);
    return { ok: true };
  });
  app.post('/orders/:id/driver', async (req) => {
    const staff = can(req, 'orders.assign_driver');
    const { id } = IdParams.parse(req.params);
    const { driverId } = z.object({ driverId: Id }).parse(req.body);
    return assignDriver(app.ctx(req), staff, id, driverId, () => notifyDriverAssigned(app, id, driverId));
  });
}
