import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { qs, request } from './client';
import type {
  RingingAlert,
  RingStopAction,
  AdminReview,
  CustodyRow,
  DriverCustody,
  DriverDebt,
  Settlement,
  SettlementDetail,
  Payout,
  PayoutDetail,
  PayoutMethod,
  PayoutPreview,
  StoreBalance,
  AdminOrder,
  AdminProduct,
  AdminProductDetail,
  AdminLook,
  AdminLookDetail,
  Banner,
  BannerInput,
  Category,
  LookInput,
  CategoryInput,
  ProductStatus,
  Report,
  StoreVisitorReport,
  VisitorReport,
  AdminOrderDetail,
  AdminStore,
  Dashboard,
  Driver,
  DriverStatus,
  Me,
  OrderStatus,
  Role,
  StaffTask,
  StaffTaskInfo,
  StaffMember,
  StoreStatus,
  OrderAlerts,
  Operations,
  LaunchResetPlan,
  OrderReturn,
  CustomerRecord,
  ReturnReason,
  StoreBank,
  Vehicle,
  Audience,
  DeliveryOffer,
  DeliveryOfferInput,
  DeliveryPricingData,
  MyDeliveryPricing,
} from './types';

const get = <T>(path: string) => request<T>('GET', path);

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/admin/me'), retry: false });

export const useDashboard = () =>
  useQuery({ queryKey: ['dashboard'], queryFn: () => get<Dashboard>('/admin/dashboard'), refetchInterval: 30_000 });

// ---------------------------------------------------------------- orders
export interface OrderFilters {
  status?: OrderStatus;
  q?: string;
  storeId?: string;
  offset?: number;
}

export const useOrders = (f: OrderFilters, limit = 25) =>
  useQuery({
    queryKey: ['orders', f, limit],
    queryFn: () =>
      get<{ items: AdminOrder[]; total: number }>(`/admin/orders${qs({ ...f, limit })}`),
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
  });

export const useOrder = (id: string) =>
  useQuery({ queryKey: ['order', id], queryFn: () => get<AdminOrderDetail>(`/admin/orders/${id}`) });

function useOrderMutation<V>(fn: (v: V) => Promise<AdminOrderDetail>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (order) => {
      qc.setQueryData(['order', order.id], order);
      for (const key of [['orders'], ['dashboard'], ['drivers']]) qc.invalidateQueries({ queryKey: key });
    },
  });
}

export const useChangeOrderStatus = (id: string) =>
  useOrderMutation((v: { to: OrderStatus; note?: string; cancelReason?: string; failureReason?: string }) =>
    request<AdminOrderDetail>('POST', `/admin/orders/${id}/status`, v),
  );

export const useAssignDriver = (id: string) =>
  useOrderMutation((driverId: string) =>
    request<AdminOrderDetail>('POST', `/admin/orders/${id}/driver`, { driverId }),
  );

export const useCreateReturn = (orderId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { items: { orderItemId: string; quantity: number }[]; reason: ReturnReason; note?: string; restock: boolean }) =>
      request<OrderReturn>('POST', `/admin/orders/${orderId}/returns`, v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['order', orderId] });
      void qc.invalidateQueries({ queryKey: ['payouts'] });
      void qc.invalidateQueries({ queryKey: ['report'] });
    },
  });
};

export const useBlockCustomer = (orderId: string, customerId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { blocked: boolean; reason?: string }) =>
      request<CustomerRecord>('POST', `/admin/customers/${customerId}/block`, v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['order', orderId] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
  });
};

// ---------------------------------------------------------------- store bank account
export const useMyStoreBank = () => useQuery({ queryKey: ['bank', 'mine'], queryFn: () => get<StoreBank>('/admin/my-store/bank') });
export const useStoreBank = (storeId: string, enabled = true) =>
  useQuery({ enabled, queryKey: ['bank', storeId], queryFn: () => get<StoreBank>(`/admin/stores/${storeId}/bank`) });
export interface BankInput {
  bankName: string;
  accountName: string;
  iban: string;
  accountNumber?: string | null;
}
export const useSaveMyStoreBank = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: BankInput) => request<StoreBank>('PUT', '/admin/my-store/bank', v),
    onSuccess: (bank) => qc.setQueryData(['bank', 'mine'], bank),
  });
};
export const useVerifyStoreBank = (storeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => request<StoreBank>('POST', `/admin/stores/${storeId}/bank/verify`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['bank'] });
      void qc.invalidateQueries({ queryKey: ['payouts'] });
    },
  });
};

// ---------------------------------------------------------------- stores
/** `enabled: false` for screens shown to staff without `stores.read` (e.g. store owners). */
export const useStores = (f: { status?: StoreStatus; q?: string } = {}, enabled = true) =>
  useQuery({
    enabled,
    queryKey: ['stores', f],
    queryFn: () => get<{ items: AdminStore[] }>(`/admin/stores${qs(f)}`).then((r) => r.items),
  });

export interface StoreInput {
  nameAr: string;
  nameEn?: string | null;
  logoText?: string | null;
  /** «شعار المتجر» (uploaded or a link); null = the written name. */
  logoUrl?: string | null;
  city: string;
  district?: string | null;
  addressLine?: string | null;
  phone?: string | null;
  commissionBps?: number;
  deliveryFee: number;
  prepHours: number;
  status: StoreStatus;
  isFeatured: boolean;
  owner?: { fullName: string; phone: string; email?: string };
}

function useInvalidating<V, R>(fn: (v: V) => Promise<R>, keys: string[][]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => keys.forEach((k) => qc.invalidateQueries({ queryKey: k })),
  });
}

export const useCreateStore = () =>
  useInvalidating((v: StoreInput) => request<AdminStore>('POST', '/admin/stores', v), [['stores'], ['dashboard']]);

export const useUpdateStore = () =>
  useInvalidating(
    ({ id, ...v }: Partial<StoreInput> & { id: string }) => request<AdminStore>('PATCH', `/admin/stores/${id}`, v),
    [['stores'], ['dashboard']],
  );

// ---------------------------------------------------------------- staff
export const useRoles = () =>
  useQuery({
    queryKey: ['roles'],
    queryFn: () => get<{ items: Role[] }>('/admin/roles').then((r) => r.items),
    staleTime: 5 * 60_000,
  });

/** «تكليف المهام» that can be given to a staff member (same request as the roles). */
export const useStaffTasks = () =>
  useQuery({
    queryKey: ['roles', 'tasks'],
    queryFn: () => get<{ tasks: StaffTaskInfo[] }>('/admin/roles').then((r) => r.tasks),
    staleTime: 5 * 60_000,
  });

export const useStaff = () =>
  useQuery({ queryKey: ['staff'], queryFn: () => get<{ items: StaffMember[] }>('/admin/staff').then((r) => r.items) });

export interface StaffInput {
  fullName: string;
  phone: string;
  email?: string;
  roleKey: string;
  storeId?: string | null;
  jobTitle?: string;
  tasks?: StaffTask[];
}

export const useCreateStaff = () =>
  useInvalidating((v: StaffInput) => request<StaffMember>('POST', '/admin/staff', v), [['staff']]);

export const useUpdateStaff = () =>
  useInvalidating(
    ({
      id,
      ...v
    }: {
      id: string;
      roleKey?: string;
      storeId?: string | null;
      isActive?: boolean;
      jobTitle?: string;
      tasks?: StaffTask[];
    }) =>
      request<StaffMember>('PATCH', `/admin/staff/${id}`, v),
    [['staff']],
  );

// ---------------------------------------------------------------- drivers
export const useDrivers = (f: { status?: DriverStatus; city?: string } = {}) =>
  useQuery({
    queryKey: ['drivers', f],
    queryFn: () => get<{ items: Driver[] }>(`/admin/drivers${qs(f)}`).then((r) => r.items),
  });

export interface DriverInput {
  fullName: string;
  phone: string;
  city: string;
  vehicle: Vehicle;
  plateNumber?: string;
}

export const useCreateDriver = () =>
  useInvalidating((v: DriverInput) => request<Driver>('POST', '/admin/drivers', v), [['drivers'], ['dashboard']]);

export const useUpdateDriver = () =>
  useInvalidating(
    ({ id, ...v }: { id: string; status?: DriverStatus; isActive?: boolean; city?: string; vehicle?: Vehicle }) =>
      request<Driver>('PATCH', `/admin/drivers/${id}`, v),
    [['drivers'], ['dashboard']],
  );

// ---------------------------------------------------------------- a store's own settings
export const useMyStore = () =>
  useQuery({
    queryKey: ['my-store'],
    queryFn: () => get<{ store: AdminStore | null }>('/admin/my-store').then((r) => r.store),
  });

export type StoreProfileInput = Pick<
  StoreInput,
  'nameAr' | 'nameEn' | 'logoText' | 'logoUrl' | 'district' | 'addressLine' | 'phone' | 'prepHours'
>;

export const useUpdateMyStore = () =>
  useInvalidating(
    (v: Partial<StoreProfileInput>) => request<{ store: AdminStore }>('PATCH', '/admin/my-store', v),
    [['my-store'], ['stores']],
  );

// «موقع المتجر على خرائط قوقل»: a pasted Google Maps link → a point (nothing saved), then save it.
export const useLocateMapsLink = () =>
  useMutation({
    mutationFn: (link: string) =>
      request<{ location: { lat: number; lng: number } | null; district: string | null; link: string | null }>(
        'POST',
        '/admin/maps/locate',
        { link },
      ),
  });

export const useSetStoreLocation = () =>
  useInvalidating(
    ({
      storeId,
      location,
      mapsLink,
    }: {
      storeId: string | null;
      location: { lat: number; lng: number } | null;
      /** undefined = keep the saved link, null = remove it. */
      mapsLink?: string | null;
    }) =>
      request<{ id: string; location: { lat: number; lng: number } | null; mapsLink: string | null; mapsUrl: string | null }>(
        'PUT',
        storeId ? `/admin/stores/${storeId}/location` : '/admin/my-store/location',
        { location, mapsLink },
      ),
    [['my-store'], ['stores'], ['operations']],
  );

// ---------------------------------------------------------------- products & sizes
export const useCategories = () =>
  useQuery({
    queryKey: ['categories'],
    queryFn: () => get<{ items: Category[] }>('/admin/categories').then((r) => r.items),
    staleTime: 60_000,
  });

// ---------------------------------------------------------------- categories (الأقسام)
export const useSaveCategory = () =>
  useInvalidating(
    ({ id, ...body }: Partial<CategoryInput> & { id?: string }) =>
      id ? request<Category>('PATCH', `/admin/categories/${id}`, body) : request<Category>('POST', '/admin/categories', body),
    [['categories'], ['products']],
  );

export const useDeleteCategory = () =>
  useInvalidating((id: string) => request<{ id: string }>('DELETE', `/admin/categories/${id}`), [['categories']]);

export const useReorderCategories = () =>
  useInvalidating(
    (v: { parentId: string | null; ids: string[] }) =>
      request<{ items: Category[] }>('POST', '/admin/categories/reorder', v),
    [['categories']],
  );

export interface ProductFilters {
  status?: ProductStatus;
  storeId?: string;
  q?: string;
  lowStock?: boolean;
}

export const useProducts = (f: ProductFilters) =>
  useQuery({
    queryKey: ['products', f],
    queryFn: () =>
      get<{ items: AdminProduct[] }>(
        `/admin/products${qs({ ...f, lowStock: f.lowStock ? 'true' : undefined })}`,
      ).then((r) => r.items),
    placeholderData: (prev) => prev,
  });

export const useProduct = (id: string | undefined) =>
  useQuery({
    queryKey: ['product', id],
    queryFn: () => get<AdminProductDetail>(`/admin/products/${id}`),
    enabled: !!id,
  });

export interface VariantInput {
  id?: string;
  size: string | null;
  colorName: string | null;
  colorHex: string | null;
  sku?: string | null;
  price?: number | null;
  stock: number;
}

export interface ProductInput {
  storeId?: string;
  categoryId: string | null;
  nameAr: string;
  nameEn: string | null;
  brand: string | null;
  descriptionAr: string | null;
  basePrice: number;
  compareAtPrice: number | null;
  status: ProductStatus;
  isFeatured?: boolean;
  /** «كمّل اللوك»: null = تلقائي (from the category and name). */
  audience?: Audience | null;
  images: string[];
  /** «صورة اللون»: photo URL → the colour it shows. */
  imageColors?: Record<string, string>;
  variants: VariantInput[];
}

export function useSaveProduct(id?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: ProductInput) =>
      id
        ? request<AdminProductDetail>('PUT', `/admin/products/${id}`, v)
        : request<AdminProductDetail>('POST', '/admin/products', v),
    onSuccess: (p) => {
      qc.setQueryData(['product', p.id], p);
      qc.invalidateQueries({ queryKey: ['products'] });
    },
  });
}

// ---------------------------------------------------------------- reports
export const useReport = (f: { from?: string; to?: string; storeId?: string }) =>
  useQuery({
    queryKey: ['report', f],
    queryFn: () => get<Report>(`/admin/reports${qs(f)}`),
    placeholderData: (prev) => prev,
  });

// ---------------------------------------------------------------- «الزوار والضغطات»
export const useVisitorReport = (f: { from: string; to: string }, enabled = true) =>
  useQuery({
    queryKey: ['visitors', f],
    queryFn: () => get<VisitorReport>(`/admin/analytics${qs(f)}`),
    placeholderData: (prev) => prev,
    enabled,
  });
export const useStoreVisitorReport = (f: { from: string; to: string; storeId?: string }, enabled = true) =>
  useQuery({
    queryKey: ['store-visitors', f],
    queryFn: () => get<StoreVisitorReport>(`/admin/analytics/store${qs(f)}`),
    placeholderData: (prev) => prev,
    enabled,
  });

// ---------------------------------------------------------------- payouts (تسوية المستحقات)
export const useBalances = () =>
  useQuery({
    queryKey: ['payouts', 'balances'],
    queryFn: () => get<{ items: StoreBalance[] }>('/admin/payouts/balances').then((r) => r.items),
  });

export const usePayouts = (f: { storeId?: string; status?: 'pending' | 'paid' } = {}) =>
  useQuery({
    queryKey: ['payouts', 'list', f],
    queryFn: () => get<{ items: Payout[] }>(`/admin/payouts${qs(f)}`).then((r) => r.items),
  });

export const usePayout = (id: string | null) =>
  useQuery({
    queryKey: ['payouts', 'one', id],
    queryFn: () => get<PayoutDetail>(`/admin/payouts/${id}`),
    enabled: !!id,
  });

export const usePayoutPreview = (q: { storeId: string; from: string; to: string } | null) =>
  useQuery({
    queryKey: ['payouts', 'preview', q],
    queryFn: () => get<PayoutPreview>(`/admin/payouts/preview${qs(q ?? {})}`),
    enabled: !!q && q.from <= q.to,
  });

export const useCreatePayout = () =>
  useInvalidating(
    (v: { storeId: string; from: string; to: string; note?: string }) => request<PayoutDetail>('POST', '/admin/payouts', v),
    [['payouts']],
  );

export const useMarkPaid = () =>
  useInvalidating(
    ({ id, ...v }: { id: string; method: PayoutMethod; reference?: string; receivedBy?: string; note?: string }) =>
      request<PayoutDetail>('POST', `/admin/payouts/${id}/paid`, v),
    [['payouts']],
  );

/** «تأكيد الاستلام» by the store's own team. */
export const useConfirmPayout = () =>
  useInvalidating((id: string) => request<PayoutDetail>('POST', `/admin/payouts/${id}/confirm`), [['payouts']]);

export const useCancelPayout = () =>
  useInvalidating((id: string) => request<{ id: string }>('DELETE', `/admin/payouts/${id}`), [['payouts']]);

// ---------------------------------------------------------------- driver cash custody (عُهدة المناديب)
export const useCustody = () =>
  useQuery({
    queryKey: ['custody', 'list'],
    queryFn: () => get<{ items: CustodyRow[]; total: number; totalOwed: number }>('/admin/custody'),
    refetchInterval: 60_000,
  });

export const useDriverCustody = (driverId: string | null) =>
  useQuery({
    queryKey: ['custody', 'driver', driverId],
    queryFn: () => get<DriverCustody>(`/admin/custody/${driverId}`),
    enabled: !!driverId,
  });

export const useSettlements = (f: { driverId?: string } = {}) =>
  useQuery({
    queryKey: ['custody', 'settlements', f],
    queryFn: () => get<{ items: Settlement[] }>(`/admin/custody/settlements${qs(f)}`).then((r) => r.items),
  });

export const useSettlement = (id: string | null) =>
  useQuery({
    queryKey: ['custody', 'settlement', id],
    queryFn: () => get<SettlementDetail>(`/admin/custody/settlements/${id}`),
    enabled: !!id,
  });

export const useSettleCustody = () =>
  useInvalidating(
    ({ driverId, ...v }: { driverId: string; amountReceived: number; expectedAmount: number; note?: string }) =>
      request<SettlementDetail>('POST', `/admin/custody/${driverId}/settle`, v),
    [['custody'], ['drivers']],
  );

/** «تسجيل سداد» / «إعفاء» of a driver's custody shortfall. */
export const useRecordDebtPayment = () =>
  useInvalidating(
    ({ driverId, ...v }: { driverId: string; kind: 'payment' | 'waiver'; amount: number; expectedOwed: number; note?: string }) =>
      request<DriverDebt>('POST', `/admin/custody/${driverId}/debt/payments`, v),
    [['custody'], ['drivers']],
  );

// ---------------------------------------------------------------- banners (البنرات)
export const useBanners = () =>
  useQuery({ queryKey: ['banners'], queryFn: () => get<{ items: Banner[] }>('/admin/banners').then((r) => r.items) });

export const useSaveBanner = () =>
  useInvalidating(
    ({ id, ...body }: Partial<BannerInput> & { id?: string }) =>
      id ? request<Banner>('PATCH', `/admin/banners/${id}`, body) : request<Banner>('POST', '/admin/banners', body),
    [['banners']],
  );

export const useDeleteBanner = () =>
  useInvalidating((id: string) => request<{ id: string }>('DELETE', `/admin/banners/${id}`), [['banners']]);

export const useReorderBanners = () =>
  useInvalidating((ids: string[]) => request<{ items: Banner[] }>('POST', '/admin/banners/reorder', { ids }), [['banners']]);

// ---------------------------------------------------------------- looks («كمّل اللوك»)
export const useAdminLooks = (f: { storeId?: string } = {}, enabled = true) =>
  useQuery({
    enabled,
    queryKey: ['looks', f],
    queryFn: () => get<{ items: AdminLook[] }>(`/admin/looks${qs(f)}`).then((r) => r.items),
  });

export const useAdminLook = (id: string | null) =>
  useQuery({
    queryKey: ['looks', 'one', id],
    queryFn: () => get<AdminLookDetail>(`/admin/looks/${id}`),
    enabled: !!id,
  });

export const useSaveLook = () =>
  useInvalidating(
    ({ id, ...body }: Partial<LookInput> & { id?: string }) =>
      id ? request<AdminLookDetail>('PATCH', `/admin/looks/${id}`, body) : request<AdminLookDetail>('POST', '/admin/looks', body),
    [['looks']],
  );

export const useDeleteLook = () =>
  useInvalidating((id: string) => request<{ id: string }>('DELETE', `/admin/looks/${id}`), [['looks']]);

export const useReorderLooks = () =>
  useInvalidating((ids: string[]) => request<{ items: AdminLook[] }>('POST', '/admin/looks/reorder', { ids }), [['looks']]);

// ---------------------------------------------------------------- reviews (moderation)
export const useAdminReviews = (hidden?: boolean) =>
  useQuery({
    queryKey: ['reviews', hidden ?? 'all'],
    queryFn: () =>
      get<{ items: AdminReview[]; total: number }>(`/admin/reviews${hidden === undefined ? '' : `?hidden=${hidden}`}`),
  });

export const useSetReviewHidden = () =>
  useInvalidating(
    ({ id, hidden }: { id: string; hidden: boolean }) =>
      request<{ ok: true }>('POST', `/admin/reviews/${id}/visibility`, { hidden }),
    [['reviews']],
  );

// ---------------------------------------------------------------- order alerts
/** Polled on every page (also while the tab is in the background) so new orders are never missed. */
export const usePushSettings = (enabled: boolean) =>
  useQuery({
    enabled,
    queryKey: ['push-settings'],
    queryFn: () => get<{ enabled: boolean; publicKey: string | null }>('/admin/push'),
    staleTime: Infinity,
  });

export const useOrderAlerts = (enabled: boolean) =>
  useQuery({
    enabled,
    queryKey: ['order-alerts'],
    queryFn: () => get<OrderAlerts>('/admin/alerts'),
    // While the panel rings, check more often so a stop from another device is seen quickly.
    refetchInterval: (q) => ((q.state.data?.ringing?.items.length ?? 0) > 0 ? 8_000 : 20_000),
    refetchIntervalInBackground: true,
  });

/** «استلمت» / «إيقاف الرنّة»: stops the new-order ring for these orders on every device. */
export function useStopRing() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { orderIds: string[]; action: RingStopAction }) =>
      request<{ stopped: number; ringing: RingingAlert }>('POST', '/admin/alerts/ring/stop', v),
    onSuccess: (res, v) => {
      qc.setQueryData<OrderAlerts>(['order-alerts'], (old) => (old ? { ...old, ringing: res.ringing } : old));
      for (const id of v.orderIds) void qc.invalidateQueries({ queryKey: ['order', id] });
    },
  });
}

// ---------------------------------------------------------------- «إدارة العمليات»
/** Live operations (map, stages, drivers): refreshed every 20 s, also in a background tab. */
export const useOperations = () =>
  useQuery({
    queryKey: ['operations'],
    queryFn: () => get<Operations>('/admin/operations'),
    refetchInterval: 20_000,
    refetchIntervalInBackground: true,
  });

/** Assign / change the driver of any order from the operations screen. */
export const useOpsAssignDriver = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { orderId: string; driverId: string }) =>
      request<AdminOrderDetail>('POST', `/admin/orders/${v.orderId}/driver`, { driverId: v.driverId }),
    onSuccess: (order) => {
      qc.setQueryData(['order', order.id], order);
      for (const key of [['operations'], ['orders'], ['dashboard'], ['drivers'], ['order-alerts']]) {
        void qc.invalidateQueries({ queryKey: key });
      }
    },
  });
};


/** «تصفير الإطلاق»: the plan only (general manager). The reset itself is a command-line tool. */
export const useLaunchResetPlan = (enabled: boolean) =>
  useQuery({ enabled, queryKey: ['launch-reset'], queryFn: () => get<LaunchResetPlan>('/admin/launch-reset') });

// ---------------------------------------------------------------- «فحص تخزين الصور» (general manager)
export interface StorageCheckStep {
  key: 'bucket' | 'public' | 'mime' | 'upload' | 'read' | 'cleanup';
  ok: boolean;
  label: string;
  detail?: string;
}
export interface StorageCheck {
  ok: boolean;
  driver: 'local' | 'supabase';
  bucket: string | null;
  fixed: string[];
  steps: StorageCheckStep[];
}
export const useStorageCheck = () =>
  useMutation({ mutationFn: (fix: boolean) => request<StorageCheck>('POST', '/admin/media/check', { fix }) });

// ---------------------------------------------------------------- «مهمة المنتجات» (focused screen)
/** Stores a product can be filed under (name + city), for anyone who may add products. */
export const useProductStores = (enabled = true) =>
  useQuery({
    enabled,
    queryKey: ['product-stores'],
    queryFn: () =>
      get<{ items: { id: string; name: string; city: string; status: StoreStatus }[] }>('/admin/product-stores').then(
        (r) => r.items,
      ),
    staleTime: 60_000,
  });

/** «نشر» / «إخفاء» in one tap. */
export const useSetProductStatus = () =>
  useInvalidating(
    ({ id, status }: { id: string; status: ProductStatus }) =>
      request<AdminProduct>('PATCH', `/admin/products/${id}/status`, { status }),
    [['products'], ['product']],
  );

// ---------------------------------------------------------------- «التوصيل والعروض» (migration 0037)

export const useDeliveryPricing = () =>
  useQuery({ queryKey: ['delivery-pricing'], queryFn: () => get<DeliveryPricingData>('/admin/delivery-pricing') });

export const useSetCityCap = () =>
  useInvalidating(
    ({ city, maxFee }: { city: string; maxFee: number | null }) =>
      request<{ cities: DeliveryPricingData['cities'] }>('PUT', `/admin/delivery-pricing/cities/${encodeURIComponent(city)}`, { maxFee }),
    [['delivery-pricing'], ['me']],
  );

export const useSaveDeliveryOffer = () =>
  useInvalidating(
    ({ id, ...body }: Partial<DeliveryOfferInput> & { id?: string }) =>
      id
        ? request<DeliveryOffer>('PATCH', `/admin/delivery-offers/${id}`, body)
        : request<DeliveryOffer>('POST', '/admin/delivery-offers', body),
    [['delivery-pricing']],
  );

export const useMyDeliveryPricing = () =>
  useQuery({ queryKey: ['delivery-pricing', 'mine'], queryFn: () => get<MyDeliveryPricing>('/admin/my-store/delivery-pricing') });
