// تطبيع النص العربي للمطابقة: بدون تشكيل، أ/إ/آ → ا، ة → ه، ى → ي
const HARAKAT = /[ً-ْٰـ]/g;

export function normaliseArabic(text) {
  return String(text)
    .replace(HARAKAT, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

/** علامات نهاية الجملة (عربية ولاتينية). */
export const SENTENCE_END = /[.!?؟…]["»”)]*$/;
/** فاصلة أو نهاية جملة: مكان طبيعي لقطع سطر الترجمة. */
export const CLAUSE_END = /[.!?؟…،,:;؛]["»”)]*$/;

/** يزيل علامات الترقيم من طرفي الكلمة (للعرض في الترجمة). */
export function cleanWord(word) {
  return String(word)
    .trim()
    .replace(/^[\s"«“(\-–—]+/, '')
    .replace(/[\s"»”),.،:;؛!?؟…\-–—]+$/, '');
}

export function countWords(text) {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}
