import { useEffect, useState } from 'react';
import { continueRender, delayRender, staticFile } from 'remotion';
import type { ReelStyle } from './types';

// الخطوط محلية (تنسخها make-reels إلى .work/public/fonts) — لا حاجة للإنترنت أثناء التصيير.
const FONTS: Record<ReelStyle['font'], { family: string; files: { file: string; weight: string }[] }> = {
  // IBM Plex Sans Arabic (assets/fonts، رخصة OFL)
  brand: {
    family: 'StyloPlexArabic',
    files: [
      { file: 'fonts/IBMPlexSansArabic_700Bold.ttf', weight: '700' },
      { file: 'fonts/IBMPlexSansArabic_600SemiBold.ttf', weight: '600' },
    ],
  },
  // Cairo (@fontsource/cairo، رخصة OFL)
  cairo: {
    family: 'ReelCairo',
    files: [
      { file: 'fonts/cairo-arabic-700-normal.woff2', weight: '700' },
      { file: 'fonts/cairo-arabic-800-normal.woff2', weight: '800' },
    ],
  },
};

const loading = new Map<string, Promise<void>>();

function load(font: ReelStyle['font']): Promise<void> {
  const def = FONTS[font];
  if (!loading.has(font)) {
    const faces = def.files.map((f) => new FontFace(def.family, `url(${staticFile(f.file)})`, { weight: f.weight }));
    loading.set(
      font,
      Promise.all(faces.map((f) => f.load())).then((loaded) => loaded.forEach((f) => document.fonts.add(f))),
    );
  }
  return loading.get(font)!;
}

/** يحمّل الخط مرة واحدة ويوقف التصيير حتى يجهز؛ يعيد اسم العائلة لـ CSS. */
export function useReelFont(font: ReelStyle['font']): string {
  const def = FONTS[font] ?? FONTS.brand;
  const [handle] = useState(() => delayRender(`Loading font ${def.family}`));
  useEffect(() => {
    load(FONTS[font] ? font : 'brand')
      .catch((err) => console.error('[reel] font failed', err))
      .finally(() => continueRender(handle));
  }, [font, handle]);
  return `${def.family}, sans-serif`;
}
