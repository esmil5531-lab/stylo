// ملف ترجمة SRT للمنصات التي تقبل ترجمة منفصلة (يوتيوب شورتس، فيسبوك).
const ts = (s) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

export function toSrt(pages) {
  return pages
    .map((p, i) => `${i + 1}\n${ts(p.start)} --> ${ts(p.end + 0.3)}\n‫${p.words.map((w) => w.text).join(' ')}‬\n`)
    .join('\n');
}
