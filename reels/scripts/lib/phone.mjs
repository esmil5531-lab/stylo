// منطق محل الهواتف: تصنيف موضوع المقطع، اسم الجهاز، العنوان الجذاب، وبطاقات المواصفات.
import { normaliseArabic, cleanWord, countWords } from './arabic.mjs';
import { hookScore, shortenTitle } from './hook.mjs';

const toLatinDigits = (s) => String(s).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
const norm = (s) => normaliseArabic(toLatinDigits(s));

// ───────── الموضوع ─────────

/**
 * يختار موضوع المقطع من كلمات كل موضوع في الملف الشخصي (+ أنماط المواصفات والأسعار).
 * @returns {{ key: string, scores: Record<string, number> }}
 */
export function classifyTopic(text, topics, fallback = 'review') {
  const t = ` ${norm(text)} `;
  const scores = {};
  for (const [key, topic] of Object.entries(topics)) {
    let s = 0;
    for (const kw of topic.keywords ?? []) {
      const k = norm(kw);
      let from = 0;
      while ((from = t.indexOf(k, from)) !== -1) {
        s += 1;
        from += k.length;
      }
    }
    scores[key] = s;
  }
  for (const c of findCallouts(text)) {
    const k = { camera: 'camera', battery: 'battery', charging: 'battery', price: 'offer' }[c.kind] ?? 'specs';
    if (k in scores) scores[k] += 1.5;
  }
  let key = fallback;
  let best = 0;
  for (const [k, s] of Object.entries(scores)) {
    if (s > best) {
      best = s;
      key = k;
    }
  }
  return { key, scores };
}

// ───────── اسم الجهاز ─────────

const MODEL_PATTERNS = [
  [/(?:iphone|ايفون|افون)\s*(\d{1,2})(\s*(?:pro|برو))?(\s*(?:max|ماكس|plus|بلس))?/, (m) => `iPhone ${m[1]}${m[2] ? ' Pro' : ''}${m[3] ? (/max|ماكس/.test(m[3]) ? ' Max' : ' Plus') : ''}`],
  [/(?:galaxy|جالكسي|جلاكسي|جالاكسي|غالاكسي|سامسونج|سامسونغ|samsung)\s*(s|a|z|m|اس|ايه|زد|ام)\s*(\d{1,3})(\s*(?:ultra|الترا|plus|بلس|\+|fe))?/, (m) => {
    const series = { اس: 'S', ايه: 'A', زد: 'Z', ام: 'M' }[m[1]] ?? m[1].toUpperCase();
    const suf = m[3] ? (/ultra|الترا/.test(m[3]) ? ' Ultra' : /fe/.test(m[3]) ? ' FE' : '+') : '';
    return `Galaxy ${series}${m[2]}${suf}`;
  }],
  [/(?:redmi|ريدمي|ردمي)\s*(note|نوت)?\s*(\d{1,2})(\s*(?:pro|برو))?(\s*(?:plus|بلس|\+))?/, (m) => `Redmi ${m[1] ? 'Note ' : ''}${m[2]}${m[3] ? ' Pro' : ''}${m[4] ? '+' : ''}`],
  [/(?:xiaomi|شاومي|شاओمي)\s*(\d{1,2})(\s*(?:pro|برو|ultra|الترا|t))?/, (m) => `Xiaomi ${m[1]}${m[2] ? ` ${/ultra|الترا/.test(m[2]) ? 'Ultra' : /t/.test(m[2]) ? 'T' : 'Pro'}` : ''}`],
  [/(?:poco|بوكو)\s*(x|f|m|اكس|اف|ام)\s*(\d{1,2})(\s*(?:pro|برو))?/, (m) => `POCO ${({ اكس: 'X', اف: 'F', ام: 'M' }[m[1]] ?? m[1].toUpperCase())}${m[2]}${m[3] ? ' Pro' : ''}`],
  [/(?:honor|هونر|هونور|اونر)\s*(x\d{1,3}|\d{1,3})/, (m) => `Honor ${m[1].toUpperCase()}`],
  [/(?:infinix|انفنكس|انفينكس|انفينيكس)\s*(hot|هوت|note|نوت|zero|زيرو)?\s*(\d{1,2})/, (m) => `Infinix ${m[1] ? ({ هوت: 'Hot', نوت: 'Note', زيرو: 'Zero' }[m[1]] ?? m[1][0].toUpperCase() + m[1].slice(1)) + ' ' : ''}${m[2]}`],
  [/(?:tecno|تكنو|تيكنو)\s*(spark|سبارك|camon|كامون|pova|بوفا)?\s*(\d{1,2})/, (m) => `Tecno ${m[1] ? ({ سبارك: 'Spark', كامون: 'Camon', بوفا: 'Pova' }[m[1]] ?? m[1][0].toUpperCase() + m[1].slice(1)) + ' ' : ''}${m[2]}`],
  [/(?:oppo|اوبو)\s*(reno|رينو|a|ايه)?\s*(\d{1,2})/, (m) => `OPPO ${m[1] ? (/reno|رينو/.test(m[1]) ? 'Reno ' : 'A') : ''}${m[2]}`],
  [/(?:realme|ريلمي)\s*(\d{1,2})(\s*(?:pro|برو))?/, (m) => `realme ${m[1]}${m[2] ? ' Pro' : ''}`],
  [/(?:google pixel|pixel|جوجل بكسل|قوقل بكسل|بيكسل)\s*(\d{1,2})(\s*(?:pro|برو))?/, (m) => `Pixel ${m[1]}${m[2] ? ' Pro' : ''}`],
  [/(?:huawei|هواوي)\s*(nova|نوفا|mate|ميت|p)?\s*(\d{1,2})/, (m) => `Huawei ${m[1] ? ({ نوفا: 'nova ', ميت: 'Mate ' }[m[1]] ?? (m[1] === 'p' ? 'P' : m[1][0].toUpperCase() + m[1].slice(1) + ' ')) : ''}${m[2]}`],
];

/** أكثر جهاز ذُكر في النص (أو null). */
export function detectModel(text) {
  const t = norm(text).replace(/\s+/g, ' ');
  const counts = new Map();
  for (const [re, fmt] of MODEL_PATTERNS) {
    const g = new RegExp(re.source, 'g');
    let m;
    while ((m = g.exec(t))) {
      const name = fmt(m).replace(/\s+/g, ' ').trim();
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  let best = null;
  for (const [name, n] of counts) if (!best || n > best[1]) best = [name, n];
  return best ? best[0] : null;
}

// ───────── بطاقات المواصفات ─────────

const CALLOUTS = [
  { kind: 'battery', re: /(\d{3,5})\s*(?:ملي ?امبير|مللي ?امبير|ميلي ?امبير|mah|ملي امبير)/, fmt: (n) => `${n} mAh` },
  { kind: 'charging', re: /(\d{2,3})\s*(?:واط|w)(?![a-z])/, fmt: (n) => `شحن ${n}W` },
  { kind: 'camera', re: /(\d{1,3})\s*(?:ميجا ?بكسل|ميغا ?بكسل|ميجابيكسل|ميجا ?بيكسل|mp)(?![a-z])/, fmt: (n) => `${n}MP` },
  { kind: 'screen', re: /(\d{2,3})\s*(?:هرتز|هيرتز|hz)/, fmt: (n) => `${n}Hz` },
  { kind: 'memory', re: /(\d{1,4})\s*(?:جيجا|غيغا|جيغا|gb)(?![a-z])/, fmt: (n) => `${n}GB` },
  { kind: 'memory', re: /(\d)\s*(?:تيرا|tb)(?![a-z])/, fmt: (n) => `${n}TB` },
  { kind: 'screen', re: /(\d(?:[.,]\d)?)\s*(?:انش|بوصه|inch)/, fmt: (n) => `${n.replace(',', '.')}"` },
  { kind: 'price', re: /(\d{2,6}(?:[.,]\d{1,3})?)\s*(?:دينار|د\.? ?ل|lyd)/, fmt: (n) => `${n} د.ل` },
];

/** كل القيم في نص واحد (بدون توقيت) — للتصنيف. */
export function findCallouts(text) {
  const t = norm(text);
  const out = [];
  for (const c of CALLOUTS) {
    const g = new RegExp(c.re.source, 'g');
    let m;
    while ((m = g.exec(t))) out.push({ kind: c.kind, text: c.fmt(m[1]) });
  }
  return out;
}

/**
 * بطاقات المواصفات بتوقيتها: تظهر عند نطق الرقم.
 * @param {Array<{text:string,start:number,end:number}>} words
 */
export function detectCallouts(words, { duration = 2.4, minGap = 2.6, repeatAfter = 8 } = {}) {
  const out = [];
  const lastShown = new Map();
  for (let i = 0; i < words.length; i++) {
    if (!/[0-9٠-٩۰-۹]/.test(words[i].text)) continue;
    // نافذة من الكلمة الرقمية وكلمتين بعدها (الرقم والوحدة قد يأتيان منفصلين)
    const windowText = words.slice(i, i + 3).map((w) => w.text).join(' ');
    let hit = null;
    for (const c of CALLOUTS) {
      const m = norm(windowText).match(new RegExp(`^\\s*${c.re.source}`));
      if (m) {
        hit = { kind: c.kind, text: c.fmt(m[1]) };
        break;
      }
    }
    if (!hit) continue;
    const t = words[i].start;
    const prev = out[out.length - 1];
    if (prev && t - prev.t < minGap) continue;
    if (lastShown.has(hit.text) && t - lastShown.get(hit.text) < repeatAfter) continue;
    lastShown.set(hit.text, t);
    out.push({ t: Math.round(t * 1000) / 1000, until: Math.round((t + duration) * 1000) / 1000, ...hit });
  }
  return out;
}

// ───────── العنوان الجذاب ─────────

/**
 * العنوان: جملة المتحدث الأولى إن كانت قوية بذاتها (سؤال/خطّاف واضح)، وإلا قالب الموضوع.
 * @returns {{ text: string, source: 'speaker' | 'template' }}
 */
export function phoneHook({ segments, topic, model, hookWords = [], maxWords = 7, seed = 0 }) {
  // أول جملة كاملة (≥ 4 كلمات) من كلام المتحدث — المقطع قد يبدأ بذيل جملة سابقة
  const sentences = (segments[0]?.text ?? '').split(/(?<=[.!?؟…])\s+/).map((x) => x.trim()).filter(Boolean);
  const first = sentences.find((x) => countWords(x) >= 4) ?? '';
  const n = countWords(first);
  // سؤال حقيقي يكفي؛ الجملة الخبرية يجب أن تكون خطّافاً قوياً جداً، وإلا فقالب الموضوع أجذب
  const strong = n >= 4 && (/[?؟]/.test(first) || hookScore(first, hookWords) >= 0.75);
  if (strong) return { text: shortenTitle(first, maxWords), source: 'speaker' };
  const templates = (topic.hookTemplates ?? []).filter((tpl) => model || !tpl.includes('{model}'));
  if (!templates.length) {
    return { text: shortenTitle(first || segments[0]?.text || '', maxWords), source: 'speaker' };
  }
  const tpl = templates[seed % templates.length];
  return { text: tpl.replace('{model}', model ?? '').replace(/\s+/g, ' ').trim(), source: 'template' };
}

/** نص منشور مقترح (للنسخ عند الرفع). */
export function postCaption({ hook, topic, model, hashtags = [], callouts = [] }) {
  const specs = [...new Set(callouts.map((c) => c.text))].slice(0, 4);
  const lines = [hook];
  if (model) lines.push(`📱 ${model}`);
  if (specs.length) lines.push(specs.map((s) => `• ${s}`).join('\n'));
  if (topic.cta) lines.push(topic.cta);
  const tags = [...hashtags, ...(topic.hashtags ?? [])];
  if (model) tags.push(`#${model.replace(/\s+/g, '_')}`);
  lines.push([...new Set(tags)].join(' '));
  return lines.join('\n\n');
}

export { cleanWord };
