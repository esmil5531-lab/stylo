import { mediaVariant } from '../../lib/media.js';
import type { Ctx } from '../../lib/context.js';
import { notFound } from '../../lib/errors.js';
import { AUDIENCE_LABEL, fitsAudienceSql, LOOK_AUDIENCE_SQL, type Audience } from '../../lib/audience.js';
import { getDeliveryArea, storeServed, type DeliveryArea } from '../../lib/coverage.js';
import { getPieces, type LookPiece } from './pieces.js';

/** A curated outfit ("كمّل اللوك"). Every look belongs to one store (migration 0003). */
export interface Look {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  coverUrl: string | null;
  /** From its pieces: نسائي / رجالي / أطفال / للجميع (migration 0024). */
  audience: Audience;
  audienceLabel: string;
  store: { id: string; slug: string; name: string; logoText: string; logoUrl: string | null; brandColor: string | null };
  /** Only the pieces on sale that fit the look's audience, each with its sizes in stock. */
  items: LookPiece[];
  /** Sum of item prices (dirhams). */
  totalPrice: number;
}

const LOOK_SELECT = `
  SELECT l.id, l.slug, l.title_ar, l.subtitle_ar, l.cover_url, la.audience,
         s.id AS store_id, s.slug AS store_slug, s.name_ar AS store_name, s.logo_text, s.logo_url, s.brand_color,
         array_agg(li.product_id ORDER BY li.position) AS product_ids
    FROM looks l
    CROSS JOIN LATERAL (SELECT ${LOOK_AUDIENCE_SQL} AS audience) la
    JOIN stores s ON s.id = l.store_id AND s.status = 'active' AND ${storeServed()}
    JOIN look_items li ON li.look_id = l.id
    JOIN products p ON p.id = li.product_id AND p.status = 'active' AND ${fitsAudienceSql('la.audience', 'p.audience')}`;

/** A look is shown only while at least two of its pieces are on sale (archived products drop out). */
const MIN_VISIBLE_ITEMS = 2;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function toLook(ctx: Ctx, r: any, area: DeliveryArea): Promise<Look> {
  const items = await getPieces(ctx, r.product_ids as string[], area);
  const audience = r.audience as Audience;
  return {
    id: r.id,
    slug: r.slug,
    title: r.title_ar,
    subtitle: r.subtitle_ar,
    coverUrl: mediaVariant(r.cover_url as string | null, 800),
    audience,
    audienceLabel: AUDIENCE_LABEL[audience],
    store: {
      id: r.store_id,
      slug: r.store_slug,
      name: r.store_name,
      logoText: r.logo_text ?? r.store_name,
      logoUrl: mediaVariant(r.logo_url ?? null, 320),
      brandColor: r.brand_color,
    },
    items,
    totalPrice: items.reduce((s, p) => s + p.price, 0),
  };
}

export async function listLooks(
  ctx: Ctx,
  opts: { featured?: boolean; store?: string; audience?: Audience; limit: number },
): Promise<Look[]> {
  const params: unknown[] = [opts.limit];
  const filters = ['l.is_active'];
  if (opts.featured) filters.push('l.is_featured');
  if (opts.store) filters.push(`s.slug = $${params.push(opts.store)}`);
  if (opts.audience) filters.push(`la.audience = $${params.push(opts.audience)}::audience`);
  const { rows } = await ctx.db.query(
    `${LOOK_SELECT}
      WHERE ${filters.join(' AND ')}
      GROUP BY l.id, s.id, la.audience
      HAVING count(*) >= ${MIN_VISIBLE_ITEMS}
      ORDER BY l.is_featured DESC, l.sort_order, l.created_at DESC
      LIMIT $1`,
    params,
  );
  const area = await getDeliveryArea(ctx);
  return Promise.all(rows.map((r) => toLook(ctx, r, area)));
}

/**
 * Home «كمّل اللوك»: up to `perAudience` looks for each of نساء / رجال / أطفال (featured first),
 * so the home screen can switch between them without mixing.
 */
export async function looksByAudience(ctx: Ctx, perAudience = 3): Promise<Record<'women' | 'men' | 'kids', Look[]>> {
  const [women, men, kids] = await Promise.all(
    (['women', 'men', 'kids'] as const).map((audience) => listLooks(ctx, { audience, limit: perAudience })),
  );
  return { women: women!, men: men!, kids: kids! };
}

export async function getLook(ctx: Ctx, idOrSlug: string): Promise<Look> {
  const { rows } = await ctx.db.query(
    `${LOOK_SELECT} WHERE l.is_active AND (l.id::text = $1 OR l.slug = $1) GROUP BY l.id, s.id, la.audience
      HAVING count(*) >= ${MIN_VISIBLE_ITEMS}`,
    [idOrSlug],
  );
  if (!rows[0]) throw notFound('اللوك');
  return toLook(ctx, rows[0], await getDeliveryArea(ctx));
}
