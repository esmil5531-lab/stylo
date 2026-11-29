// تقسيم الكلمات إلى «صفحات» ترجمة من 3–4 كلمات، تُقطع عند الوقفات والفواصل.
import { cleanWord, CLAUSE_END } from './arabic.mjs';

/**
 * @param {Array<{text:string,start:number,end:number}>} words
 * @returns {Array<{start:number,end:number,words:Array<{text:string,start:number,end:number}>}>}
 */
export function buildCaptionPages(words, { maxWords = 4, minWords = 3, maxChars = 24, pauseBreak = 0.45 } = {}) {
  const pages = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    pages.push({ start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const text = cleanWord(w.text);
    if (!text) continue;
    const chars = cur.reduce((a, x) => a + x.text.length + 1, 0) + text.length;
    if (cur.length && (cur.length >= maxWords || chars > maxChars)) flush();
    if (cur.length && w.start - cur[cur.length - 1].end > pauseBreak) flush();
    cur.push({ text, start: w.start, end: w.end });
    const next = words[i + 1];
    const clauseEnd = CLAUSE_END.test(String(w.text).trim());
    if (clauseEnd && cur.length >= Math.min(minWords, 2)) flush();
    else if (next && cur.length >= minWords && next.start - w.end > pauseBreak) flush();
  }
  flush();
  // صفحة من كلمة واحدة يتيمة: ندمجها مع السابقة إن كانت قريبة وفيها مكان
  const merged = [];
  for (const p of pages) {
    const prev = merged[merged.length - 1];
    if (prev && p.words.length === 1 && prev.words.length < maxWords + 1 && p.start - prev.end < pauseBreak) {
      prev.words.push(...p.words);
      prev.end = p.end;
    } else merged.push(p);
  }
  return merged;
}

/** فترات الكلام (لخفض الموسيقى): اتحاد الكلمات مع دمج الفجوات القصيرة. */
export function speechIntervals(words, { joinGap = 0.35 } = {}) {
  const out = [];
  for (const w of words) {
    const last = out[out.length - 1];
    if (last && w.start - last.end <= joinGap) last.end = Math.max(last.end, w.end);
    else out.push({ start: w.start, end: w.end });
  }
  return out;
}
