import { access, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import sharp from 'sharp';

import { loadConfig } from '../config.js';
import { createPool } from '../db.js';
import { createStorage, MEDIA_WIDTHS } from '../lib/media.js';

/**
 * Demo product photos for development (`npm run db:demo-images`, also run by `npm run db:seed`).
 *
 * Draws two pictures per product: a studio shot of the piece on an ivory set, then a close-up
 * on sand. They are flat illustrations, with no people (brand rule), no logos and no real brands,
 * coloured with the product's first variant colour. They are stored exactly like uploads (WebP
 * 320 / 800 / 1600 on the configured storage: local disk or Supabase Storage), under
 * product/demo/<slug>-<n>, so re-running reuses the files instead of piling up new ones. They are
 * not uploads, so they get no `media` row (that table logs what staff uploaded).
 *
 *   npm run db:demo-images            only products without photos
 *   npm run db:demo-images -- --force redraw every product (replaces their photo list)
 *
 * Refuses production: real stores upload real photos.
 */

type Kind =
  | 'dress' | 'gown' | 'abaya' | 'top' | 'shirt' | 'tee' | 'coat' | 'cardigan' | 'pants' | 'skirt'
  | 'kids' | 'tote' | 'clutch' | 'crossbody' | 'backpack' | 'wallet' | 'sneaker' | 'heel' | 'loafer'
  | 'flat' | 'sunglasses' | 'earrings' | 'necklace' | 'bracelet' | 'watch' | 'scarf' | 'perfume';

/** Product slug / category slug → the drawing. First match wins. */
const RULES: [RegExp, Kind][] = [
  [/gown|evening-dress/, 'gown'],
  [/abaya/, 'abaya'],
  [/kids/, 'kids'],
  [/dress/, 'dress'],
  [/cardigan/, 'cardigan'],
  [/coat|outerwear/, 'coat'],
  [/blouse|tops/, 'top'],
  [/tee/, 'tee'],
  [/shirt/, 'shirt'],
  [/skirt/, 'skirt'],
  [/pants|bottoms/, 'pants'],
  [/backpack/, 'backpack'],
  [/wallet/, 'wallet'],
  [/clutch|evening/, 'clutch'],
  [/crossbody/, 'crossbody'],
  [/bag|tote|handbags/, 'tote'],
  [/sneaker/, 'sneaker'],
  [/loafer|shoes-men/, 'loafer'],
  [/flat/, 'flat'],
  [/heel/, 'heel'],
  [/sunglass/, 'sunglasses'],
  [/earring/, 'earrings'],
  [/necklace|pearl/, 'necklace'],
  [/bracelet/, 'bracelet'],
  [/watch/, 'watch'],
  [/scarf/, 'scarf'],
  [/perfume|care/, 'perfume'],
];

export function kindOf(productSlug: string, categorySlug: string | null): Kind {
  for (const [re, kind] of RULES) if (re.test(productSlug)) return kind;
  for (const [re, kind] of RULES) if (categorySlug && re.test(categorySlug)) return kind;
  return 'top';
}

// ----------------------------------------------------------------- colour helpers
function rgb(hex: string): [number, number, number] {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1] ?? '8a8a8a';
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}
function mix(hex: string, target: number, amount: number): string {
  return `#${rgb(hex)
    .map((c) => Math.round(c + (target - c) * amount).toString(16).padStart(2, '0'))
    .join('')}`;
}
const lighter = (hex: string, a: number) => mix(hex, 255, a);
const darker = (hex: string, a: number) => mix(hex, 0, a);
function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map((c) => c / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

// ----------------------------------------------------------------- drawings (viewBox 400 × 500)
/** Each drawing uses fill="url(#body)" (the product colour with soft light) and stroke="url(#edge)". */
const HANGER = `<path d="M200 38 q0 -16 14 -16 q12 0 12 12 q0 10 -14 18 L200 60 L118 102 h164 Z" fill="none" stroke="#9AA3AB" stroke-width="4" stroke-linejoin="round"/>`;
const SHAPES: Record<Kind, string> = {
  dress: `${HANGER}<path d="M168 92 l-18 18 l14 70 l-56 250 q92 26 184 0 l-56 -250 l14 -70 l-18 -18 q-32 24 -64 0 Z"/>
    <path d="M164 180 q36 14 72 0" fill="none" stroke="url(#edge)" stroke-width="5"/>`,
  gown: `${HANGER}<path d="M172 92 l-12 14 l10 80 q-10 90 -76 250 q106 30 212 0 q-66 -160 -76 -250 l10 -80 l-12 -14 q-28 22 -56 0 Z"/>
    <path d="M166 186 q34 12 68 0" fill="none" stroke="url(#edge)" stroke-width="4"/>`,
  abaya: `${HANGER}<path d="M162 94 l-70 46 l-26 150 l40 6 l14 -84 l-10 268 h180 l-10 -268 l14 84 l40 -6 l-26 -150 l-70 -46 q-38 26 -76 0 Z"/>
    <path d="M200 112 v344" stroke="url(#edge)" stroke-width="4"/>
    <path d="M170 98 q30 28 60 0" fill="none" stroke="url(#edge)" stroke-width="4"/>`,
  top: `${HANGER}<path d="M160 96 l-64 34 l20 66 l34 -14 l-4 176 h108 l-4 -176 l34 14 l20 -66 l-64 -34 q-40 22 -80 0 Z"/>
    <path d="M176 100 q24 20 48 0" fill="none" stroke="url(#edge)" stroke-width="4"/>
    <circle cx="200" cy="150" r="4" fill="url(#edge)"/><circle cx="200" cy="190" r="4" fill="url(#edge)"/><circle cx="200" cy="230" r="4" fill="url(#edge)"/>`,
  shirt: `${HANGER}<path d="M160 96 l-60 30 l-26 186 l34 6 l22 -130 l-2 222 h144 l-2 -222 l22 130 l34 -6 l-26 -186 l-60 -30 l-40 30 Z"/>
    <path d="M160 96 l40 30 l-18 26 l-30 -40 Z M240 96 l-40 30 l18 26 l30 -40 Z" fill="url(#body)" stroke="url(#edge)" stroke-width="3"/>
    <path d="M200 126 v284" stroke="url(#edge)" stroke-width="3"/>
    <g fill="url(#edge)"><circle cx="208" cy="170" r="4"/><circle cx="208" cy="220" r="4"/><circle cx="208" cy="270" r="4"/><circle cx="208" cy="320" r="4"/><circle cx="208" cy="370" r="4"/></g>`,
  tee: `${HANGER}<path d="M162 96 l-72 30 l22 64 l38 -12 v222 h100 v-222 l38 12 l22 -64 l-72 -30 q-38 26 -76 0 Z"/>
    <path d="M170 98 q30 26 60 0" fill="none" stroke="url(#edge)" stroke-width="5"/>`,
  coat: `${HANGER}<path d="M158 94 l-62 34 l-24 220 l36 6 l20 -150 l-2 262 h148 l-2 -262 l20 150 l36 -6 l-24 -220 l-62 -34 l-42 120 Z"/>
    <path d="M158 94 l42 120 l-34 -6 l-26 -80 Z M242 94 l-42 120 l34 -6 l26 -80 Z" fill="url(#body)" stroke="url(#edge)" stroke-width="3"/>
    <path d="M200 214 v258" stroke="url(#edge)" stroke-width="3"/>
    <path d="M140 300 h34 M226 300 h34" stroke="url(#edge)" stroke-width="4"/>
    <g fill="url(#edge)"><circle cx="186" cy="250" r="6"/><circle cx="186" cy="320" r="6"/></g>`,
  cardigan: `${HANGER}<path d="M160 96 l-62 32 l-22 196 l36 4 l18 -130 l-2 220 h144 l-2 -220 l18 130 l36 -4 l-22 -196 l-62 -32 l-40 90 Z"/>
    <path d="M200 186 v236" stroke="url(#edge)" stroke-width="3"/>
    <g fill="url(#edge)"><circle cx="190" cy="220" r="5"/><circle cx="190" cy="270" r="5"/><circle cx="190" cy="320" r="5"/><circle cx="190" cy="370" r="5"/></g>
    <path d="M130 410 h140" stroke="url(#edge)" stroke-width="6" stroke-dasharray="4 6"/>`,
  pants: `<path d="M138 70 h124 l20 380 h-62 l-20 -280 l-20 280 h-62 Z"/>
    <path d="M138 96 h124" stroke="url(#edge)" stroke-width="4"/>
    <path d="M200 96 v70" stroke="url(#edge)" stroke-width="3"/>
    <path d="M150 112 q14 30 32 32 M250 112 q-14 30 -32 32" fill="none" stroke="url(#edge)" stroke-width="3"/>`,
  skirt: `<path d="M150 90 h100 l64 330 q-114 26 -228 0 Z"/>
    <path d="M150 112 h100" stroke="url(#edge)" stroke-width="5"/>
    <path d="M175 112 l-30 300 M200 112 v308 M225 112 l30 300" stroke="url(#edge)" stroke-width="3" fill="none"/>`,
  kids: `${HANGER}<path d="M170 96 l-48 26 l16 50 l26 -10 l-26 186 q62 18 124 0 l-26 -186 l26 10 l16 -50 l-48 -26 q-30 20 -60 0 Z"/>
    <g fill="#FFFFFF" opacity="0.75"><circle cx="170" cy="260" r="7"/><circle cx="214" cy="300" r="7"/><circle cx="240" cy="240" r="6"/><circle cx="160" cy="320" r="6"/><circle cx="200" cy="220" r="6"/><circle cx="230" cy="330" r="7"/></g>`,
  tote: `<path d="M160 190 q0 -96 40 -96 q40 0 40 96" fill="none" stroke="url(#edge)" stroke-width="12"/>
    <path d="M110 180 h180 l26 250 h-232 Z"/>
    <path d="M110 220 h180" stroke="url(#edge)" stroke-width="3"/>
    <rect x="186" y="232" width="28" height="18" rx="3" fill="#C9A24B"/>`,
  clutch: `<rect x="80" y="190" width="240" height="140" rx="16"/>
    <path d="M80 206 q120 90 240 0" fill="url(#body)" stroke="url(#edge)" stroke-width="3"/>
    <circle cx="200" cy="262" r="10" fill="#C9A24B"/>`,
  crossbody: `<path d="M130 210 Q200 -10 270 210" fill="none" stroke="url(#edge)" stroke-width="7"/>
    <rect x="110" y="200" width="180" height="150" rx="18"/>
    <path d="M110 220 q90 70 180 0" fill="url(#body)" stroke="url(#edge)" stroke-width="3"/>
    <rect x="190" y="252" width="20" height="14" rx="3" fill="#C9A24B"/>`,
  backpack: `<path d="M170 110 q0 -36 30 -36 q30 0 30 36" fill="none" stroke="url(#edge)" stroke-width="10"/>
    <rect x="118" y="104" width="164" height="330" rx="40"/>
    <rect x="146" y="270" width="108" height="120" rx="16" fill="url(#body)" stroke="url(#edge)" stroke-width="3"/>
    <path d="M146 300 h108" stroke="url(#edge)" stroke-width="3"/>
    <path d="M118 170 h164" stroke="url(#edge)" stroke-width="3"/>`,
  wallet: `<rect x="100" y="200" width="200" height="130" rx="14"/>
    <path d="M100 236 h200" stroke="url(#edge)" stroke-width="3"/>
    <rect x="240" y="250" width="44" height="36" rx="8" fill="url(#body)" stroke="url(#edge)" stroke-width="3"/>
    <circle cx="262" cy="268" r="5" fill="#C9A24B"/>`,
  sneaker: `<path d="M70 330 q0 -60 30 -80 l70 -50 q30 10 40 40 l90 40 q40 14 40 50 v20 h-270 Z"/>
    <path d="M70 360 h270 v20 q-135 18 -270 0 Z" fill="#FFFFFF" stroke="#C9C9C9" stroke-width="3"/>
    <path d="M150 230 l30 30 M166 218 l30 30 M182 208 l30 30" stroke="url(#edge)" stroke-width="5"/>`,
  heel: `<path d="M64 392 q10 -34 60 -52 q46 -14 84 -4 q30 8 50 -20 q22 -34 40 -76 q22 8 22 46 q0 26 -14 44 l-6 132 h-16 l-10 -110 q-40 18 -96 36 q-60 20 -114 18 Z"/>
    <path d="M64 392 q100 2 210 -54" fill="none" stroke="url(#edge)" stroke-width="3"/>
    <path d="M300 290 q14 -2 22 -14" fill="none" stroke="url(#edge)" stroke-width="3"/>`,
  loafer: `<path d="M56 380 q0 -40 40 -60 q40 -20 110 -24 q40 -2 70 -30 q30 0 60 20 q20 18 20 64 v30 h-300 Z"/>
    <path d="M56 380 h300 v16 q-150 10 -300 0 Z" fill="#3A2A1E"/>
    <path d="M140 316 q60 -20 110 -16" fill="none" stroke="url(#edge)" stroke-width="5"/>
    <rect x="176" y="312" width="44" height="10" rx="3" fill="#C9A24B"/>`,
  flat: `<path d="M56 384 q4 -38 54 -52 q60 -12 120 -10 q40 -10 76 -4 q40 10 44 56 v14 q-150 16 -294 0 Z"/>
    <path d="M110 334 q70 30 150 -10" fill="none" stroke="url(#edge)" stroke-width="3"/>
    <path d="M150 340 q14 -20 28 0 q-14 16 -28 0 Z" fill="url(#edge)"/>
    <path d="M56 396 q147 14 294 0" fill="none" stroke="#3A2A1E" stroke-width="6"/>`,
  sunglasses: `<path d="M70 230 h260" stroke="url(#edge)" stroke-width="8"/>
    <path d="M80 226 h100 q4 70 -50 76 q-54 -6 -50 -76 Z"/>
    <path d="M220 226 h100 q4 70 -50 76 q-54 -6 -50 -76 Z"/>
    <path d="M180 236 q20 -14 40 0" fill="none" stroke="url(#edge)" stroke-width="7"/>
    <path d="M96 240 l30 30 M236 240 l30 30" stroke="#FFFFFF" stroke-width="6" opacity="0.45"/>`,
  earrings: `<g><path d="M150 140 v40" stroke="#C9A24B" stroke-width="6"/><circle cx="150" cy="150" r="10" fill="none" stroke="#C9A24B" stroke-width="5"/>
    <path d="M150 180 l-34 90 q34 40 68 0 Z"/></g>
    <g><path d="M250 140 v40" stroke="#C9A24B" stroke-width="6"/><circle cx="250" cy="150" r="10" fill="none" stroke="#C9A24B" stroke-width="5"/>
    <path d="M250 180 l-34 90 q34 40 68 0 Z"/></g>`,
  necklace: `<path d="M110 120 q90 260 180 0" fill="none" stroke="url(#edge)" stroke-width="3"/>
    ${Array.from({ length: 17 }, (_, i) => {
      const t = i / 16;
      const x = (1 - t) ** 2 * 110 + 2 * (1 - t) * t * 200 + t ** 2 * 290;
      const y = (1 - t) ** 2 * 120 + 2 * (1 - t) * t * 380 + t ** 2 * 120;
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="13"/>`;
    }).join('')}`,
  bracelet: `<ellipse cx="200" cy="260" rx="110" ry="70" fill="none" stroke="url(#body)" stroke-width="22"/>
    ${Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return `<circle cx="${(200 + 110 * Math.cos(a)).toFixed(1)}" cy="${(260 + 70 * Math.sin(a)).toFixed(1)}" r="7" fill="#FFFFFF"/>`;
    }).join('')}`,
  watch: `<rect x="168" y="70" width="64" height="120" rx="12"/>
    <rect x="168" y="330" width="64" height="120" rx="12"/>
    <circle cx="200" cy="260" r="88" fill="url(#body)" stroke="url(#edge)" stroke-width="8"/>
    <circle cx="200" cy="260" r="70" fill="#1F2F45"/>
    <path d="M200 260 v-48 M200 260 l32 18" stroke="#F8F6F1" stroke-width="6" stroke-linecap="round"/>
    <g fill="#F8F6F1"><circle cx="200" cy="200" r="4"/><circle cx="260" cy="260" r="4"/><circle cx="200" cy="320" r="4"/><circle cx="140" cy="260" r="4"/></g>
    <rect x="286" y="250" width="14" height="20" rx="3" fill="url(#edge)"/>`,
  scarf: `<path d="M90 110 h220 v220 l-40 120 l-30 -110 l-30 120 l-30 -120 l-30 110 l-40 -120 Z"/>
    <path d="M90 110 h220 v220 h-220 Z" fill="none" stroke="#F8F6F1" stroke-width="6" stroke-dasharray="1 14" stroke-linecap="round"/>
    <path d="M120 140 h160 v160 h-160 Z M200 140 l80 80 l-80 80 l-80 -80 Z" fill="none" stroke="#F8F6F1" stroke-width="4" opacity="0.8"/>`,
  perfume: `<rect x="176" y="110" width="48" height="48" rx="6" fill="#C9A24B"/>
    <rect x="186" y="150" width="28" height="30" fill="#D9DDE0"/>
    <rect x="118" y="178" width="164" height="230" rx="28" opacity="0.92"/>
    <rect x="150" y="260" width="100" height="56" rx="4" fill="#F8F6F1" opacity="0.85"/>
    <path d="M134 196 v180" stroke="#FFFFFF" stroke-width="8" opacity="0.35" stroke-linecap="round"/>`,
};

/** One picture: shot 0 = the whole piece on ivory; shot 1 = a close-up on sand. */
export function productSvg(kind: Kind, color: string, shot: 0 | 1): string {
  const light = luminance(color) > 0.8;
  const top = lighter(color, 0.18);
  const bottom = darker(color, 0.18);
  const edge = light ? '#B9B4AA' : darker(color, 0.35);
  const [bg1, bg2] = shot === 0 ? ['#FBFAF6', '#EEE9DF'] : ['#EFE7DA', '#E2D6C3'];
  const view = shot === 0 ? '0 0 400 500' : '70 90 260 325';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="2000" viewBox="${view}" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient>
    <linearGradient id="body" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
    <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${edge}"/><stop offset="1" stop-color="${edge}"/></linearGradient>
    <radialGradient id="shadow"><stop offset="0" stop-color="#0B1F2E" stop-opacity="0.18"/><stop offset="1" stop-color="#0B1F2E" stop-opacity="0"/></radialGradient>
  </defs>
  <rect x="-200" y="-200" width="800" height="900" fill="url(#bg)"/>
  <rect x="-200" y="420" width="800" height="300" fill="${shot === 0 ? '#E7E1D5' : '#D8CAB4'}" opacity="0.6"/>
  <ellipse cx="200" cy="462" rx="150" ry="16" fill="url(#shadow)"/>
  <g fill="url(#body)" stroke="url(#edge)" stroke-width="3" stroke-linejoin="round">${SHAPES[kind]}</g>
</svg>`;
}

// ----------------------------------------------------------------- script
async function exists(file: string) {
  return access(file).then(
    () => true,
    () => false,
  );
}

export async function main(argv = process.argv.slice(2)) {
  const config = loadConfig();
  if (config.env === 'production') throw new Error('Refusing to add demo photos to a production database');
  const force = argv.includes('--force');
  const storage = createStorage(config.media);
  // --force redraws: local files are removed first (stored files are never overwritten).
  if (force && storage.driver === 'local') await rm(join(resolve(config.media.localDir), 'product/demo'), { recursive: true, force: true });
  const pool = createPool(config.database);
  try {
    const { rows } = await pool.query<{ id: string; slug: string; name: string; store_id: string; category: string | null; color: string | null }>(
      `SELECT p.id, p.slug, p.name_ar AS name, p.store_id, c.slug AS category,
              (SELECT v.color_hex FROM product_variants v WHERE v.product_id = p.id ORDER BY v.position, v.sku LIMIT 1) AS color
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE $1 OR NOT EXISTS (SELECT 1 FROM product_images i WHERE i.product_id = p.id)
        ORDER BY p.slug`,
      [force],
    );
    let drawn = 0;
    for (const p of rows) {
      const kind = kindOf(p.slug, p.category);
      const urls: string[] = [];
      for (const shot of [0, 1] as const) {
        const key = `product/demo/${p.slug.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${shot + 1}`;
        // Drawn lazily: on a re-run the files are usually there already.
        let pngCache: Buffer | null = null;
        const png = async () =>
          (pngCache ??= await sharp(Buffer.from(productSvg(kind, p.color ?? '#8A8A8A', shot))).png().toBuffer());
        let url = '';
        for (const w of MEDIA_WIDTHS) {
          const path = `${key}-${w}.webp`;
          const local = storage.driver === 'local' && (await exists(join(resolve(config.media.localDir), path)));
          if (local) {
            url = `/uploads/${path}`;
            continue;
          }
          const webp = await sharp(await png()).resize({ width: w, height: w, fit: 'inside' }).webp({ quality: w === 320 ? 75 : 82 }).toBuffer();
          url = await storage.put(path, webp, 'image/webp').catch((err: { details?: { status?: number } }) => {
            // Supabase answers 400/409 when the file is already there (x-upsert: false): reuse it.
            if (storage.driver === 'supabase' && [400, 409].includes(err.details?.status ?? 0) && config.media.supabase) {
              const { url: base, bucket } = config.media.supabase;
              return `${base}/storage/v1/object/public/${bucket}/${path}`;
            }
            throw err;
          });
        }
        urls.push(url);
      }
      await pool.query('BEGIN');
      try {
        await pool.query('DELETE FROM product_images WHERE product_id = $1', [p.id]);
        for (const [i, url] of urls.entries()) {
          await pool.query('INSERT INTO product_images (product_id, url, alt_ar, sort_order) VALUES ($1, $2, $3, $4)', [
            p.id,
            url,
            p.name,
            i,
          ]);
        }
        await pool.query('COMMIT');
      } catch (err) {
        await pool.query('ROLLBACK');
        throw err;
      }
      drawn += 1;
    }
    console.log(`✓ demo product photos: ${drawn} product(s) (${storage.driver} storage)`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && /demo-images\.(ts|js)$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
