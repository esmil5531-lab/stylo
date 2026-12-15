/**
 * «مولّد البنرات»: draws a ready home banner from a template, the photos and the texts, in the
 * browser (canvas), at the exact size the app shows designed banners: 1600 × 800 (2:1).
 *
 * Every photo is fitted INSIDE its frame (`fitInside`): scaled down (or up) by one factor, centred,
 * never stretched, never cropped and never outside the frame or the banner. Big photos are reduced
 * in halving steps so they stay sharp. The store logo (when the store has one) is drawn whole on a
 * white circle; without it the store's written name is drawn instead.
 */

export const BANNER_W = 1600;
export const BANNER_H = 800;

export type TemplateKey = 'product' | 'collection' | 'sale' | 'store';

export const TEMPLATES: { key: TemplateKey; label: string; hint: string; photos: [number, number] }[] = [
  { key: 'product', label: 'منتج واحد', hint: 'صورة منتج كبيرة مع العنوان والزر', photos: [1, 1] },
  { key: 'collection', label: 'تشكيلة', hint: 'حتى 3 صور منتجات بجانب بعضها', photos: [1, 3] },
  { key: 'sale', label: 'عرض وخصم', hint: 'شارة الخصم الكبيرة (مثل -30%) مع صورة', photos: [1, 2] },
  { key: 'store', label: 'متجر', hint: 'شعار المتجر واسمه مع صور من منتجاته', photos: [0, 3] },
];

export interface DesignInput {
  template: TemplateKey;
  photos: HTMLImageElement[];
  title: string;
  subtitle: string;
  cta: string;
  /** «عرض وخصم» only, e.g. «-30%». */
  badge: string;
  store: { name: string; logoText: string; logo: HTMLImageElement | null } | null;
  assets: { fabric: HTMLImageElement | null; mark: HTMLImageElement | null };
}

const C = {
  navy: '#0B1F2E',
  teal: '#355E5A',
  ivory: '#F8F6F1',
  silver: '#C9C9C9',
  white: '#FFFFFF',
  ink2: '#3D4B57',
  line: '#E4DED3',
};
const AR = '"IBM Plex Sans Arabic", system-ui, sans-serif';
const BRAND = '"Cinzel", serif';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Loads an image; cross-origin ones need CORS (otherwise null, so the canvas never gets tainted). */
export function loadImage(src: string, crossOrigin = false): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = src;
  });
}

/** Waits for the brand fonts, so the first drawing is not in a fallback font. */
export async function loadFonts(): Promise<void> {
  if (!document.fonts?.load) return;
  await Promise.all(
    [`700 80px ${AR}`, `600 40px ${AR}`, `400 40px ${AR}`, `500 40px ${BRAND}`].map((f) => document.fonts.load(f, 'ستايلو STYLO').catch(() => null)),
  );
}

/**
 * Where an image of `iw × ih` goes inside `box`: one scale for both sides (no stretching), the
 * whole image visible (no cropping), centred. Exported for the tests of the maths.
 */
export function fitInside(iw: number, ih: number, box: Box): Box {
  const scale = Math.min(box.w / iw, box.h / ih);
  const w = Math.max(1, Math.round(iw * scale));
  const h = Math.max(1, Math.round(ih * scale));
  return { x: Math.round(box.x + (box.w - w) / 2), y: Math.round(box.y + (box.h - h) / 2), w, h };
}

/** A big photo reduced in halving steps (sharper than one big jump). */
function stepDown(img: HTMLImageElement, w: number, h: number): CanvasImageSource {
  let src: CanvasImageSource = img;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  while (sw / 2 > w && sh / 2 > h) {
    const c = document.createElement('canvas');
    c.width = Math.round(sw / 2);
    c.height = Math.round(sh / 2);
    const cx = c.getContext('2d');
    if (!cx) break;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(src, 0, 0, c.width, c.height);
    src = c;
    sw = c.width;
    sh = c.height;
  }
  return src;
}

function roundRect(ctx: CanvasRenderingContext2D, b: Box, r: number) {
  ctx.beginPath();
  ctx.roundRect(b.x, b.y, b.w, b.h, r);
}

/** A white framed tile with the photo fitted inside it (padding kept, nothing leaves the tile). */
function photoTile(ctx: CanvasRenderingContext2D, img: HTMLImageElement | undefined, b: Box, pad = 28, r = 18) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.18)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 10;
  roundRect(ctx, b, r);
  ctx.fillStyle = C.white;
  ctx.fill();
  ctx.restore();
  if (!img) return;
  ctx.save();
  roundRect(ctx, b, r);
  ctx.clip();
  const inner = { x: b.x + pad, y: b.y + pad, w: b.w - pad * 2, h: b.h - pad * 2 };
  const at = fitInside(img.naturalWidth, img.naturalHeight, inner);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(stepDown(img, at.w, at.h), at.x, at.y, at.w, at.h);
  ctx.restore();
}

/** Splits `text` into at most `maxLines` lines no wider than `maxW`, shrinking the font if needed. */
function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number,
  size: number,
  minSize: number,
  maxW: number,
  maxLines: number,
): { lines: string[]; size: number } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  for (let s = size; s >= minSize; s -= 2) {
    ctx.font = `${weight} ${s}px ${AR}`;
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (ctx.measureText(next).width <= maxW || !line) line = next;
      else {
        lines.push(line);
        line = w;
      }
    }
    if (line) lines.push(line);
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxW)) return { lines, size: s };
  }
  // Still too long at the smallest size: keep the first lines and end with «…».
  ctx.font = `${weight} ${minSize}px ${AR}`;
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !line) line = next;
    else {
      out.push(line);
      line = w;
    }
  }
  if (line) out.push(line);
  const kept = out.slice(0, maxLines);
  if (out.length > maxLines) {
    let last = kept[maxLines - 1]!;
    while (last && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last}…`;
  }
  return { lines: kept, size: minSize };
}

/**
 * The text column on the start (right) side: logo, title, subtitle, button. Returns nothing —
 * everything is kept inside `col`.
 */
function textColumn(
  ctx: CanvasRenderingContext2D,
  d: DesignInput,
  col: Box,
  dark: boolean,
  opts: { logoR?: number } = {},
) {
  const right = col.x + col.w;
  let y = col.y;
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';

  if (d.store) {
    const r = opts.logoR ?? 54;
    storeBadge(ctx, d.store, right - r, y + r, r, dark);
    y += r * 2 + 34;
  }

  const title = fitText(ctx, d.title || 'عنوان البنر', 700, 84, 50, col.w, 2);
  ctx.fillStyle = dark ? C.white : C.navy;
  ctx.font = `700 ${title.size}px ${AR}`;
  for (const l of title.lines) {
    ctx.fillText(l, right, y);
    y += Math.round(title.size * 1.32);
  }

  if (d.subtitle.trim()) {
    y += 8;
    const sub = fitText(ctx, d.subtitle, 400, 38, 28, col.w, 2);
    ctx.fillStyle = dark ? C.silver : C.ink2;
    ctx.font = `400 ${sub.size}px ${AR}`;
    for (const l of sub.lines) {
      ctx.fillText(l, right, y);
      y += Math.round(sub.size * 1.45);
    }
  }

  if (d.cta.trim()) {
    y += 26;
    const cta = fitText(ctx, d.cta, 600, 34, 26, col.w - 100, 1);
    ctx.font = `600 ${cta.size}px ${AR}`;
    const tw = ctx.measureText(cta.lines[0] ?? '').width;
    const aw = ctx.measureText('←').width;
    const h = cta.size + 36;
    // padding 40 · text · gap 18 · arrow · padding 34
    const w = Math.min(col.w, 40 + tw + 18 + aw + 34);
    const b = { x: right - w, y, w, h };
    roundRect(ctx, b, h / 2);
    ctx.fillStyle = dark ? C.ivory : C.navy;
    ctx.fill();
    ctx.fillStyle = dark ? C.navy : C.white;
    ctx.textBaseline = 'middle';
    // Text then the arrow (←, the app's «forward» in RTL).
    ctx.fillText(cta.lines[0] ?? '', right - 40, y + h / 2 + 2);
    ctx.textAlign = 'left';
    ctx.fillText('←', right - 40 - tw - 18 - aw, y + h / 2 + 2);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
  }
}

/** The store logo whole on a white circle (inner square, never cut), else its written name. */
function storeBadge(ctx: CanvasRenderingContext2D, store: NonNullable<DesignInput['store']>, cx: number, cy: number, r: number, onDark: boolean) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = C.white;
  ctx.fill();
  if (!onDark) {
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.clip();
  if (store.logo) {
    const side = r * 2 * 0.7;
    const at = fitInside(store.logo.naturalWidth, store.logo.naturalHeight, { x: cx - side / 2, y: cy - side / 2, w: side, h: side });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(stepDown(store.logo, at.w, at.h), at.x, at.y, at.w, at.h);
  } else {
    const word = store.logoText.slice(0, 12);
    let size = Math.min(r * 0.5, (r * 1.5) / Math.max(1, word.length * 0.8));
    ctx.font = `500 ${size}px ${BRAND}`;
    while (ctx.measureText(word).width > r * 1.6 && size > 10) {
      size -= 2;
      ctx.font = `500 ${size}px ${BRAND}`;
    }
    ctx.fillStyle = C.navy;
    ctx.direction = 'ltr';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(word, cx, cy + 2);
  }
  ctx.restore();
}

function background(ctx: CanvasRenderingContext2D, d: DesignInput, dark: boolean) {
  if (dark) {
    ctx.fillStyle = C.navy;
    ctx.fillRect(0, 0, BANNER_W, BANNER_H);
    const f = d.assets.fabric;
    if (f) {
      // Cover-fit for the fabric texture only (it is a texture, not content).
      const s = Math.max(BANNER_W / f.naturalWidth, BANNER_H / f.naturalHeight);
      const w = f.naturalWidth * s;
      const h = f.naturalHeight * s;
      ctx.drawImage(f, (BANNER_W - w) / 2, (BANNER_H - h) / 2, w, h);
      ctx.fillStyle = 'rgba(11,31,46,0.35)';
      ctx.fillRect(0, 0, BANNER_W, BANNER_H);
    }
  } else {
    ctx.fillStyle = C.ivory;
    ctx.fillRect(0, 0, BANNER_W, BANNER_H);
  }
}

/** STYLO wordmark in the bottom corner of the text side. */
function signature(ctx: CanvasRenderingContext2D, dark: boolean) {
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `500 30px ${BRAND}`;
  ctx.fillStyle = dark ? C.silver : C.navy;
  ctx.globalAlpha = 0.85;
  ctx.letterSpacing = '8px';
  ctx.fillText('STYLO', BANNER_W - 80, BANNER_H - 56);
  ctx.restore();
}

/** Tiles for 1–3 photos inside `area` (1 = one tile, 2 = side by side, 3 = one tall + two). */
function photoGrid(ctx: CanvasRenderingContext2D, photos: HTMLImageElement[], area: Box) {
  const gap = 28;
  const n = Math.min(3, photos.length);
  if (n <= 1) return photoTile(ctx, photos[0], area);
  if (n === 2) {
    const w = (area.w - gap) / 2;
    photoTile(ctx, photos[0], { ...area, x: area.x + w + gap, w });
    photoTile(ctx, photos[1], { ...area, w });
    return;
  }
  const big = (area.w - gap) * 0.56;
  const small = area.w - gap - big;
  const h = (area.h - gap) / 2;
  photoTile(ctx, photos[0], { x: area.x + small + gap, y: area.y, w: big, h: area.h });
  photoTile(ctx, photos[1], { x: area.x, y: area.y, w: small, h }, 20);
  photoTile(ctx, photos[2], { x: area.x, y: area.y + h + gap, w: small, h }, 20);
}

export function drawBanner(canvas: HTMLCanvasElement, d: DesignInput) {
  canvas.width = BANNER_W;
  canvas.height = BANNER_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, BANNER_W, BANNER_H);
  const M = 80; // outer margin: nothing is drawn closer to the edge

  switch (d.template) {
    case 'product': {
      background(ctx, d, true);
      photoTile(ctx, d.photos[0], { x: M, y: M, w: 640, h: BANNER_H - M * 2 }, 32, 22);
      textColumn(ctx, d, { x: M + 640 + 90, y: 110, w: BANNER_W - (M + 640 + 90) - M, h: BANNER_H - 220 }, true);
      signature(ctx, true);
      break;
    }
    case 'collection': {
      background(ctx, d, false);
      photoGrid(ctx, d.photos, { x: M, y: M, w: 860, h: BANNER_H - M * 2 });
      textColumn(ctx, d, { x: M + 860 + 80, y: 110, w: BANNER_W - (M + 860 + 80) - M, h: BANNER_H - 220 }, false);
      signature(ctx, false);
      break;
    }
    case 'sale': {
      background(ctx, d, true);
      const area = { x: M + 30, y: M, w: 700, h: BANNER_H - M * 2 };
      photoGrid(ctx, d.photos.slice(0, 2), area);
      // The discount badge overlaps the photo's top corner, inside the banner.
      const badge = d.badge.trim();
      if (badge) {
        const r = 112;
        const cx = M + r - 10;
        const cy = M + r - 20;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = C.teal;
        ctx.shadowColor = 'rgba(0,0,0,0.25)';
        ctx.shadowBlur = 24;
        ctx.fill();
        ctx.restore();
        ctx.save();
        ctx.fillStyle = C.white;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.direction = 'ltr';
        let size = 78;
        ctx.font = `700 ${size}px ${AR}`;
        while (ctx.measureText(badge).width > r * 1.6 && size > 30) {
          size -= 4;
          ctx.font = `700 ${size}px ${AR}`;
        }
        ctx.fillText(badge, cx, cy + 4);
        ctx.restore();
      }
      textColumn(ctx, d, { x: area.x + area.w + 90, y: 110, w: BANNER_W - (area.x + area.w + 90) - M, h: BANNER_H - 220 }, true);
      signature(ctx, true);
      break;
    }
    case 'store': {
      background(ctx, d, false);
      // Navy panel on the start (right) side with the logo and the texts.
      const panel = { x: 860, y: 0, w: BANNER_W - 860, h: BANNER_H };
      ctx.save();
      ctx.beginPath();
      ctx.rect(panel.x, panel.y, panel.w, panel.h);
      ctx.clip();
      ctx.fillStyle = C.navy;
      ctx.fillRect(panel.x, panel.y, panel.w, panel.h);
      const f = d.assets.fabric;
      if (f) {
        const s = Math.max(panel.w / f.naturalWidth, panel.h / f.naturalHeight);
        ctx.drawImage(f, panel.x + (panel.w - f.naturalWidth * s) / 2, (panel.h - f.naturalHeight * s) / 2, f.naturalWidth * s, f.naturalHeight * s);
        ctx.fillStyle = 'rgba(11,31,46,0.35)';
        ctx.fillRect(panel.x, panel.y, panel.w, panel.h);
      }
      ctx.restore();
      if (d.photos.length) photoGrid(ctx, d.photos, { x: M, y: M, w: 860 - M * 2, h: BANNER_H - M * 2 });
      else if (d.assets.mark) {
        const at = fitInside(d.assets.mark.naturalWidth, d.assets.mark.naturalHeight, { x: 230, y: 200, w: 400, h: 400 });
        ctx.globalAlpha = 0.25;
        ctx.drawImage(d.assets.mark, at.x, at.y, at.w, at.h);
        ctx.globalAlpha = 1;
      }
      textColumn(ctx, d, { x: panel.x + 80, y: 90, w: panel.w - 160, h: BANNER_H - 180 }, true, { logoR: 78 });
      signature(ctx, true);
      break;
    }
  }
}

/** The finished design as a JPEG (the server turns it into WebP 320/800/1600). */
export function bannerBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(new Error('canvas'))), 'image/jpeg', 0.92),
  );
}
