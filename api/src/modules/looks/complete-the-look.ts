import type { Ctx } from '../../lib/context.js';
import {
  AUDIENCE_LABEL,
  COMPLEMENTS,
  fitsAudience,
  kidsGroup,
  LOOK_AUDIENCE_SQL,
  slotOf,
  type Audience,
  type Slot,
} from '../../lib/audience.js';
import { getDeliveryArea, storeServed } from '../../lib/coverage.js';
import { getPieces, type LookPiece } from './pieces.js';

/**
 * «كمّل اللوك» on a product page.
 *
 * 1. Curated first: the other pieces of the looks this product is in (looks of the same audience).
 * 2. Smart fallback when that gives fewer than `FULL_SET` pieces: the best pieces of the SAME store
 *    (one store per cart) and the same audience that complete it — a garment gets shoes, a bag, a watch,
 *    accessories and another garment; shoes/bags get clothes; beauty gets beauty — best rated and best
 *    selling first, one per kind before a second one.
 * Never mixes audiences (رجال مع رجال، نساء مع نساء، أطفال مع أطفال; «للجميع» never in a kids' look)
 * nor kids' boys' / girls' / babies' pieces, and only pieces in stock.
 */
export interface CompleteTheLook {
  items: LookPiece[];
  /** look = only curated pieces · suggested = only the fallback · mixed = both · none = nothing to show. */
  source: 'look' | 'suggested' | 'mixed' | 'none';
  audience: Audience;
  audienceLabel: string;
  /** The curated look the first pieces come from («عرض اللوك كاملاً» / «أضف اللوك كاملاً»). */
  look: { id: string; slug: string; title: string } | null;
  /** Every piece comes from this store: one cart, one «توصيل مباشر». */
  store: { id: string; slug: string; name: string } | null;
}

const LIMIT = 8;
/** Below this many curated pieces, suggestions are added. */
const FULL_SET = 3;

type Candidate = { id: string; name: string; audience: Audience; sub: string | null; main: string | null };

function compatible(audience: Audience, product: { sub: string | null; name: string }, c: Candidate): boolean {
  if (!fitsAudience(audience, c.audience)) return false;
  if (audience === 'kids') {
    const mine = kidsGroup(product.sub, product.name);
    const theirs = kidsGroup(c.sub, c.name);
    if (mine && theirs && mine !== theirs) return false; // a boy's outfit with a girl's dress
  }
  return true;
}

export async function completeTheLook(ctx: Ctx, productId: string, limit = LIMIT): Promise<CompleteTheLook> {
  const empty = (audience: Audience = 'unisex'): CompleteTheLook => ({
    items: [],
    source: 'none',
    audience,
    audienceLabel: AUDIENCE_LABEL[audience],
    look: null,
    store: null,
  });

  const { rows: prod } = await ctx.db.query<{
    id: string;
    name: string;
    audience: Audience;
    store_id: string;
    store_slug: string;
    store_name: string;
    sub: string | null;
    main: string | null;
  }>(
    `SELECT p.id, p.name_ar AS name, p.audience, s.id AS store_id, s.slug AS store_slug, s.name_ar AS store_name,
            CASE WHEN c.parent_id IS NULL THEN NULL ELSE c.slug END AS sub, COALESCE(pc.slug, c.slug) AS main
       FROM products p
       JOIN stores s ON s.id = p.store_id AND s.status = 'active' AND ${storeServed()}
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN categories pc ON pc.id = c.parent_id
      WHERE p.id = $1 AND p.status = 'active'`,
    [productId],
  );
  const product = prod[0];
  if (!product) return empty();

  // Looks this product is in (same store by construction), with each look's audience.
  const { rows: looks } = await ctx.db.query<{ id: string; slug: string; title_ar: string; audience: Audience }>(
    `SELECT l.id, l.slug, l.title_ar, ${LOOK_AUDIENCE_SQL} AS audience
       FROM look_items mine
       JOIN looks l ON l.id = mine.look_id AND l.is_active
      WHERE mine.product_id = $1
      ORDER BY l.is_featured DESC, l.sort_order, l.created_at DESC`,
    [productId],
  );

  // The audience to complete: the product's own; for a «للجميع» piece, its look's, else the store's.
  let audience = product.audience;
  if (audience === 'unisex' && slotOf(product.main) !== 'beauty') {
    audience = looks.find((l) => l.audience !== 'unisex')?.audience ?? audience;
    if (audience === 'unisex') {
      const { rows } = await ctx.db.query<{ audience: Audience }>(
        `SELECT audience FROM products WHERE store_id = $1 AND status = 'active' AND audience IN ('women', 'men')
          GROUP BY audience ORDER BY count(*) DESC LIMIT 1`,
        [product.store_id],
      );
      audience = rows[0]?.audience ?? 'unisex';
    }
  }

  // 1. Curated pieces.
  const usableLooks = looks.filter((l) => fitsAudience(audience, l.audience) || l.audience === audience);
  const chosen: string[] = [];
  let look: CompleteTheLook['look'] = null;
  if (usableLooks.length > 0) {
    const { rows } = await ctx.db.query<Candidate & { look_id: string }>(
      `SELECT li.look_id, p.id, p.name_ar AS name, p.audience,
              CASE WHEN c.parent_id IS NULL THEN NULL ELSE c.slug END AS sub, COALESCE(pc.slug, c.slug) AS main
         FROM look_items li
         JOIN products p ON p.id = li.product_id AND p.status = 'active'
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN categories pc ON pc.id = c.parent_id
        WHERE li.look_id = ANY($1::uuid[]) AND li.product_id <> $2
          AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.stock_qty > 0)
        ORDER BY array_position($1::uuid[], li.look_id), li.position`,
      [usableLooks.map((l) => l.id), productId],
    );
    for (const r of rows) {
      if (chosen.length >= limit) break;
      if (chosen.includes(r.id) || !compatible(audience, product, r)) continue;
      chosen.push(r.id);
      if (!look) {
        const l = usableLooks.find((x) => x.id === r.look_id)!;
        look = { id: l.id, slug: l.slug, title: l.title_ar };
      }
    }
  }
  const curatedCount = chosen.length;

  // 2. Smart fallback from the same store.
  if (curatedCount < FULL_SET) {
    const { rows } = await ctx.db.query<Candidate>(
      `SELECT p.id, p.name_ar AS name, p.audience,
              CASE WHEN c.parent_id IS NULL THEN NULL ELSE c.slug END AS sub, COALESCE(pc.slug, c.slug) AS main
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN categories pc ON pc.id = c.parent_id
        WHERE p.store_id = $1 AND p.status = 'active' AND p.id <> ALL($2::uuid[])
          AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.stock_qty > 0)
        ORDER BY p.rating_avg * LEAST(p.rating_count, 20) DESC, p.sold_count DESC, p.created_at DESC
        LIMIT 300`,
      [product.store_id, [productId, ...chosen]],
    );
    const wanted = COMPLEMENTS[slotOf(product.main)];
    const bySlot = new Map<Slot, Candidate[]>();
    for (const c of rows) {
      if (!compatible(audience, product, c)) continue;
      if (product.sub && c.sub === product.sub) continue; // not a second dress for a dress
      if (!product.sub && c.main === product.main) continue;
      const slot = slotOf(c.main);
      if (!wanted.includes(slot)) continue;
      bySlot.set(slot, [...(bySlot.get(slot) ?? []), c]);
    }
    // Round-robin over the wanted kinds: the best of each kind first (a new sub-category each time).
    const usedSubs = new Set<string>();
    const room = Math.min(limit, Math.max(FULL_SET + 3, curatedCount)) - curatedCount;
    let added = 0;
    for (let round = 0; added < room && round < 4; round++) {
      let progress = false;
      for (const slot of wanted) {
        if (added >= room) break;
        const list = bySlot.get(slot) ?? [];
        const i = list.findIndex((c) => !c.sub || !usedSubs.has(c.sub) || round > 0);
        if (i < 0) continue;
        const [c] = list.splice(i, 1);
        if (!c) continue;
        chosen.push(c.id);
        if (c.sub) usedSubs.add(c.sub);
        added++;
        progress = true;
      }
      if (!progress) break;
    }
  }

  const items = await getPieces(ctx, chosen, await getDeliveryArea(ctx));
  if (items.length === 0) return empty(audience);
  const suggested = items.length - Math.min(curatedCount, items.length);
  return {
    items,
    source: curatedCount === 0 ? 'suggested' : suggested > 0 ? 'mixed' : 'look',
    audience,
    audienceLabel: AUDIENCE_LABEL[audience],
    look,
    store: { id: product.store_id, slug: product.store_slug, name: product.store_name },
  };
}
