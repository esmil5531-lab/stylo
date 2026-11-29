import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { ReelStyle } from '../types';

/** عنوان جذاب أعلى الشاشة خلال الثواني الأولى. */
export const HookTitle: React.FC<{ text: string; seconds: number; style: ReelStyle; fontFamily: string }> = ({
  text,
  seconds,
  style,
  fontFamily,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const total = Math.round(seconds * fps);
  if (!text || frame >= total) return null;

  const enter = spring({ frame, fps, config: { damping: 15, stiffness: 140 } });
  const exit = interpolate(frame, [total - 0.35 * fps, total], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const bar = interpolate(frame, [0.2 * fps, total - 0.35 * fps], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  return (
    <div
      style={{
        position: 'absolute',
        insetInline: 0,
        // أسفل شريط Reels العلوي (~ 220 px)
        top: height * 0.12,
        display: 'flex',
        justifyContent: 'center',
        opacity: Math.min(enter, exit),
        transform: `translateY(${(1 - enter) * -50}px) scale(${0.94 + enter * 0.06})`,
      }}
    >
      <div
        dir="rtl"
        style={{
          direction: 'rtl',
          maxWidth: width * 0.84,
          backgroundColor: style.hookBackground,
          color: style.hookTextColor,
          fontFamily,
          fontWeight: 700,
          fontSize: style.hookFontSize,
          lineHeight: 1.4,
          textAlign: 'center',
          paddingInline: 44,
          paddingBlock: 26,
          borderRadius: 8,
          boxShadow: '0 18px 50px rgba(0,0,0,0.35)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        {text}
        <div
          style={{
            position: 'absolute',
            insetInlineStart: 0,
            bottom: 0,
            height: 8,
            width: `${bar * 100}%`,
            backgroundColor: style.hookAccent,
          }}
        />
      </div>
    </div>
  );
};
