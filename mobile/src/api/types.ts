// Response shapes of the Stylo API (api/src/modules/*). Money is always in minor units (LYD dirhams).

/** Home tabs: لأجلك · ترند · عروض · قريب منك (`new` is used by banner links). */
export type Feed = 'for_you' | 'trending' | 'offers' | 'nearby' | 'new';
/** أسرع توصيل · توصيل عادي */
export type DeliveryMode = 'fastest' | 'standard';

export interface StoreRef {
  id: string;
  slug: string;
  name: string;
  city: string;
}

export interface ProductSummary {
  id: string;
  name: string;
  brand: string | null;
  price: number;
  compareAtPrice: number | null;
  /** Whole-percent discount for «عروض», else null. */
  discountPercent: number | null;
  currency: string;
  rating: number;
  ratingCount: number;
  imageUrl: string | null;
  colorHex: string | null;
  category: string | null;
  /** Icon of the product's category (from «الأقسام» in the back office). */
  categoryIcon?: string | null;
  inStock: boolean;
  isWishlisted: boolean;
  store: StoreRef;
  /** null when the customer's address is outside the delivery area (Tripoli only at launch). */
  delivery: { arrivesAt: string; dayOffset: number; deal?: DeliveryDeal | null } | null;
}

/** «توصيل مجاني» / «توصيل بـ X» while Stylo's cap or a delivery offer lowers the fee (0037). */
export interface DeliveryDeal {
  fee: number;
  baseFee: number;
  title: string | null;
  /** The offer needs a cart of at least this (dirhams): «فوق X». */
  minSubtotal: number | null;
  endsAt: string | null;
}

export interface Variant {
  id: string;
  sku: string;
  size: string | null;
  colorName: string | null;
  colorHex: string | null;
  price: number;
  stock: number;
}

export interface ProductDetail extends ProductSummary {
  description: string | null;
  /** Why it cannot be delivered to her address (outside the delivery area); null when it can. */
  coverageNote: string | null;
  /** Every photo (store order); `colorName` = the colour a photo shows, when tagged. */
  images: { url: string; alt: string | null; colorName?: string | null }[];
  variants: Variant[];
}

export interface Store {
  id: string;
  slug: string;
  name: string;
  nameEn: string | null;
  description: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  logoText: string;
  brandColor: string | null;
  city: string;
  prepHours: number;
  deliveryFee: number;
  /** Best delivery price while a cap / delivery offer lowers the fee, else null (older servers: absent). */
  deliveryDeal?: DeliveryDeal | null;
  rating: number;
  ratingCount: number;
  isFeatured: boolean;
}

export interface StoreDetail extends Store {
  products: ProductSummary[];
}

/** «كمّل اللوك» audience (migration 0024): pieces are never mixed across نسائي / رجالي / أطفال. */
export type Audience = 'women' | 'men' | 'kids' | 'unisex';

/** A size/colour of a look piece that is in stock (the size chips of «كمّل اللوك»). */
export interface PieceOption {
  variantId: string;
  size: string | null;
  colorName: string | null;
  colorHex: string | null;
  price: number;
  stock: number;
}

/** A look piece: a product card + its audience + what can be added right away. */
export interface LookPiece extends ProductSummary {
  audience: Audience;
  options: PieceOption[];
}

export interface Look {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  coverUrl: string | null;
  audience: Audience;
  audienceLabel: string;
  /** Looks are curated per store, so a whole look fits one cart. */
  store: { id: string; slug: string; name: string; logoText: string; logoUrl?: string | null; brandColor: string | null };
  items: LookPiece[];
  totalPrice: number;
}

/** GET /products/:id/complete-the-look — curated look pieces, else the store's best matching pieces. */
export interface CompleteTheLook {
  items: LookPiece[];
  source: 'look' | 'suggested' | 'mixed' | 'none';
  audience: Audience;
  audienceLabel: string;
  look: { id: string; slug: string; title: string } | null;
  store: { id: string; slug: string; name: string } | null;
}

export interface Banner {
  id: string;
  title: string;
  subtitle: string | null;
  cta: string | null;
  imageUrl: string | null;
  /** Made with «مولّد البنرات»: the text is in the picture — show it whole, nothing drawn on top. */
  designed?: boolean;
  link: string | null;
}

export interface Home {
  banners: Banner[];
  featuredLook: Look | null;
  /** «كمّل اللوك» on home per audience (up to 3 each). */
  looks?: { women: Look[]; men: Look[]; kids: Look[] };
  featuredStores: Store[];
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  parentId: string | null;
  /** MaterialCommunityIcons name chosen in the back office. */
  icon: string | null;
  /** Tile tint (#RRGGBB). */
  color: string | null;
  imageUrl: string | null;
  /** Visible products here and, for a main category, in its sub-categories. */
  productCount: number;
  /** Stores selling in it (shown on the «الأقسام» cards). */
  storeCount: number;
  children: Category[];
}

export interface DeliveryOption {
  mode: DeliveryMode;
  /** What the customer pays (after the cap and the best delivery offer). */
  fee: number;
  arrivesAt: string;
  dayOffset: number;
  /** The store's own fee (shown struck through when `fee` is lower). Absent on older servers. */
  baseFee?: number;
  capped?: boolean;
  offer?: { id: string; title: string; endsAt: string; minSubtotal: number | null } | null;
  /** A cheaper offer still out of reach: «أضف X لتحصل على …». */
  nextOffer?: { title: string; remaining: number; fee: number } | null;
}

export interface CartStore {
  id: string;
  slug: string;
  name: string;
  logoText: string;
  /** «شعار المتجر»; null/absent = the written name. */
  logoUrl?: string | null;
  brandColor: string | null;
  city: string;
}

export interface CartItem {
  variantId: string;
  productId: string;
  name: string;
  imageUrl: string | null;
  colorHex: string | null;
  colorName: string | null;
  size: string | null;
  category: string | null;
  /** Icon of the product's category (from «الأقسام» in the back office). */
  categoryIcon?: string | null;
  sku: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  stock: number;
  issue: 'unavailable' | 'insufficient_stock' | null;
}

/** A cart always belongs to ONE store (null when empty). */
export interface Cart {
  store: CartStore | null;
  items: CartItem[];
  itemsCount: number;
  subtotal: number;
  currency: string;
  /** «توصيل مباشر»: the one delivery (the store's fee); null when empty. */
  delivery: DeliveryOption | null;
  /** subtotal + delivery fee; null when empty. */
  total: number | null;
  hasIssues: boolean;
  /** Outside the delivery area / store in another city: the message, and «إتمام الطلب» is blocked. */
  coverage: { code: 'outside_coverage' | 'store_other_city'; message: string; servedCities: string[] } | null;
}

/** `details` of a 409 `cart_store_conflict`. */
export interface StoreConflict {
  currentStore: { id: string; slug: string; name: string };
  requestedStore: { id: string; slug: string; name: string };
  itemsCount: number;
}

export interface SharedCart {
  token: string;
  sharedBy: string;
  createdAt: string;
  expiresAt: string;
  cart: Cart;
}

export interface ShareResult {
  token: string;
  url: string;
  expiresAt: string;
}

export type OrderStatusValue = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';

export interface OrderSummary {
  id: string;
  orderNumber: number;
  checkoutId: string;
  status: OrderStatusValue;
  paymentStatus: string;
  currency: string;
  subtotal: number;
  shippingFee: number;
  discount: number;
  total: number;
  /** 'unified' only on orders placed before single-store carts. */
  deliveryMode: DeliveryMode | 'unified';
  estimatedDeliveryAt: string | null;
  placedAt: string;
  trackingNumber: string | null;
  cancelReason: string | null;
  /** A Stylo driver is assigned (name/phone come only once the order is on its way). */
  driverAssigned?: boolean;
  /** The driver bringing the order: name + direct phone, only while on its way. */
  driver?: { name: string; phone: string | null } | null;
  /** Photos of the pieces (up to 4) for the orders list. */
  thumbs?: string[];
  itemsCount: number;
  store: { id: string; slug: string; name: string; logoText: string; logoUrl?: string | null; brandColor: string | null };
}

export interface OrderDetail extends OrderSummary {
  shippingAddress: {
    recipient_name: string;
    city: string;
    district?: string | null;
    street?: string | null;
    building?: string | null;
    landmark?: string | null;
    phone: string;
  };
  items: {
    id: string;
    productId: string | null;
    name: string;
    sku: string;
    size: string | null;
    colorName: string | null;
    colorHex: string | null;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    /** Photo of the ordered colour, else the main photo (800 px); null without photos. */
    imageUrl?: string | null;
  }[];
  /** Simple route map: store and address placed by district (approximate, never live tracking). */
  route?: {
    store: { lat: number; lng: number; district: string | null };
    home: { lat: number; lng: number; district: string | null };
  } | null;
  history: { from: OrderStatusValue | null; to: OrderStatusValue; note: string | null; at: string }[];
  /** Pieces returned after delivery, recorded by Stylo, with the refunded amount. */
  returns?: { number: number; refund: number; at: string; items: { name: string; quantity: number }[] }[];
}

export interface CheckoutResult {
  id: string;
  orderNumber: number;
  store: CartStore;
  deliveryMode: DeliveryMode;
  currency: string;
  subtotal: number;
  deliveryFee: number;
  total: number;
  estimatedDeliveryAt: string;
}

export interface Address {
  id: string;
  label: string | null;
  recipientName: string;
  phone: string;
  city: string;
  district: string | null;
  /** Written street (older addresses); null for addresses picked on the map. */
  street: string | null;
  building: string | null;
  landmark: string | null;
  /** The pin on the map (migration 0031); null for older written-only addresses. */
  location: LatLng | null;
  /** One tap → Google Maps at the pin. */
  mapsUrl: string | null;
  isDefault: boolean;
}

export interface LatLng {
  lat: number;
  lng: number;
}

/** «عنوان جديد»: the pin sets the city (Tripoli) and the neighbourhood on the server. */
export interface AddressInput {
  label: string | null;
  recipientName: string;
  phone: string;
  location: LatLng;
  landmark: string | null;
  isDefault?: boolean;
}

/** POST /me/addresses/locate: the pin in a pasted Google Maps link. */
export interface LocatedPin {
  location: LatLng;
  inArea: boolean;
  district: string | null;
}

export interface Me {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  role: string;
  defaultAddress: Address | null;
  addressesCount: number;
  /** Staff, store team or driver without a password yet («عيّن كلمة المرور»). */
  passwordSetupRequired?: boolean;
}

export interface List<T> {
  items: T[];
}

// ---------------------------------------------------------------- driver mode (/v1/driver)
// Drivers never receive commission or store dues — only what to collect.

export type DriverStatus = 'available' | 'busy' | 'offline';

export interface DriverHome {
  driver: { id: string; name: string; phone: string | null; city: string; vehicle: string; status: DriverStatus };
  custody: { ordersCount: number; amount: number; since: string | null };
  today: { delivered: number; active: number };
  /** Cash-on-delivery orders assigned and not delivered yet: what the driver will collect. */
  toCollect: { ordersCount: number; amount: number };
  lastSettlement: { at: string; amountReceived: number; receivedBy: string } | null;
  /** «مستحق عليك»: custody shortfalls not repaid yet (dirhams; 0 = nothing owed). */
  debt?: { owed: number };
}

/** A piece of a driver's order, with the photo of the ordered colour (else the main photo). */
export interface DriverOrderItem {
  name: string;
  size: string | null;
  color: string | null;
  quantity: number;
  imageUrl?: string | null;
  imageFullUrl?: string | null;
}

export interface DriverOrder {
  id: string;
  /** «شاهد الطلب»: already reported to dispatch as seen on this screen. */
  seen: boolean;
  orderNumber: number;
  status: OrderStatusValue;
  statusLabel: string;
  deliveryMode: 'fastest' | 'standard' | 'unified';
  isExpress: boolean;
  paymentMethod: 'cod' | 'online';
  amountToCollect: number;
  cashCollectedAt: string | null;
  placedAt: string;
  estimatedDeliveryAt: string | null;
  pickup: {
    storeName: string;
    phone: string | null;
    city: string;
    district: string | null;
    address: string | null;
    /** Exact pin set by Stylo (null = open the written address). */
    lat?: number | null;
    lng?: number | null;
    /** The store's own Google Maps link, opened as is when there is no exact pin. */
    mapsLink?: string | null;
  };
  dropoff: {
    name: string;
    phone: string | null;
    city: string | null;
    district: string | null;
    street: string | null;
    building: string | null;
    landmark: string | null;
    /** The customer's pin (map-picked addresses) and its Google Maps link; null otherwise. */
    lat: number | null;
    lng: number | null;
    mapsUrl: string | null;
  };
  items: DriverOrderItem[];
  canPickUp: boolean;
  canDeliver: boolean;
  /** «تعذّر التسليم» possible (parcel with the driver). */
  canFail: boolean;
  /** Failed delivery reason (for «أعِد إلى المتجر»). */
  failure: string | null;
}

export type DeliveryFailure = 'no_answer' | 'refused' | 'wrong_address' | 'postponed';

export interface DriverOrders {
  active: DriverOrder[];
  deliveredToday: DriverOrder[];
  /** Failed today: the pieces go back to the store. */
  returnToStore: DriverOrder[];
}

export interface NotificationItem {
  id: string;
  orderId: string;
  orderNumber: number;
  storeName: string;
  status: OrderStatusValue;
  /** Cancellation reason (only for cancelled). */
  note: string | null;
  at: string;
}

export interface Review {
  id: string;
  rating: number;
  body: string | null;
  author: string;
  createdAt: string;
  edited: boolean;
}

export interface ReviewSummary {
  count: number;
  average: number;
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
}

/** «تقييمات المتجر»: every visible review of the store's products. */
export interface StoreReviews {
  items: (Review & { product: { id: string; name: string } })[];
  summary: ReviewSummary;
}

export interface ProductReviews {
  items: Review[];
  summary: ReviewSummary;
  /** Signed-in customer only. */
  mine: { rating: number; body: string | null; hidden: boolean } | null;
  /** She received this product (delivered order) and may rate it. */
  canReview: boolean;
}
