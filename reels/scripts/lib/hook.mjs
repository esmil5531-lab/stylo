// قوة «الخطّاف»: هل تشدّ هذه الجملة المشاهد في أول ثوانٍ؟
import { normaliseArabic, countWords, cleanWord } from './arabic.mjs';

// كلمات تشدّ الانتباه (فصحى + ليبية/خليجية/شامية/مصرية شائعة)، بعد التطبيع
const HOOK_WORDS = [
  'كيف', 'ليش', 'لماذا', 'علاش', 'ليه', 'شنو', 'شن', 'ماذا', 'هل', 'وش', 'ايش',
  'سر', 'اسرار', 'افضل', 'اهم', 'اكبر', 'اسرع', 'اسهل', 'اول', 'اخر',
  'خطا', 'اخطاء', 'غلط', 'انتبه', 'انتبهي', 'تحذير', 'احذر', 'لا تشتري', 'لا تلبس', 'لا تعمل',
  'نصيحه', 'نصايح', 'نصائح', 'طريقه', 'خطوات', 'تريك', 'حيله', 'فكره',
  'مجانا', 'ببلاش', 'رخيص', 'خصم', 'عرض', 'جديد', 'حصري', 'ترند',
  'تخيل', 'تخيلي', 'صدق', 'صدقي', 'معقول', 'محدش', 'ما حد', 'الكل', 'الجميع',
  'لازم', 'يجب', 'مستحيل', 'حقيقه', 'الحقيقه', 'السبب', 'الفرق',
];
const NORMALISED_HOOKS = HOOK_WORDS.map(normaliseArabic);

/** درجة بين 0 و 1. extraWords: كلمات خطّاف إضافية من الملف الشخصي (مثل كلمات الهواتف). */
export function hookScore(text, extraWords = []) {
  const t = ` ${normaliseArabic(text)} `;
  let score = 0;
  let hits = 0;
  const words = extraWords.length ? [...NORMALISED_HOOKS, ...extraWords.map(normaliseArabic)] : NORMALISED_HOOKS;
  for (const w of words) {
    if (t.includes(` ${w} `) || t.includes(` و${w} `) || t.includes(` ال${w} `)) hits += 1;
  }
  score += Math.min(hits, 3) * 0.22;
  if (/[?؟]/.test(text)) score += 0.25;
  if (/[0-9٠-٩]/.test(text)) score += 0.15;
  const n = countWords(text);
  if (n >= 4 && n <= 14) score += 0.15;
  else if (n > 25) score -= 0.15;
  return Math.max(0, Math.min(1, score));
}

/**
 * عنوان قصير (≤ maxWords كلمة) من جمل المقطع: الأولى إن كانت قوية بما يكفي، وإلا الأقوى.
 */
export function pickHookTitle(segments, maxWords = 7, extraWords = []) {
  if (!segments.length) return '';
  const scored = segments.slice(0, 6).map((s, i) => ({ text: s.text, score: hookScore(s.text, extraWords) - i * 0.03 }));
  const best = scored.reduce((a, b) => (b.score > a.score ? b : a));
  const chosen = scored[0].score >= best.score * 0.8 ? scored[0] : best;
  return shortenTitle(chosen.text, maxWords);
}

export function shortenTitle(text, maxWords = 7) {
  const isQuestion = /[?؟]/.test(text);
  // نقطع عند أول نهاية جملة إن وُجدت
  const firstClause = String(text).split(/(?<=[.!?؟…])\s+/)[0];
  const words = firstClause.split(/\s+/).map(cleanWord).filter(Boolean);
  let title = words.slice(0, maxWords).join(' ');
  if (words.length > maxWords) title += '…';
  else if (isQuestion && /[?؟]/.test(firstClause)) title += '؟';
  return title;
}
