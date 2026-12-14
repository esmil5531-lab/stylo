import type { Ctx } from '../../lib/context.js';
import { mediaVariant } from '../../lib/media.js';
import { dayOffset, estimateArrival } from '../delivery/delivery.js';
import { storeServed, type DeliveryArea } from '../../lib/coverage.js';
import { deliveryDeal, deliveryPricingSql, readDeliveryPricing, type DeliveryDeal } from '../delivery/pricing.js';

/**
 * Shared SELECT for product cards. $1 must be the current user id (or NULL).
 * Callers append `AND …`, ORDER BY, LIMIT. Aliases: p = products, s = stores, c = the product's
 * category, pc = its main category (NULL when c is already a main category).
 */
export const PRODUCT_SUMMARY_SELECT = `
  SELECT p.id, p.name_ar, p.brand, p.base_price, p.compare_at_price, p.currency,
         p.rating_avg, p.rating_count, p.sold_count, p.created_at,
         (SELECT url FROM product_images i WHERE i.product_id = p.id ORDER BY i.sort_order LIMIT 1) AS image_url,
         (SELECT color_hex FROM product_variants v WHERE v.product_id = p.id ORDER BY v.position, v.sku LIMIT 1) AS color_hex,
         (SELECT COALESCE(SUM(stock_qty), 0) FROM product_variants v WHERE v.product_id = p.id) AS stock_total,
         s.id AS store_id, s.slug AS store_slug, s.name_ar AS store_name, s.city AS store_city, s.prep_hours, s.delivery_fee,
         ${deliveryPricingSql('s')},
         COALESCE(pc.slug, c.slug) AS category_slug, COALESCE(c.icon, pc.icon) AS category_icon,
         EXISTS (SELECT 1 FROM wishlist_items w WHERE w.user_id = $1::uuid AND w.product_id = p.id) AS is_wishlisted
    FROM products p
    JOIN stores s ON s.id = p.store_id AND s.status = 'active' AND ${storeServed()}
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN categories pc ON pc.id = c.parent_id
   WHERE p.status = 'active'`;

export interface ProductSummary {
  id: string;
  name: string;
  brand: string | null;
  price: number;
  compareAtPrice: number | null;
  /** Whole-percent discount when compareAtPrice > price («عروض»), else null. */
  discountPercent: number | null;
  currency: string;
  rating: number;
  ratingCount: number;
  imageUrl: string | null;
  colorHex: string | null;
  /** Slug of the product's main category (نساء، حقائب…), for the placeholder tile. */
  category: string | null;
  /** Icon of its category (MaterialCommunityIcons name) for the placeholder tile. */
  categoryIcon: string | null;
  inStock: boolean;
  isWishlisted: boolean;
  store: { id: string; slug: string; name: string; city: string };
  /** «يصلك اليوم/غداً» to the customer's city; null when it cannot be delivered there (coverage). */
  delivery: {
    arrivesAt: string;
    dayOffset: number;
    /** «توصيل مجاني» / «توصيل بـ X» while a cap or live delivery offer lowers the fee (0037). */
    deal: DeliveryDeal | null;
  } | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapProductSummary(r: any, ctx: Ctx, area: DeliveryArea): ProductSummary {
  const deliverable = area.served && r.store_city === area.city;
  const at = estimateArrival(ctx.now, r.prep_hours, r.store_city, area.city, ctx.config.delivery);
  return {
    id: r.id,
    name: r.name_ar,
    brand: r.brand,
    price: r.base_price,
    compareAtPrice: r.compare_at_price,
    discountPercent:
      r.compare_at_price && r.compare_at_price > r.base_price
        ? Math.round((1 - r.base_price / r.compare_at_price) * 100)
        : null,
    currency: r.currency,
    rating: r.rating_avg,
    ratingCount: r.rating_count,
    // Cards are ~half the screen wide: the 800 px size (uploaded photos; external links unchanged).
    imageUrl: mediaVariant(r.image_url as string | null, 800),
    colorHex: r.color_hex,
    category: r.category_slug,
    categoryIcon: r.category_icon ?? null,
    inStock: r.stock_total > 0,
    isWishlisted: r.is_wishlisted,
    store: { id: r.store_id, slug: r.store_slug, name: r.store_name, city: r.store_city },
    delivery: deliverable
      ? {
          arrivesAt: at.toISOString(),
          dayOffset: dayOffset(ctx.now, at),
          deal: deliveryDeal(Number(r.delivery_fee), readDeliveryPricing(r)),
        }
      : null,
  };
}
