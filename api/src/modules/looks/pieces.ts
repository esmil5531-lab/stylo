import type { Ctx } from '../../lib/context.js';
import type { Audience } from '../../lib/audience.js';
import type { DeliveryArea } from '../../lib/coverage.js';
import { getProductsByIds } from '../catalog/catalog.service.js';
import type { ProductSummary } from '../catalog/product-summary.js';

/** One size/colour of a look piece that is in stock (the app's size chips). */
export interface PieceOption {
  variantId: string;
  size: string | null;
  colorName: string | null;
  colorHex: string | null;
  price: number;
  stock: number;
}

/** A product card + its audience + what can be added right away from «كمّل اللوك». */
export interface LookPiece extends ProductSummary {
  audience: Audience;
  options: PieceOption[];
}

/** Product cards for `ids` (same order) with their audience and sizes in stock. */
export async function getPieces(ctx: Ctx, ids: string[], area?: DeliveryArea): Promise<LookPiece[]> {
  if (ids.length === 0) return [];
  const [cards, extra] = await Promise.all([
    getProductsByIds(ctx, ids, area),
    ctx.db.query<{
      product_id: string;
      audience: Audience;
      variant_id: string | null;
      size: string | null;
      color_name_ar: string | null;
      color_hex: string | null;
      price: number | null;
      stock_qty: number | null;
    }>(
      `SELECT p.id AS product_id, p.audience, v.id AS variant_id, v.size, v.color_name_ar, v.color_hex,
              COALESCE(v.price, p.base_price) AS price, v.stock_qty
         FROM products p
         LEFT JOIN product_variants v ON v.product_id = p.id AND v.stock_qty > 0
        WHERE p.id = ANY($1::uuid[])
        ORDER BY p.id, v.position, v.sku`,
      [ids],
    ),
  ]);
  const audience = new Map<string, Audience>();
  const options = new Map<string, PieceOption[]>();
  for (const r of extra.rows) {
    audience.set(r.product_id, r.audience);
    const list = options.get(r.product_id) ?? [];
    if (r.variant_id) {
      list.push({
        variantId: r.variant_id,
        size: r.size,
        colorName: r.color_name_ar,
        colorHex: r.color_hex,
        price: Number(r.price),
        stock: Number(r.stock_qty),
      });
    }
    options.set(r.product_id, list);
  }
  return cards.map((c) => ({ ...c, audience: audience.get(c.id) ?? 'unisex', options: options.get(c.id) ?? [] }));
}
