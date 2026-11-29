import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Callout, ReelStyle } from '../types';

// عناوين البطاقات حسب نوع القيمة
const KIND_LABEL: Record<string, string> = {
  battery: 'البطارية',
  charging: 'الشحن',
  camera: 'الكاميرا',
  screen: 'الشاشة',
  memory: 'الذاكرة',
  price: 'السعر',
};

/** بطاقة مواصفة تظهر لحظة نطق الرقم (5000 mAh، 200MP، 120Hz، السعر…). */
export const SpecCallouts: React.FC<{ callouts: Callout[]; style: ReelStyle; fontFamily: string; avoidUntil: number }> = ({
  callouts,
  style,
  fontFamily,
  avoidUntil,
}) => {
  const frame = useCurrentFrame();
  const { fps, height } = useVideoConfig();
  const t = frame / fps;
  // أثناء العنوان الجذاب تنزل البطاقة قليلاً حتى لا تغطيه
  const c = callouts.find((x) => t >= x.t && t < x.until);
  if (!c) return null;
  const f = frame - Math.round(c.t * fps);
  const total = Math.round((c.until - c.t) * fps);
  const enter = spring({ frame: f, fps, config: { damping: 13, stiffness: 200, mass: 0.6 } });
  const exit = interpolate(f, [total - 0.3 * fps, total], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const isPrice = c.kind === 'price';
  const top = height * (t < avoidUntil ? 0.27 : 0.2);

  return (
    <div
      style={{
        position: 'absolute',
        insetInline: 0,
        top,
        display: 'flex',
        justifyContent: 'center',
        opacity: Math.min(enter, exit),
        transform: `scale(${0.7 + enter * 0.3}) rotate(${(1 - enter) * -4}deg)`,
      }}
    >
      <div
        dir="rtl"
        style={{
          direction: 'rtl',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          backgroundColor: isPrice ? style.highlightColor : 'rgba(16, 20, 24, 0.9)',
          borderRadius: 18,
          paddingInline: 46,
          paddingBlock: 18,
          borderTop: isPrice ? 'none' : `8px solid ${style.highlightColor}`,
          boxShadow: '0 18px 50px rgba(0,0,0,0.45)',
          fontFamily,
        }}
      >
        <div style={{ color: isPrice ? style.highlightTextColor : '#FFFFFF', opacity: 0.85, fontSize: 34, fontWeight: 700, lineHeight: 1.4 }}>
          {KIND_LABEL[c.kind] ?? 'المواصفات'}
        </div>
        <div
          // «5000 mAh» و«200MP» تُقرأ من اليسار؛ السعر والقيم التي تبدأ بالعربية («شحن 45W») من اليمين
          dir={!isPrice && /^[0-9]/.test(c.text) ? 'ltr' : 'rtl'}
          style={{
            color: isPrice ? style.highlightTextColor : '#FFFFFF',
            fontSize: isPrice ? 104 : 92,
            fontWeight: 800,
            lineHeight: 1.15,
            unicodeBidi: 'isolate',
          }}
        >
          {c.text}
        </div>
      </div>
    </div>
  );
};

/** شارة الموضوع + اسم المحل في أعلى الشاشة (يميناً الشارة، يساراً الاسم). */
export const TopBar: React.FC<{ label: string | null; watermark: string | null; style: ReelStyle; fontFamily: string }> = ({
  label,
  watermark,
  style,
  fontFamily,
}) => {
  const frame = useCurrentFrame();
  const { fps, height, width } = useVideoConfig();
  if (!label && !watermark) return null;
  const enter = spring({ frame: frame - 6, fps, config: { damping: 16 } });
  return (
    <div
      dir="rtl"
      style={{
        position: 'absolute',
        top: height * 0.055,
        insetInline: width * 0.06,
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        direction: 'rtl',
        opacity: enter,
        fontFamily,
      }}
    >
      {label ? (
        <div
          style={{
            backgroundColor: style.highlightColor,
            color: style.highlightTextColor,
            fontSize: 38,
            fontWeight: 800,
            lineHeight: 1.45,
            paddingInline: 26,
            borderRadius: 999,
            boxShadow: '0 6px 18px rgba(0,0,0,0.35)',
          }}
        >
          {label}
        </div>
      ) : (
        <div />
      )}
      {watermark ? (
        <div
          dir="ltr"
          style={{
            color: '#FFFFFF',
            fontSize: 34,
            fontWeight: 800,
            letterSpacing: 4,
            textShadow: '0 2px 10px rgba(0,0,0,0.7)',
            opacity: 0.92,
          }}
        >
          {watermark}
        </div>
      ) : null}
    </div>
  );
};
