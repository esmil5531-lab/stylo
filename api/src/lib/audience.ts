/**
 * «كمّل اللوك» by audience (migration 0024): men's pieces go with men's, women's with women's, kids'
 * with kids'. «للجميع» (unisex: sunglasses, backpacks, perfume…) completes a men's or women's look but
 * never a kids' one (an adult's sneakers are not a child's).
 */
export const AUDIENCES = ['women', 'men', 'kids', 'unisex'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const AUDIENCE_LABEL: Record<Audience, string> = {
  women: 'نسائي',
  men: 'رجالي',
  kids: 'أطفال',
  unisex: 'للجميع',
};

/** Can a piece of `piece` audience be shown/added in a look for `look`? */
export function fitsAudience(look: Audience, piece: Audience): boolean {
  if (look === 'kids') return piece === 'kids';
  if (look === 'unisex') return piece === 'unisex';
  return piece === look || piece === 'unisex';
}

/** SQL form of `fitsAudience` (`lookExpr`, `pieceExpr` = audience-valued SQL expressions). */
export function fitsAudienceSql(lookExpr: string, pieceExpr: string): string {
  return `(CASE ${lookExpr} WHEN 'kids' THEN ${pieceExpr} = 'kids' WHEN 'unisex' THEN ${pieceExpr} = 'unisex'
          ELSE ${pieceExpr} IN (${lookExpr}, 'unisex') END)`;
}

/**
 * A look's audience from its pieces' audiences: the most common one other than «للجميع»
 * (ties: kids, then women, then men); unisex when every piece is unisex.
 */
export function lookAudience(pieces: Audience[]): Audience {
  const counts = new Map<Audience, number>();
  for (const a of pieces) if (a !== 'unisex') counts.set(a, (counts.get(a) ?? 0) + 1);
  let best: Audience = 'unisex';
  let n = 0;
  for (const a of ['kids', 'women', 'men'] as const) {
    const c = counts.get(a) ?? 0;
    if (c > n) [best, n] = [a, c];
  }
  return best;
}

/**
 * The same rule in SQL for a look `l` (look_items li ⋈ products p): used to filter looks by audience
 * and to keep only the pieces that fit when a look is shown or added to the cart.
 */
export const LOOK_AUDIENCE_SQL = `(
  SELECT COALESCE((
    SELECT p2.audience FROM look_items li2 JOIN products p2 ON p2.id = li2.product_id AND p2.status = 'active'
     WHERE li2.look_id = l.id AND p2.audience <> 'unisex'
     GROUP BY p2.audience
     ORDER BY count(*) DESC, CASE p2.audience WHEN 'kids' THEN 0 WHEN 'women' THEN 1 ELSE 2 END
     LIMIT 1), 'unisex'::audience))`;

/**
 * Kids' pieces are also boys', girls' or babies': from the sub-category (أولاد / بنات / مواليد) or the
 * name (ولادي / بناتي / مواليد). Two pieces of different groups are never put together; a neutral kids'
 * piece (sneakers, a school backpack) goes with any.
 */
export type KidsGroup = 'boys' | 'girls' | 'baby';

export function kidsGroup(sub: string | null, name: string | null): KidsGroup | null {
  if (sub === 'kids-boys') return 'boys';
  if (sub === 'kids-girls') return 'girls';
  if (sub === 'kids-baby') return 'baby';
  const n = name ?? '';
  if (/(مواليد|بيبي|رضيع)/.test(n)) return 'baby';
  if (/(بناتي|للبنات|بنات)/.test(n)) return 'girls';
  if (/(ولادي|للأولاد|أولاد|اولاد)/.test(n)) return 'boys';
  return null;
}

/** What a piece is in an outfit, from its main category. */
export type Slot = 'clothing' | 'shoes' | 'bags' | 'accessories' | 'watches' | 'beauty' | 'other';

export function slotOf(mainCategory: string | null): Slot {
  switch (mainCategory) {
    case 'women':
    case 'men':
    case 'kids':
      return 'clothing';
    case 'shoes':
    case 'bags':
    case 'accessories':
    case 'watches':
      return mainCategory;
    case 'makeup':
    case 'skincare':
    case 'haircare':
    case 'care':
      return 'beauty';
    default:
      return 'other';
  }
}

/**
 * Which slots complete a piece, most important first: clothes get shoes, a bag, a watch and
 * accessories (and another garment, e.g. trousers for a shirt); shoes and bags get clothes; beauty
 * stays with beauty (a routine, not an outfit).
 */
export const COMPLEMENTS: Record<Slot, Slot[]> = {
  clothing: ['clothing', 'shoes', 'bags', 'watches', 'accessories'],
  shoes: ['clothing', 'bags', 'accessories', 'watches'],
  bags: ['clothing', 'shoes', 'accessories', 'watches'],
  accessories: ['clothing', 'bags', 'shoes', 'watches'],
  watches: ['clothing', 'shoes', 'bags', 'accessories'],
  beauty: ['beauty'],
  other: ['clothing', 'shoes', 'bags', 'accessories', 'watches'],
};
