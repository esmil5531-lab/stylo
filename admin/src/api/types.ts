// Shapes returned by /v1/admin (api/src/modules/admin). Money is in LYD dirhams (1 د.ل = 1000).

export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
export type StoreStatus = 'pending_review' | 'active' | 'suspended';
export type DriverStatus = 'available' | 'busy' | 'offline';
export type Vehicle = 'motorcycle' | 'car' | 'van';

export type Permission =
  | 'dashboard.view'
  | 'stores.read'
  | 'stores.write'
  | 'staff.read'
  | 'staff.write'
  | 'drivers.read'
  | 'drivers.write'
  | 'orders.read'
  | 'orders.update_status'
  | 'orders.assign_driver'
  | 'products.read'
  | 'products.write'
  | 'store.profile'
  | 'reports.view'
  | 'stores.commission'
  | 'payouts.read'
  | 'payouts.manage'
  | 'categories.manage'
  | 'banners.manage'
  | 'looks.manage'
  | 'reviews.manage'
  | 'custody.read'
  | 'custody.manage'
  | 'finance.view'
  | 'returns.manage'
  | 'customers.block'
  | 'stores.bank'
  | 'operations.view'
  | 'launch.reset'
  | 'delivery.pricing'
  | 'analytics.view'
  | 'analytics.store';

export interface Me {
  id: string;
  fullName: string;
  role: { key: string; name: string };
  store: { id: string; name: string } | null;
  permissions: Permission[];
  /** «تكليف المهام» given to this person, e.g. ['products'] = the focused «مهمة المنتجات» screen. */
  tasks: StaffTask[];
  serviceCities: string[];
  /** «سقف رسوم التوصيل» per served city (null = none), migration 0037. */
  deliveryCaps?: { city: string; maxFee: number | null }[];
  /** «كلمة مرور الطاقم» (0038): false = ask for one before anything else. Absent on older servers. */
  passwordSet?: boolean;
}

export type StaffTask = 'products';
export interface StaffTaskInfo {
  key: StaffTask;
  label: string;
  permissions: Permission[];
}

export interface Dashboard {
  scope: { storeId: string; storeName: string } | null;
  ordersByStatus: Partial<Record<OrderStatus, number>>;
  today: { orders: number; sales: number; currency: string };
  stores: Partial<Record<StoreStatus, number>> | null;
  drivers: Partial<Record<DriverStatus, number>> | null;
}

export interface AdminStore {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string | null;
  logoText: string | null;
  /** «شعار المتجر» (largest size); null = the written name. */
  logoUrl?: string | null;
  brandColor: string | null;
  city: string;
  /** false = outside the delivery area: hidden from customers. */
  inServiceArea: boolean;
  district: string | null;
  addressLine: string | null;
  phone: string | null;
  /** Exact pin («موقع المتجر على خرائط قوقل»), null = the driver searches the written address. */
  location: { lat: number; lng: number } | null;
  mapsUrl: string | null;
  /** The pasted Google Maps link, kept when it had no readable pin. */
  mapsLink: string | null;
  prepHours: number;
  deliveryFee: number;
  status: StoreStatus;
  isFeatured: boolean;
  commissionBps?: number;
  rating: number;
  createdAt: string;
  owner: { id: string; name: string; phone: string | null };
  productsCount: number;
  openOrders: number;
}

export interface Role {
  key: string;
  name: string;
  description: string | null;
  storeScoped: boolean;
  permissions: { key: Permission; label: string }[];
}

export interface StaffMember {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  role: { key: string; name: string };
  store: { id: string; name: string } | null;
  jobTitle: string | null;
  isActive: boolean;
  tasks: StaffTask[];
  createdAt: string;
}

export interface Driver {
  id: string;
  fullName: string;
  phone: string | null;
  city: string;
  vehicle: Vehicle;
  plateNumber: string | null;
  status: DriverStatus;
  isActive: boolean;
  activeOrders: number;
  deliveredOrders: number;
  createdAt: string;
}

export interface AdminOrder {
  id: string;
  orderNumber: number;
  status: OrderStatus;
  paymentStatus: string;
  currency: string;
  subtotal: number;
  shippingFee: number;
  total: number;
  deliveryMode: string;
  city: string | null;
  placedAt: string;
  updatedAt: string;
  estimatedDeliveryAt: string | null;
  cancelReason: string | null;
  itemsCount: number;
  store: { id: string; name: string };
  customer: {
    id: string;
    name: string;
    phone: string | null;
    /** Stylo staff only (absent for a store's team): «رفض الاستلام» + «لا يرد» (all stores). */
    refusals?: number;
    blocked?: boolean;
  };
  /** seenAt = «شاهد الطلب»: when the driver first opened it in driver mode (null = not yet). */
  driver: { id: string; name: string; phone: string | null; seenAt: string | null } | null;
  /** Statuses this staff member may move the order to next. */
  allowedNext?: OrderStatus[];
  /** Photos of the pieces (up to 3). */
  thumbs?: string[];
}

export type ReturnReason = 'wrong_size' | 'defective' | 'not_as_described' | 'changed_mind' | 'other';

export interface OrderReturn {
  id: string;
  number: number;
  reason: ReturnReason;
  reasonLabel: string;
  note: string | null;
  restocked: boolean;
  amount: number;
  commission?: number;
  settled: boolean;
  createdAt: string;
  createdBy: string | null;
  items: { orderItemId: string; name: string; size: string | null; colorName: string | null; quantity: number; amount: number }[];
}

export interface CustomerRecord {
  delivered: number;
  failed: { refused: number; noAnswer: number; wrongAddress: number; postponed: number };
  refusals: number;
  cancelledBeforeShipping: number;
  warn: boolean;
  blocked: { at: string; reason: string; by: string | null } | null;
}

export interface StoreBank {
  bankName: string | null;
  accountName: string | null;
  iban: string | null;
  accountNumber: string | null;
  complete: boolean;
  verified: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
}

/** A return deducted (or to be deducted) by a store payout. */
export interface PayoutReturnLine {
  id: string;
  number: number;
  orderId: string;
  orderNumber: number;
  createdAt: string;
  amount: number;
  commission?: number;
  deduction: number;
}

export interface AdminOrderDetail extends AdminOrder {
  shippingAddress: Record<string, string>;
  items: {
    id: string;
    name: string;
    sku: string;
    size: string | null;
    colorName: string | null;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    /** Pieces of this line already returned. */
    returned: number;
    /** Photo of the ordered colour (else the main photo): 800 px and full size. */
    imageUrl: string | null;
    imageFullUrl: string | null;
  }[];
  history: { from: OrderStatus | null; to: OrderStatus; note: string | null; at: string; by: string | null }[];
  allowedNext: OrderStatus[];
  returns: OrderReturn[];
  returnDeadline: string | null;
  canReturn: boolean;
  /** «سجل الزبون»: Stylo staff only, null for a store's team. */
  customerRecord: CustomerRecord | null;
  /** «واتساب للمندوب»: dispatch staff only, active orders with a driver (never the delivery code). */
  driverContact: { whatsappUrl: string; text: string } | null;
  /** «رنّة الطلب الجديد»: who stopped it in the store panel, or null. */
  ringStop: { action: RingStopAction; by: string | null; at: string } | null;
}

// ---------------------------------------------------------------- 0005: store panel, products, reports

export type ProductStatus = 'draft' | 'active' | 'archived';

/** A category as the back office sees it (main categories, then their sub-categories). */
export interface Category {
  id: string;
  parentId: string | null;
  slug: string;
  nameAr: string;
  nameEn: string | null;
  icon: string | null;
  color: string | null;
  imageUrl: string | null;
  isActive: boolean;
  sortOrder: number;
  productCount: number;
  totalProductCount: number;
  childrenCount: number;
}

export interface CategoryInput {
  nameAr: string;
  nameEn?: string | null;
  slug?: string | null;
  parentId?: string | null;
  icon?: string | null;
  color?: string | null;
  imageUrl?: string | null;
  isActive?: boolean;
}

export interface AdminProduct {
  id: string;
  nameAr: string;
  nameEn: string | null;
  brand: string | null;
  basePrice: number;
  compareAtPrice: number | null;
  currency: string;
  status: ProductStatus;
  isFeatured: boolean;
  /** «كمّل اللوك» audience (migration 0024). */
  audience: Audience;
  soldCount: number;
  rating: number;
  updatedAt: string;
  store: { id: string; name: string };
  category: { id: string; name: string } | null;
  imageUrl: string | null;
  colorHex: string | null;
  stockTotal: number;
  variantsCount: number;
  soldOutVariants: number;
  sizes: string[];
}

export interface AdminVariant {
  id: string;
  size: string | null;
  colorName: string | null;
  colorHex: string | null;
  sku: string;
  price: number | null;
  stock: number;
  position: number;
  sold: number;
}

export interface AdminProductDetail extends AdminProduct {
  descriptionAr: string | null;
  images: string[];
  /** «صورة اللون»: photo URL → the colour it shows (untagged photos are absent). */
  imageColors?: Record<string, string>;
  variants: AdminVariant[];
}

export interface Report {
  range: { from: string; to: string; days: number };
  scope: { storeId: string } | null;
  currency: string;
  summary: {
    orders: number;
    delivered: number;
    cancelled: number;
    open: number;
    sales: number;
    commission?: number;
    deliveryFees: number;
    /** «خصم التوصيل» from the cap and delivery offers (migration 0037). */
    deliveryDiscount?: number;
    /** Absent for platform staff without finance.view. */
    storePayout?: number;
    styloRevenue?: number;
    realisedSales: number;
    realisedCommission?: number;
    cancelledSales: number;
    returnsCount: number;
    returnedSales: number;
    returnedCommission?: number;
    netSales: number;
    averageOrderValue: number;
    effectiveCommissionBps?: number;
    cancellationRateBps: number;
  };
  ordersByStatus: Partial<Record<OrderStatus, number>>;
  daily: ReportDay[];
  /** Saturday-to-Friday weeks; the first/last can be partial (`days`). */
  weekly: (Omit<ReportDay, 'day'> & { week: string; from: string; to: string; days: number; averageOrderValue: number })[];
  byCategory: { name: string; quantity: number; sales: number }[];
  cancellations: { reason: string; label: string; count: number }[];
  /** Stylo staff only; null for a store's team. */
  byDriver:
    | {
        driverId: string;
        name: string;
        delivered: number;
        failed: number;
        active: number;
        cashCollected: number;
        deliveryFees: number;
      }[]
    | null;
  byStore: {
    storeId: string;
    storeName: string;
    currentCommissionBps?: number;
    orders: number;
    cancelled: number;
    sales: number;
    commission?: number;
    deliveryFees: number;
    payout?: number;
  }[];
  topProducts: { name: string; storeName: string; quantity: number; sales: number; imageUrl: string | null }[];
}

export interface ReportDay {
  day: string;
  orders: number;
  delivered: number;
  cancelled: number;
  sales: number;
  commission?: number;
  deliveryFees: number;
  returned: number;
}

// ---------------------------------------------------------------- 0006: payouts

export interface StoreBalance {
  storeId: string;
  storeName: string;
  commissionBps?: number;
  unsettled: {
    orders: number;
    sales: number;
    commission?: number;
    returnsCount: number;
    returnsAmount: number;
    returnsCommission?: number;
    payout: number;
    firstDay: string | null;
    lastDay: string | null;
  };
  lastSettledTo: string | null;
  pendingAmount: number;
  paidAmount: number;
  awaitingConfirmation: number;
}

export interface PayoutPreview {
  storeId: string;
  from: string;
  to: string;
  ordersCount: number;
  sales: number;
  commission?: number;
  returnsCount: number;
  returnsAmount: number;
  returnsCommission?: number;
  payout: number;
  returns: PayoutReturnLine[];
  orders: { id: string; orderNumber: number; deliveredAt: string; subtotal: number; commissionBps?: number; commission?: number; payout: number }[];
}

export interface Payout {
  id: string;
  number: number;
  store: { id: string; name: string };
  from: string;
  to: string;
  currency: string;
  ordersCount: number;
  sales: number;
  commission?: number;
  returnsCount: number;
  returnsAmount: number;
  returnsCommission?: number;
  payoutAmount: number;
  status: 'pending' | 'paid';
  note: string | null;
  reference: string | null;
  createdAt: string;
  createdBy: string | null;
  paidAt: string | null;
  paidBy: string | null;
  /** null while pending, and for payouts paid before the method was recorded. */
  method: PayoutMethod | null;
  methodLabel: string | null;
  cashReceivedBy: string | null;
  transferredTo: { bankName: string; accountName: string; ibanLast4: string } | null;
  storeConfirmedAt: string | null;
  storeConfirmedBy: string | null;
  stage: 'pending' | 'paid' | 'confirmed';
}

export type PayoutMethod = 'bank_transfer' | 'cash';

export interface PayoutDetail extends Payout {
  /** Where to transfer it: only for the store itself and the general manager (stores.bank). */
  bank: StoreBank | null;
  returns: PayoutReturnLine[];
  orders: { id: string; orderNumber: number; placedAt: string; subtotal: number; commissionBps?: number; commission?: number; payout: number }[];
}

// ---------------------------------------------------------------- 0007: driver cash custody
// Commission fields are only present for the general manager (finance.view).

export interface CustodyDriver {
  id: string;
  name: string;
  phone: string | null;
  city: string;
  vehicle: string;
  status: DriverStatus;
}

export interface CustodyRow {
  driver: CustodyDriver;
  ordersCount: number;
  storesCount: number;
  amount: number;
  since: string | null;
  /** «مستحق على المندوب» from past shortfalls (negative = overpaid). */
  owed: number;
  lastSettlement: { at: string; amountReceived: number; receivedBy: string | null } | null;
}

export interface DriverDebt {
  owed: number;
  history: {
    type: 'settlement' | 'payment' | 'waiver';
    id: string;
    settlementNumber: number | null;
    /** + adds to what the driver owes, − reduces it. */
    amount: number;
    note: string | null;
    by: string;
    at: string;
  }[];
}

export interface CustodyOrder {
  id: string;
  orderNumber: number;
  store: { id: string; name: string };
  customerName: string;
  collectedAt: string;
  total: number;
  subtotal?: number;
  deliveryFee?: number;
  commission?: number;
  storeNet: number;
}

export interface CustodyStoreLine {
  store: { id: string; name: string };
  ordersCount: number;
  collected: number;
  storeNet: number;
  deliveryFees?: number;
  commission?: number;
}

export interface CustodyBreakdown {
  orders: CustodyOrder[];
  byStore: CustodyStoreLine[];
  totals: { ordersCount: number; amount: number; storeNet: number; deliveryFees?: number; commission?: number };
}

export interface DriverCustody extends CustodyBreakdown {
  debt: DriverDebt;
  driver: CustodyDriver;
}

export interface Settlement {
  id: string;
  number: number;
  driver: { id: string; name: string; phone: string | null };
  ordersCount: number;
  amountExpected: number;
  amountReceived: number;
  difference: number;
  note: string | null;
  receivedBy: { id: string; name: string };
  settledAt: string;
}

export type SettlementDetail = Settlement & CustodyBreakdown;

// ---------------------------------------------------------------- 0010: banners & looks

export type BannerState = 'live' | 'scheduled' | 'expired' | 'hidden';

export interface Banner {
  id: string;
  title: string;
  subtitle: string | null;
  cta: string | null;
  imageUrl: string | null;
  /** Made with «مولّد البنرات»: the text is inside the picture, the app shows it whole (2:1). */
  designed?: boolean;
  /** In-app route, e.g. /products?feed=offers, /store/laura, /look/…, /product/<id>. */
  link: string | null;
  sortOrder: number;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  state: BannerState;
  /** Among the first 5 live banners actually shown on the home screen. */
  onHome: boolean;
  createdBy: string | null;
  updatedAt: string;
}

export interface BannerInput {
  title: string;
  subtitle?: string | null;
  cta?: string | null;
  imageUrl?: string | null;
  designed?: boolean;
  link?: string | null;
  isActive?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
}

export interface AdminLook {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  coverUrl: string | null;
  isActive: boolean;
  isFeatured: boolean;
  sortOrder: number;
  updatedAt: string;
  store: { id: string; name: string };
  /** From its pieces: نسائي / رجالي / أطفال / للجميع. */
  audience: Audience;
  itemsCount: number;
  visibleItems: number;
  totalPrice: number;
  visibleToCustomers: boolean;
  hiddenReason: string | null;
}

export interface AdminLookDetail extends AdminLook {
  items: { id: string; name: string; price: number; status: string; imageUrl: string | null; colorHex: string | null; stock: number }[];
}

export interface LookInput {
  storeId?: string;
  title: string;
  subtitle?: string | null;
  coverUrl?: string | null;
  isActive?: boolean;
  isFeatured?: boolean;
  productIds: string[];
}

export interface AdminReview {
  id: string;
  rating: number;
  body: string | null;
  hidden: boolean;
  createdAt: string;
  product: { id: string; name: string };
  storeName: string;
  customer: { name: string; phone: string | null };
}

/** «تنبيهات الطلبات» (GET /admin/alerts). */
export interface OrderAlerts {
  pending: { count: number; newestOrderNumber: number | null; newestAt: string | null };
  late: {
    count: number;
    minutes: number;
    items: { id: string; orderNumber: number; storeName: string; placedAt: string; waitingMinutes: number }[];
  };
  unassigned: { count: number; oldestAt: string | null } | null;
  autoCancelMinutes: number;
  /** «رنّة الطلب الجديد»: store teams only (null for Stylo staff). */
  ringing: RingingAlert | null;
}

export type RingStopAction = 'acknowledged' | 'silenced';
export interface RingingAlert {
  /** The ring lasts at most this long per order (server clock). */
  minutes: number;
  items: { id: string; orderNumber: number; placedAt: string; endsAt: string }[];
}

// ---------------------------------------------------------------- «إدارة العمليات»
export type OperationBucket = 'new' | 'preparing' | 'awaiting_driver' | 'delivering' | 'delivered' | 'cancelled';
export interface MapPoint {
  lat: number;
  lng: number;
  /** true = district/city centre, not an exact address. */
  approx: boolean;
}
export interface OperationsOrder {
  id: string;
  orderNumber: number;
  status: OrderStatus;
  bucket: OperationBucket;
  late: boolean;
  lateReason: string | null;
  minutes: number;
  placedAt: string;
  since: string;
  total: number;
  paymentMethod: string;
  itemsCount: number;
  store: { id: string; name: string; phone: string | null };
  customer: { name: string; phone: string | null };
  address: {
    city: string | null;
    district: string | null;
    street: string | null;
    landmark: string | null;
    /** Google Maps link to the customer's pin (map-picked addresses), else null. */
    mapsUrl: string | null;
  };
  location: MapPoint | null;
  driver: { id: string; name: string; seenAt: string | null; whatsappUrl: string | null } | null;
  /** Photos of the pieces (up to 3). */
  thumbs?: string[];
}
export interface OperationsDriver {
  id: string;
  name: string;
  phone: string | null;
  city: string;
  vehicle: Vehicle;
  status: DriverStatus;
  activeOrders: number;
  custody: number | null;
  location: { lat: number; lng: number; at: string; stale: boolean } | null;
}
export interface OperationsStore {
  id: string;
  name: string;
  district: string | null;
  phone: string | null;
  activeOrders: number;
  location: MapPoint | null;
}
export interface Operations {
  now: string;
  sla: { pendingMinutes: number; assignMinutes: number; deliveryMinutes: number; driverLocationStaleMinutes: number };
  counts: Record<OperationBucket, { count: number; late: number }>;
  orders: OperationsOrder[];
  drivers: OperationsDriver[];
  stores: OperationsStore[];
}
export interface LaunchResetPlan {
  plan: {
    orders: number;
    returns: number;
    payouts: number;
    settlements: number;
    reviews: number;
    carts: number;
    sharedCarts: number;
    customers: number;
    guests: number;
    sessions: number;
    messages: number;
    visitorEvents?: number;
    visitorDays?: number;
    demoStores: number;
    demoProducts: number;
    demoBanners: number;
    demoPeople: number;
    openCustody: number;
  };
  command: string;
  executed: false;
}

/** «كمّل اللوك» audience (migration 0024): pieces are never mixed across نسائي / رجالي / أطفال. */
export type Audience = 'women' | 'men' | 'kids' | 'unisex';

// ---------------------------------------------------------------- «التوصيل والعروض» (migration 0037)

export type DeliveryOfferKind = 'fixed' | 'percent' | 'free';
export type DeliveryOfferState = 'live' | 'scheduled' | 'expired' | 'stopped';

export interface DeliveryOffer {
  id: string;
  /** null = every store. */
  store: { id: string; name: string } | null;
  title: string;
  kind: DeliveryOfferKind;
  /** fixed: the fee in dirhams; percent: % off; free: 0. */
  value: number;
  minSubtotal: number | null;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  state: DeliveryOfferState;
  exampleFee: number | null;
  ordersCount: number;
  discountTotal: number;
  createdBy: string | null;
  updatedAt: string;
}

export interface DeliveryOfferInput {
  storeId: string | null;
  title: string;
  kind: DeliveryOfferKind;
  value: number;
  minSubtotal: number | null;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
}

export interface DeliveryPricingData {
  cities: { city: string; maxFee: number | null }[];
  offers: DeliveryOffer[];
  stores: { id: string; name: string; city: string; deliveryFee: number; inServiceArea: boolean }[];
}

export interface MyDeliveryPricing {
  cap: number | null;
  offers: {
    id: string;
    title: string;
    kind: DeliveryOfferKind;
    value: number;
    minSubtotal: number | null;
    startsAt: string;
    endsAt: string;
    state: DeliveryOfferState;
    allStores: boolean;
  }[];
}

// ---------------------------------------------------------------- «الزوار والضغطات» (migration 0040)
export interface VisitorDay {
  day: string;
  visitors: number;
  newVisitors: number;
  sessions: number;
  pageViews: number;
  webVisitors: number;
  appVisitors: number;
  signedInVisitors: number;
  productViewers: number;
  productViews: number;
  storeViews: number;
  bannerViews: number;
  bannerClicks: number;
  cartAdders: number;
  addToCart: number;
  checkoutStarters: number;
  orders: number;
  peakHour: number | null;
}

export interface VisitorReport {
  range: { from: string; to: string; days: number };
  retentionDays: number;
  /** First day the lists cover (raw events are kept retentionDays); null = none. */
  listsFrom: string | null;
  summary: Omit<VisitorDay, 'day' | 'peakHour'> & {
    returningVisitors: number;
    uniqueVisitors: number | null;
    pagesPerSession: number | null;
    conversionRate: number | null;
    bannerCtr: number | null;
    peakHour: number | null;
  };
  funnel: { key: 'visited' | 'viewedProduct' | 'addedToCart' | 'startedCheckout' | 'ordered'; count: number; ofVisitors: number | null; ofPrevious: number | null }[];
  daily: VisitorDay[];
  hourly: number[];
  topProducts: { id: string; name: string; storeName: string; imageUrl: string | null; views: number; viewers: number; addToCart: number; sold: number; addRate: number | null }[];
  topStores: { id: string; name: string; visitors: number; storeViews: number; productViews: number; addToCart: number }[];
  topLooks: { id: string; title: string; views: number; visitors: number }[];
  topCategories: { slug: string; name: string; views: number }[];
  topSearches: { query: string; times: number; visitors: number }[];
  banners: { id: string; title: string; imageUrl: string | null; views: number; clicks: number; ctr: number | null }[];
  screens: { screen: string; views: number }[];
  sources: { source: string; visits: number }[];
  platforms: { platform: 'web' | 'ios' | 'android'; visitors: number }[];
}

export interface StoreVisitorReport {
  range: { from: string; to: string; days: number };
  store: { id: string; name: string };
  retentionDays: number;
  listsFrom: string | null;
  summary: { visitors: number; storeViews: number; productViews: number; addToCart: number; addRate: number | null };
  daily: { day: string; visitors: number; storeViews: number; productViews: number; addToCart: number }[];
  topProducts: { id: string; name: string; imageUrl: string | null; views: number; viewers: number; addToCart: number; sold: number }[];
}
