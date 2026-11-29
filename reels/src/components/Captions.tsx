import { spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { CaptionPage, ReelStyle } from '../types';

/** ترجمة ديناميكية: 3–4 كلمات في كل مرة، والكلمة المنطوقة الآن مميّزة بلون بارز. */
export const Captions: React.FC<{ pages: CaptionPage[]; style: ReelStyle; fontFamily: string }> = ({ pages, style, fontFamily }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;

  const index = findPage(pages, t);
  if (index < 0) return null;
  const page = pages[index];
  const sinceStart = frame - Math.round(page.start * fps);
  const enter = spring({ frame: sinceStart, fps, config: { damping: 14, stiffness: 180, mass: 0.6 } });

  let active = -1;
  page.words.forEach((w, i) => {
    if (w.start <= t + 0.02) active = i;
  });

  return (
    <div
      style={{
        position: 'absolute',
        insetInline: 0,
        top: height * style.captionY,
        transform: `translateY(-50%) translateY(${(1 - enter) * 24}px) scale(${0.88 + enter * 0.12})`,
        opacity: enter,
        display: 'flex',
        justifyContent: 'center',
        paddingInline: width * 0.07,
      }}
    >
      <div
        dir="rtl"
        style={{
          direction: 'rtl',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          rowGap: 10,
          columnGap: 14,
          fontFamily,
          fontWeight: 700,
          fontSize: style.captionFontSize,
          lineHeight: 1.35,
        }}
      >
        {page.words.map((w, i) => {
          const isActive = i === active;
          const pop = isActive
            ? spring({ frame: frame - Math.round(w.start * fps), fps, config: { damping: 12, stiffness: 260, mass: 0.5 } })
            : 0;
          return (
            <span
              key={`${index}-${i}`}
              style={{
                color: isActive ? style.highlightTextColor : style.textColor,
                backgroundColor: isActive ? style.highlightColor : 'transparent',
                borderRadius: 14,
                paddingInline: 18,
                paddingBlock: 2,
                transform: `scale(${1 + pop * 0.08})`,
                opacity: i > active ? 0.9 : 1,
                textShadow: isActive ? 'none' : '0 4px 14px rgba(0,0,0,0.75), 0 0 3px rgba(0,0,0,0.9)',
                WebkitTextStroke: isActive ? undefined : '2px rgba(0,0,0,0.55)',
                paintOrder: 'stroke fill',
                boxShadow: isActive ? '0 8px 24px rgba(0,0,0,0.35)' : 'none',
              }}
            >
              {w.text}
            </span>
          );
        })}
      </div>
    </div>
  );
};

/** الصفحة المعروضة الآن: تبقى ظاهرة حتى تبدأ التالية، أو 0.6 ث بعد آخر كلمة فيها. */
function findPage(pages: CaptionPage[], t: number): number {
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const next = pages[i + 1];
    const until = Math.min(next ? next.start : Infinity, p.end + 0.6);
    if (t >= p.start - 0.05 && t < until) return i;
  }
  return -1;
}
