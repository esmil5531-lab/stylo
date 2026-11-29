// اختيار أقوى المقاطع القصيرة (30–60 ثانية بعد حذف الصمت) من تفريغ الفيديو الكامل.
import { hookScore, pickHookTitle } from './hook.mjs';
import { SENTENCE_END } from './arabic.mjs';

/** مجموع زمن الكلام بعد حذف الصمت تقريباً (اتحاد فترات الكلمات مع هامش، كما يفعل auto-editor). */
export function speechDuration(words, margin = 0.15) {
  let total = 0;
  let curS = null;
  let curE = null;
  for (const w of words) {
    const s = w.start - margin;
    const e = w.end + margin;
    if (curE !== null && s <= curE) {
      curE = Math.max(curE, e);
    } else {
      if (curE !== null) total += curE - curS;
      curS = s;
      curE = e;
    }
  }
  if (curE !== null) total += curE - curS;
  return total;
}

function tri(x, lo, peakLo, peakHi, hi) {
  if (x <= lo || x >= hi) return 0;
  if (x < peakLo) return (x - lo) / (peakLo - lo);
  if (x > peakHi) return (hi - x) / (hi - peakHi);
  return 1;
}

/**
 * @param {{segments: Array<{start:number,end:number,text:string,words:Array}>, duration:number}} transcript
 * @param {{minSeconds:number, maxSeconds:number, count:number, margin?:number}} opts
 */
export function suggestClips(transcript, opts) {
  const { minSeconds, maxSeconds, count } = opts;
  const margin = opts.margin ?? 0.15;
  // hookWords: كلمات خطّاف إضافية · bonus(text) → 0..1: ملاءمة المحتوى للحساب (مثلاً كلام عن الهواتف)
  const extra = { hookWords: opts.hookWords ?? [], bonus: opts.bonus ?? null };
  const segs = transcript.segments.filter((s) => s.words?.length);
  if (!segs.length) return [];

  const totalSpeech = speechDuration(segs.flatMap((s) => s.words), margin);
  // فيديو قصير أصلاً: ريل واحد من كل الكلام
  if (totalSpeech < minSeconds) {
    if (totalSpeech < 8) return [];
    return [describe(segs, 0, segs.length - 1, margin, extra, { short: true })];
  }

  const candidates = [];
  for (let i = 0; i < segs.length; i++) {
    const words = [];
    for (let j = i; j < segs.length; j++) {
      words.push(...segs[j].words);
      // لا نقفز فوق فجوة طويلة (تغيير موضوع / توقف تصوير)
      if (j > i && segs[j].start - segs[j - 1].end > 8) break;
      const est = speechDuration(words, margin);
      if (est > maxSeconds) break;
      if (est >= minSeconds) candidates.push(describe(segs, i, j, margin, extra));
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const c of candidates) {
    if (picked.length >= count) break;
    const overlaps = picked.some((p) => c.start < p.end + 2 && c.end > p.start - 2);
    if (!overlaps) picked.push(c);
  }
  return picked.sort((a, b) => a.start - b.start);
}

function describe(segs, i, j, margin, { hookWords = [], bonus = null } = {}, extra = {}) {
  const part = segs.slice(i, j + 1);
  const words = part.flatMap((s) => s.words);
  const start = part[0].start;
  const end = part[part.length - 1].end;
  const raw = end - start;
  const est = speechDuration(words, margin);

  const hook = Math.max(hookScore(part[0].text, hookWords), part[1] ? hookScore(part[1].text, hookWords) * 0.6 : 0);
  const pace = tri(words.length / Math.max(est, 1), 1.2, 2.2, 3.4, 5); // كلمات/ثانية
  const density = Math.min(1, est / Math.max(raw, 1));
  const clarity = words.reduce((a, w) => a + (w.prob ?? 0.8), 0) / words.length;
  const next = segs[j + 1];
  const lastText = part[part.length - 1].text.trim();
  const ending = SENTENCE_END.test(lastText) || !next || next.start - end > 0.7 ? 1 : 0.4;
  const length = 1 - Math.min(1, Math.abs(est - 45) / 30);

  const text = part.map((s) => s.text.trim()).join(' ');
  const relevance = bonus ? Math.max(0, Math.min(1, bonus(text))) : 0;
  const score = 0.3 * hook + 0.2 * pace + 0.15 * density + 0.15 * clarity + 0.1 * ending + 0.1 * length + 0.15 * relevance;
  return {
    start: round(start),
    end: round(end),
    estimatedSeconds: round(est),
    score: round(score),
    breakdown: { hook: round(hook), pace: round(pace), density: round(density), clarity: round(clarity), ending, length: round(length), relevance: round(relevance) },
    hookTitle: pickHookTitle(part, 7, hookWords),
    text,
    segments: part.map((s) => ({ start: s.start, end: s.end, text: s.text })),
    ...extra,
  };
}

const round = (x) => Math.round(x * 1000) / 1000;
