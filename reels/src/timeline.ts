import { Easing, interpolate } from 'remotion';
import type { ReelProps } from './types';

/** قيمة خطية بين نقاط زمنية {t, x}. */
export function valueAt(points: { t: number; x: number }[], t: number): number {
  if (!points.length) return 0.5;
  if (t <= points[0].t) return points[0].x;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (t <= b.t) {
      return interpolate(t, [a.t, b.t], [a.x, b.x], { easing: Easing.inOut(Easing.sin) });
    }
  }
  return points[points.length - 1].x;
}

/**
 * الزوم: انتقال ناعم إلى المستوى الجديد عند كل نقطة، بالتناوب بين «لكمة» سريعة وانزلاق هادئ،
 * مع انجراف بطيء جداً بين النقاط حتى لا تبدو الصورة جامدة.
 */
export function zoomAt(keys: ReelProps['zoom'], t: number): number {
  if (!keys.length) return 1;
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1].t <= t) i++;
  const cur = keys[i];
  const prevScale = i > 0 ? keys[i - 1].scale : cur.scale;
  const transition = i % 2 === 1 ? 0.35 : 0.9;
  const base = interpolate(t, [cur.t, cur.t + transition], [prevScale, cur.scale], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const nextT = keys[i + 1]?.t ?? cur.t + 6;
  const drift = interpolate(t, [cur.t, nextT], [0, 0.02], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return base + drift;
}

/**
 * خفض صوت الموسيقى أثناء الكلام: ينخفض بسرعة قبيل الكلام (attack) ويعود ببطء بعده (release).
 */
export function duckedVolume(
  speech: ReelProps['speech'],
  t: number,
  { volume, duckedVolume }: { volume: number; duckedVolume: number },
  attack = 0.15,
  release = 0.6,
): number {
  let weight = 0; // 1 = كلام كامل
  for (const s of speech) {
    if (t >= s.start && t <= s.end) return duckedVolume;
    if (t < s.start && s.start - t < attack) weight = Math.max(weight, 1 - (s.start - t) / attack);
    if (t > s.end && t - s.end < release) weight = Math.max(weight, 1 - (t - s.end) / release);
    if (s.start > t + attack) break;
  }
  return volume + (duckedVolume - volume) * weight;
}
