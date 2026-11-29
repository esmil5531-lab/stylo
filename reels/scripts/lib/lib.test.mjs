import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestClips, speechDuration } from './select.mjs';
import { hookScore, shortenTitle, pickHookTitle } from './hook.mjs';
import { buildCaptionPages, speechIntervals } from './captions.mjs';
import { cropPath, zoomKeyframes } from './crop.mjs';

// تفريغ مصطنع: جملة كل ~4 ثوانٍ، 8 كلمات بإيقاع 2.5 كلمة/ث
function fakeTranscript(nSegments, { gapEvery = 0, gap = 3 } = {}) {
  const segments = [];
  let t = 0;
  for (let i = 0; i < nSegments; i++) {
    if (gapEvery && i && i % gapEvery === 0) t += gap;
    const words = [];
    for (let k = 0; k < 8; k++) {
      words.push({ text: `كلمة${k}`, start: t, end: t + 0.3, prob: 0.9 });
      t += 0.4;
    }
    const text = (i === 10 ? 'كيف تختارين أفضل فستان للعيد؟ ' : 'هذا كلام عادي عن الموضوع ') + 'نهاية.';
    segments.push({ start: words[0].start, end: words[7].end, text, words });
    t += 0.6;
  }
  return { duration: t, segments };
}

test('speechDuration merges overlapping words with margin', () => {
  const d = speechDuration([{ start: 0, end: 1 }, { start: 1.2, end: 2 }, { start: 5, end: 6 }], 0.15);
  // [−0.15, 2.15] + [4.85, 6.15]
  assert.equal(Math.round(d * 100) / 100, 3.6);
});

test('suggestClips returns non-overlapping clips within 30–60 s of speech', () => {
  const tr = fakeTranscript(60, { gapEvery: 5 });
  const clips = suggestClips(tr, { minSeconds: 30, maxSeconds: 60, count: 3 });
  assert.equal(clips.length, 3);
  for (const c of clips) {
    assert.ok(c.estimatedSeconds >= 30 && c.estimatedSeconds <= 60, String(c.estimatedSeconds));
    assert.ok(c.hookTitle.length > 0);
  }
  for (let i = 1; i < clips.length; i++) assert.ok(clips[i].start >= clips[i - 1].end);
  // المقطع الذي يبدأ بسؤال «كيف…» يجب أن يُختار
  assert.ok(clips.some((c) => c.hookTitle.startsWith('كيف')), JSON.stringify(clips.map((c) => c.hookTitle)));
});

test('suggestClips: short video gives one clip of everything, silence gives none', () => {
  const short = fakeTranscript(5);
  const clips = suggestClips(short, { minSeconds: 30, maxSeconds: 60, count: 3 });
  assert.equal(clips.length, 1);
  assert.equal(clips[0].short, true);
  assert.deepEqual(suggestClips({ duration: 10, segments: [] }, { minSeconds: 30, maxSeconds: 60, count: 3 }), []);
});

test('hookScore prefers questions and hook words', () => {
  assert.ok(hookScore('ليش لازم تنتبهي لهذا الخطأ؟') > hookScore('اليوم الجو جميل في طرابلس'));
  assert.ok(hookScore('أفضل 3 طرق') > 0.3);
});

test('shortenTitle cuts long text and keeps the question mark', () => {
  assert.equal(shortenTitle('كيف تختارين المقاس الصحيح؟'), 'كيف تختارين المقاس الصحيح؟');
  assert.equal(shortenTitle('واحد اثنان ثلاثة أربعة خمسة ستة سبعة ثمانية تسعة', 7), 'واحد اثنان ثلاثة أربعة خمسة ستة سبعة…');
  assert.equal(pickHookTitle([{ text: 'مرحبا بكم.' }, { text: 'سر الأناقة في ثلاث خطوات' }]), 'سر الأناقة في ثلاث خطوات');
});

test('buildCaptionPages: 3–4 words, breaks on pauses and commas, strips punctuation', () => {
  const words = [
    ['أهلاً،', 0, 0.4], ['اليوم', 0.5, 0.8], ['راح', 0.85, 1.0], ['نتكلم', 1.05, 1.4], ['عن', 1.45, 1.6],
    ['الألوان', 1.65, 2.1], ['المناسبة', 2.15, 2.6], ['للصيف.', 2.65, 3.0], ['أول', 4.0, 4.2], ['شي', 4.25, 4.5],
  ].map(([text, start, end]) => ({ text, start, end }));
  const pages = buildCaptionPages(words);
  for (const p of pages) assert.ok(p.words.length <= 5);
  const texts = pages.map((p) => p.words.map((w) => w.text).join(' '));
  assert.ok(!texts.join(' ').includes('،') && !texts.join(' ').includes('.'));
  // الوقفة الطويلة (3.0 → 4.0) تبدأ صفحة جديدة
  assert.equal(pages[pages.length - 1].words[0].text, 'أول');
  assert.deepEqual(speechIntervals(words).map((i) => [i.start, i.end]), [[0, 3.0], [4.0, 4.5]]);
});

test('cropPath ignores jitter inside the dead zone and follows real moves', () => {
  const samples = [];
  for (let i = 0; i < 50; i++) samples.push({ t: i / 5, x: 0.3 + (i % 2 ? 0.02 : -0.02) });
  for (let i = 50; i < 100; i++) samples.push({ t: i / 5, x: i === 70 ? null : 0.7 });
  const path = cropPath({ width: 1920, height: 1080, duration: 20, samples });
  const at = (t) => path.reduce((a, p) => (p.t <= t ? p : a)).x;
  assert.ok(Math.abs(at(5) - 0.3) < 0.03);
  assert.ok(Math.abs(at(19) - 0.7) < 0.02);
  assert.deepEqual(cropPath({ samples: [] }), [{ t: 0, x: 0.5 }]);
});

test('zoomKeyframes are spaced and snap to caption starts', () => {
  const z = zoomKeyframes(20, [3.6, 8.3, 12.1, 16.2]);
  assert.equal(z[0].t, 0);
  assert.ok(z.some((k) => k.t === 3.6));
  for (let i = 1; i < z.length; i++) assert.ok(z[i].t - z[i - 1].t >= 2);
});

test('cropPath holds still until the face moves, then reaches it within ~1.5 s', () => {
  const samples = [];
  for (let i = 0; i < 100; i++) samples.push({ t: i / 5, x: i < 50 ? 0.3 : 0.75 });
  const path = cropPath({ samples });
  const at = (t) => {
    let a = path[0];
    for (const p of path) if (p.t <= t) a = p;
    const b = path.find((p) => p.t > t) ?? a;
    return b === a ? a.x : a.x + ((b.x - a.x) * (t - a.t)) / (b.t - a.t);
  };
  assert.ok(Math.abs(at(9.5) - 0.3) < 0.005, `drifted early: ${at(9.5)}`);
  assert.ok(Math.abs(at(11.5) - 0.75) < 0.03, `too slow: ${at(11.5)}`);
});
