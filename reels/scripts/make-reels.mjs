#!/usr/bin/env node
// مصنع الريلز — يقرأ من مجلد الإدخال وينتج الريلز في مجلد الإخراج (محلياً بالكامل، بدون أي رفع).
//
//   npm run make-reels                 يحلّل كل الفيديوهات وينتج ريلاً واحداً: الأقوى الذي لم يُنتج بعد
//   npm run make-reels -- --all        ينتج كل المقاطع المقترحة التي لم تُنتج بعد
//   npm run make-reels -- --plan-only  الاقتراحات فقط → plan.json (للمراجعة والتعديل)
//   npm run make-reels -- --plan plan.json   ينتج المقاطع المفعّلة في خطة معدّلة يدوياً
//   npm run folders                    يعرض مجلدَي الإدخال والإخراج اللذين وجدهما على سطح المكتب
//   خيارات: --profile ly-mobile|stylo  --input <مسار>  --output <مسار>  --count 2  --only <اسم>
//           --model medium  --font cairo|brand  --no-music  --force  --clean
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { suggestClips } from './lib/select.mjs';
import { buildCaptionPages, speechIntervals } from './lib/captions.mjs';
import { cropPath, zoomKeyframes } from './lib/crop.mjs';
import { ROOT, run, venvBin, probe, which, findBrowser } from './lib/proc.mjs';
import { desktopCandidates, findDesktopFolders } from './lib/desktop.mjs';
import { classifyTopic, detectModel, detectCallouts, phoneHook, postCaption } from './lib/phone.mjs';
import { normaliseArabic } from './lib/arabic.mjs';
import { toSrt } from './lib/srt.mjs';

const VIDEO_EXT = new Set(['.mp4', '.mov', '.mkv', '.m4v', '.webm', '.avi']);
const MUSIC_EXT = new Set(['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.flac']);
const WORK = path.join(ROOT, '.work');
const PUBLIC = path.join(WORK, 'public');
const MUSIC = path.join(ROOT, 'assets', 'music');
const PLAN_FILE = path.join(ROOT, 'plan.json');
const PRODUCED_FILE = path.join(WORK, 'produced.json');

const { values: args } = parseArgs({
  options: {
    'plan-only': { type: 'boolean', default: false },
    plan: { type: 'string' },
    all: { type: 'boolean', default: false },
    folders: { type: 'boolean', default: false },
    profile: { type: 'string' },
    input: { type: 'string' },
    output: { type: 'string' },
    count: { type: 'string' },
    only: { type: 'string' },
    model: { type: 'string' },
    font: { type: 'string' },
    'no-music': { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
    clean: { type: 'boolean', default: false },
  },
});

const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'reels.config.json'), 'utf8'));
if (args.count) config.clips.perVideo = Number(args.count);
if (args.model) config.whisper.model = args.model;
const profileName = args.profile ?? config.profile ?? 'ly-mobile';
const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles', `${profileName}.json`), 'utf8'));
const font = args.font ?? profile.font ?? config.style.font ?? 'cairo';

const log = (...m) => console.log('\u001b[36m[reels]\u001b[0m', ...m);
const step = (id, msg) => console.log(`\u001b[33m  ↳ ${id}\u001b[0m ${msg}`);
const fail = (msg) => {
  console.error(`\u001b[31m✗\u001b[0m ${msg}`);
  process.exit(1);
};

let IN;
let OUT;

async function main() {
  if (args.clean) {
    fs.rmSync(WORK, { recursive: true, force: true });
    log('حُذفت الملفات المؤقتة (.work).');
    return;
  }
  ({ input: IN, output: OUT } = resolveFolders());
  log(`الإدخال:  ${IN}`);
  log(`الإخراج:  ${OUT}`);
  log(`الملف الشخصي: ${profile.name}`);
  if (args.folders) return;

  await checkTools();
  for (const d of [WORK, PUBLIC, MUSIC]) fs.mkdirSync(d, { recursive: true });

  let clips;
  if (args.plan) {
    const plan = JSON.parse(fs.readFileSync(path.resolve(args.plan), 'utf8'));
    clips = plan.clips.filter((c) => c.enabled !== false);
    log(`الخطة من ${args.plan}: ${clips.length} مقطع مفعّل.`);
  } else {
    const plan = await buildPlan();
    fs.writeFileSync(PLAN_FILE, JSON.stringify(plan, null, 2));
    printPlan(plan);
    if (args['plan-only']) {
      log(`الخطة في ${PLAN_FILE}`);
      log('عدّل hookTitle أو start/end أو enabled ثم: npm run make-reels -- --plan plan.json');
      return;
    }
    const pending = plan.clips.filter((c) => !c.produced).sort((a, b) => b.score - a.score);
    clips = args.all ? pending : pending.slice(0, 1);
    if (!clips.length) {
      log('كل المقاطع المقترحة أُنتجت من قبل. أضف فيديوهات جديدة إلى مجلد الإدخال، أو استخدم --force لإعادة الإنتاج.');
      return;
    }
    if (!args.all) log(`إنتاج ريل واحد أولاً (الأقوى): ${clips[0].id}`);
  }

  prepareFonts();
  const music = listMusic();
  if (!music.length && !args['no-music']) log('لا توجد موسيقى في assets/music — سيُنتج الريل بدون موسيقى خلفية.');

  const jobs = [];
  for (const [i, clip] of clips.entries()) {
    try {
      jobs.push(await prepareClip(clip, args['no-music'] ? null : music[i % (music.length || 1)] ?? null));
    } catch (e) {
      console.error(`\u001b[31m✗ ${clip.id}:\u001b[0m ${e.message}`);
    }
  }
  if (!jobs.length) process.exit(1);
  await renderAll(jobs);

  if (!args.all && !args.plan) {
    const left = JSON.parse(fs.readFileSync(PLAN_FILE, 'utf8')).clips.filter((c) => !c.produced && !isProduced(c)).length;
    if (left) log(`بقي ${left} مقطع مقترح — شغّل الأمر مرة أخرى للريل التالي، أو: npm run make-reels -- --all`);
  }
}

// ───────────────────────── المجلدات ─────────────────────────

function resolveFolders() {
  const spec = {
    input: args.input ?? process.env.REELS_INPUT ?? config.folders?.input ?? 'raw_videos',
    output: args.output ?? process.env.REELS_OUTPUT ?? config.folders?.output ?? 'final_reels',
  };
  const wantedOnDesktop = Object.fromEntries(
    Object.entries(spec).filter(([, s]) => s && typeof s === 'object' && s.desktop).map(([k, s]) => [k, s.desktop]),
  );
  const result = {};
  if (Object.keys(wantedOnDesktop).length) {
    const candidates = desktopCandidates();
    const found = findDesktopFolders(candidates, wantedOnDesktop);
    if (!found.ok) {
      const lines = [`لم يُعثر على ${found.missing.map((k) => `«${wantedOnDesktop[k]}»`).join(' و ')} على سطح المكتب.`];
      lines.push(`بحثت في: ${found.searched.length ? found.searched.join(' | ') : candidates.join(' | ')}`);
      for (const n of found.nearMisses) {
        lines.push(`يوجد مجلد قريب الاسم: «${n.found}» (${n.reason}) — أعد تسميته إلى «${n.wanted}» بالضبط.`);
      }
      lines.push('أو حدّد المسار مباشرة: npm run make-reels -- --input "<مسار>" --output "<مسار>"');
      fail(lines.join('\n  '));
    }
    Object.assign(result, found.folders);
  }
  for (const [k, s] of Object.entries(spec)) {
    if (result[k]) continue;
    const p = path.resolve(ROOT, String(s));
    if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) fail(`المجلد غير موجود: ${p}`);
    result[k] = p;
  }
  if (path.resolve(result.input) === path.resolve(result.output)) fail('مجلد الإدخال والإخراج هما نفس المجلد.');
  return result;
}

// ───────────────────────── أدوات ─────────────────────────

async function checkTools() {
  const missing = [];
  if (!(await which('ffmpeg'))) missing.push('ffmpeg');
  if (!(await which('ffprobe'))) missing.push('ffprobe');
  if (!venvBin('python') && !venvBin('python3')) missing.push('Python venv (.venv)');
  if (!venvBin('auto-editor')) missing.push('auto-editor');
  if (!fs.existsSync(path.join(ROOT, 'node_modules', 'remotion'))) missing.push('node_modules (Remotion)');
  if (missing.length) fail(`ناقص: ${missing.join('، ')}\n  شغّل أولاً: npm install ثم npm run setup`);
}

const python = () => venvBin('python') ?? venvBin('python3');

function slugFor(file) {
  const base = path.parse(file).name;
  const ascii = base.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 32);
  const hash = crypto.createHash('sha1').update(base).digest('hex').slice(0, 6);
  return ascii ? `${ascii}-${hash}` : `video-${hash}`;
}

const clipKey = (c) => `${c.source}|${c.start}|${c.end}`;
function readProduced() {
  try {
    return JSON.parse(fs.readFileSync(PRODUCED_FILE, 'utf8'));
  } catch {
    return {};
  }
}
const isProduced = (c) => {
  const p = readProduced()[clipKey(c)];
  return !!p && fs.existsSync(p);
};

async function transcribe(input, output) {
  const w = config.whisper;
  await run(python(), [
    path.join(ROOT, 'python', 'transcribe.py'), input, output,
    '--model', w.model, '--language', w.language, '--device', w.device,
  ]);
  return JSON.parse(fs.readFileSync(output, 'utf8'));
}

/** تفريغ الفيديو الكامل، مخزّن مؤقتاً حسب حجم الملف وتاريخه والنموذج. */
async function transcribeCached(file, dir) {
  const st = fs.statSync(file);
  const key = `${st.size}-${Math.round(st.mtimeMs)}-${config.whisper.model}-${config.whisper.language}`;
  const out = path.join(dir, 'transcript.json');
  const keyFile = path.join(dir, 'transcript.key');
  if (!args.force && fs.existsSync(out) && fs.existsSync(keyFile) && fs.readFileSync(keyFile, 'utf8') === key) {
    return JSON.parse(fs.readFileSync(out, 'utf8'));
  }
  const tr = await transcribe(file, out);
  fs.writeFileSync(keyFile, key);
  return tr;
}

/** دمج عميق بسيط للإعدادات (الكائنات تُدمج، القيم والمصفوفات تُستبدل). */
function merge(base, ...over) {
  const out = structuredClone(base);
  for (const o of over) {
    if (!o) continue;
    for (const [k, v] of Object.entries(o)) {
      if (v === undefined) continue;
      out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' ? merge(out[k], v) : v;
    }
  }
  return out;
}

const relevanceWords = (profile.relevanceWords ?? []).map(normaliseArabic);
function relevance(text) {
  if (!relevanceWords.length) return 0;
  const t = ` ${normaliseArabic(text)} `;
  return Math.min(1, relevanceWords.filter((w) => t.includes(w)).length / 5);
}

// ───────────────────────── 1) الاقتراح ─────────────────────────

async function buildPlan() {
  let files = fs.readdirSync(IN).filter((f) => VIDEO_EXT.has(path.extname(f).toLowerCase()) && !f.startsWith('.')).sort();
  if (args.only) files = files.filter((f) => f === args.only || f.includes(args.only));
  if (!files.length) {
    log(`لا توجد فيديوهات في ${IN} (${[...VIDEO_EXT].join(' ')}).`);
    process.exit(0);
  }
  const clips = [];
  for (const file of files) {
    const full = path.join(IN, file);
    const slug = slugFor(file);
    const dir = path.join(WORK, slug);
    fs.mkdirSync(dir, { recursive: true });
    let info;
    try {
      info = await probe(full);
    } catch (e) {
      log(`تخطّي ${file}: لا يمكن قراءته (${e.message.split('\n')[0]}).`);
      continue;
    }
    log(`${file} — ${info.width}×${info.height}، ${info.duration.toFixed(1)} ث`);
    if (!info.hasAudio || !info.hasVideo) {
      log(`  تخطّي: ${!info.hasAudio ? 'لا يوجد صوت' : 'لا يوجد فيديو'}.`);
      continue;
    }
    step(slug, 'تفريغ الصوت بالكلمة (Whisper)…');
    const tr = await transcribeCached(full, dir);
    const picks = suggestClips(tr, {
      minSeconds: config.clips.minSeconds,
      maxSeconds: config.clips.maxSeconds,
      count: config.clips.perVideo,
      hookWords: profile.hookWords,
      bonus: relevance,
    });
    if (!picks.length) log('  لم يُعثر على كلام كافٍ لريل.');
    picks.forEach((p, i) => {
      const id = `${slug}-${i + 1}`;
      const { key: topicKey } = classifyTopic(p.text, profile.topics, profile.defaultTopic);
      const topic = profile.topics[topicKey] ?? Object.values(profile.topics)[0];
      const model = detectModel(p.text);
      const seed = parseInt(crypto.createHash('sha1').update(id).digest('hex').slice(0, 6), 16);
      const hook = phoneHook({ segments: p.segments, topic, model, hookWords: profile.hookWords, maxWords: config.hook.maxWords, seed });
      const clip = {
        id,
        source: file,
        enabled: true,
        start: p.start,
        end: p.end,
        estimatedSeconds: p.estimatedSeconds,
        score: p.score,
        topic: topicKey,
        topicLabel: topic.label ?? null,
        editing: topic.editing ?? null,
        model,
        hookTitle: hook.text,
        hookSource: hook.source,
        text: p.text,
        breakdown: p.breakdown,
      };
      clip.produced = isProduced(clip) && !args.force;
      clips.push(clip);
    });
  }
  return { createdAt: new Date().toISOString(), profile: profileName, input: IN, output: OUT, clips };
}

function printPlan(plan) {
  log(`المقترح: ${plan.clips.length} ريل`);
  for (const c of [...plan.clips].sort((a, b) => b.score - a.score)) {
    console.log(
      `  ${c.produced ? '✓' : '•'} ${c.id}  [${fmtTime(c.start)} → ${fmtTime(c.end)}] ≈${Math.round(c.estimatedSeconds)} ث  درجة ${c.score.toFixed(2)}` +
        `  ${c.topicLabel ? `«${c.topicLabel}»` : ''}${c.model ? ` · ${c.model}` : ''}\n    العنوان: «${c.hookTitle}»${c.editing ? `\n    الأسلوب: ${c.editing}` : ''}`,
    );
  }
}

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ───────────────────────── 2) تجهيز المقطع ─────────────────────────

function settingsFor(clip) {
  const topic = profile.topics[clip.topic] ?? {};
  const base = merge(config, { style: profile.style });
  const eff = merge(base, { style: topic.style, zoom: topic.zoom, music: topic.music, captions: topic.captions, silence: topic.silence });
  eff.style.font = font;
  return { eff, topic };
}

async function prepareClip(clip, musicFile) {
  const src = path.join(IN, clip.source);
  if (!fs.existsSync(src)) throw new Error(`الملف غير موجود: ${src}`);
  const slug = slugFor(clip.source);
  const tmp = path.join(WORK, slug, clip.id);
  const pub = path.join(PUBLIC, 'jobs', clip.id);
  fs.mkdirSync(tmp, { recursive: true });
  fs.mkdirSync(pub, { recursive: true });
  const { eff, topic } = settingsFor(clip);
  const fps = eff.render.fps;
  if (clip.editing) step(clip.id, `الأسلوب: «${clip.topicLabel}» — ${clip.editing}`);

  // أ) القص الدقيق (هامش صغير قبل وبعد حتى لا تُبتر الكلمات)
  step(clip.id, `قص ${fmtTime(clip.start)} → ${fmtTime(clip.end)}`);
  const cut = path.join(tmp, 'cut.mkv');
  const start = Math.max(0, clip.start - 0.2);
  await run('ffmpeg', [
    '-y', '-v', 'error', '-ss', String(start), '-i', src, '-t', String(clip.end - start + 0.5),
    '-map', '0:v:0', '-map', '0:a:0', '-vf', `fps=${fps}`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14',
    '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', cut,
  ]);

  // ب) حذف الصمت (auto-editor) لإيقاع سريع
  step(clip.id, 'حذف فترات الصمت (auto-editor)…');
  const edited = path.join(tmp, 'edited.mkv');
  const s = eff.silence;
  await run(venvBin('auto-editor'), [
    cut, '-o', edited, '--edit', `audio:threshold=${s.threshold}`, '--margin', s.margin,
    '--smooth', `${s.minCut},0.1s`, '-c:v', 'libx264', '-crf', '14', '-c:a', 'pcm_s16le', '--no-open', '--progress', 'none',
  ], { quiet: true });

  // ج) تنقية الصوت + loudnorm بمرورين (قياس ثم تطبيق خطي)
  step(clip.id, 'تنقية الصوت وتوحيد مستواه (loudnorm)…');
  const a = eff.audio;
  const pre = ['highpass=f=80', 'lowpass=f=14000', ...(a.denoise ? ['afftdn=nf=-25'] : [])].join(',');
  const target = `I=${a.loudness}:TP=${a.truePeak}:LRA=${a.lra}`;
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-i', edited, '-af', `${pre},loudnorm=${target}:print_format=json`, '-f', 'null', '-'], { capture: true });
  const m = JSON.parse(stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1));
  const clipFile = path.join(pub, 'clip.mp4');
  await run('ffmpeg', [
    '-y', '-v', 'error', '-i', edited,
    '-af', `${pre},loudnorm=${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=48000`,
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', clipFile,
  ]);
  const info = await probe(clipFile);

  // د) تفريغ المقطع النهائي (التوقيتات تغيّرت بعد حذف الصمت)
  step(clip.id, `تفريغ المقطع النهائي (${info.duration.toFixed(1)} ث)…`);
  const tr = await transcribe(clipFile, path.join(tmp, 'words.json'));
  const words = tr.segments.flatMap((sg) => sg.words);

  // هـ) تتبّع الوجه لإعادة التأطير
  step(clip.id, 'تتبّع وجه المتحدث (Smart Crop 9:16)…');
  const trackFile = path.join(tmp, 'face.json');
  await run(python(), [path.join(ROOT, 'python', 'facetrack.py'), clipFile, trackFile], { quiet: true });
  const track = JSON.parse(fs.readFileSync(trackFile, 'utf8'));
  const ys = track.samples.filter((x) => x.x != null).map((x) => x.y).sort((p, q) => p - q);
  const faceY = ys.length ? ys[Math.floor(ys.length / 2)] : 0.4;

  // و) الموسيقى
  let musicSrc = null;
  if (musicFile) {
    const name = `music/${path.basename(musicFile)}`;
    fs.mkdirSync(path.join(PUBLIC, 'music'), { recursive: true });
    fs.copyFileSync(musicFile, path.join(PUBLIC, name));
    musicSrc = name;
  }

  const pages = buildCaptionPages(words, eff.captions);
  const callouts = detectCallouts(words);
  const props = {
    fps,
    durationInFrames: Math.max(1, Math.floor(info.duration * fps)),
    video: { src: `jobs/${clip.id}/clip.mp4`, width: info.width, height: info.height },
    captions: pages,
    hook: { text: clip.hookTitle, seconds: eff.hook.seconds },
    crop: cropPath(track),
    faceY,
    zoom: zoomKeyframes(info.duration, pages.map((p) => p.start), eff.zoom),
    music: { src: musicSrc, volume: eff.music.volume, duckedVolume: eff.music.duckedVolume },
    speech: speechIntervals(words),
    style: eff.style,
    topic: topic.label ? { label: topic.label } : null,
    callouts,
    watermark: profile.watermark ?? null,
  };
  fs.writeFileSync(path.join(tmp, 'props.json'), JSON.stringify(props));
  return { clip, props, words, duration: info.duration, topic, tmp };
}

function prepareFonts() {
  const dest = path.join(PUBLIC, 'fonts');
  fs.mkdirSync(dest, { recursive: true });
  const sources = [
    ...['IBMPlexSansArabic_700Bold.ttf', 'IBMPlexSansArabic_600SemiBold.ttf'].map((f) => path.join(ROOT, 'assets', 'fonts', f)),
    ...['cairo-arabic-700-normal.woff2', 'cairo-arabic-800-normal.woff2'].map((f) => path.join(ROOT, 'node_modules', '@fontsource', 'cairo', 'files', f)),
  ];
  for (const from of sources) {
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dest, path.basename(from)));
  }
  if (!['brand', 'cairo'].includes(font)) fail(`خط غير معروف «${font}» — الخيارات: cairo أو brand.`);
}

function listMusic() {
  if (!fs.existsSync(MUSIC)) return [];
  return fs
    .readdirSync(MUSIC)
    .filter((f) => MUSIC_EXT.has(path.extname(f).toLowerCase()))
    .sort()
    .map((f) => path.join(MUSIC, f));
}

// ───────────────────────── 3) التصيير والتسليم ─────────────────────────

/** اسم ملف واضح وآمن في Windows، ولا يكتب فوق ملف موجود أبداً. */
function outputName(clip, ext) {
  const base = path.parse(clip.source).name;
  const n = clip.id.split('-').pop();
  const label = clip.topicLabel ? ` - ${clip.topicLabel}` : '';
  const safe = `${base} - ريل ${n}${label}`.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  let name = `${safe}${ext}`;
  for (let i = 2; fs.existsSync(path.join(OUT, name)); i++) name = `${safe} (${i})${ext}`;
  return path.join(OUT, name);
}

/** نقل آمن (يعمل أيضاً بين قرصين مختلفين). */
function moveFile(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

async function renderAll(jobs) {
  const { bundle } = await import('@remotion/bundler');
  const { renderMedia, selectComposition } = await import('@remotion/renderer');
  log('تجميع قالب Remotion…');
  const serveUrl = await bundle({ entryPoint: path.join(ROOT, 'src', 'index.ts'), publicDir: PUBLIC });
  const browserExecutable = findBrowser(config.render.browserExecutable);

  for (const job of jobs) {
    const { clip, props } = job;
    // يُصيَّر في المجلد المؤقت ثم يُنقل: لا يظهر في مجلد الإخراج ملف ناقص أبداً
    const tmpOut = path.join(job.tmp, 'render.mp4');
    const composition = await selectComposition({ serveUrl, id: 'Reel', inputProps: props, browserExecutable, logLevel: 'error' });
    let last = -1;
    await renderMedia({
      composition,
      serveUrl,
      codec: 'h264',
      crf: config.render.crf,
      audioCodec: 'aac',
      audioBitrate: '192k',
      pixelFormat: 'yuv420p',
      outputLocation: tmpOut,
      inputProps: props,
      browserExecutable,
      concurrency: config.render.concurrency,
      chromiumOptions: { gl: 'swangle' },
      logLevel: 'error',
      onProgress: ({ progress }) => {
        const pct = Math.floor(progress * 10) * 10;
        if (pct !== last) {
          last = pct;
          process.stdout.write(`\r\u001b[33m  ↳ ${clip.id}\u001b[0m تصيير ${pct}%   `);
        }
      },
    });
    process.stdout.write('\n');
    const outFile = outputName(clip, '.mp4');
    moveFile(tmpOut, outFile);
    // نص المنشور (للنسخ عند الرفع) بجانب الريل
    const caption = postCaption({ hook: clip.hookTitle, topic: job.topic, model: clip.model, hashtags: profile.hashtags, callouts: props.callouts });
    fs.writeFileSync(outFile.replace(/\.mp4$/, '.txt'), `${caption}\n`);
    // التفاصيل والترجمة المنفصلة تبقى في .work (مجلد الإخراج للريلز فقط)
    fs.writeFileSync(path.join(job.tmp, 'reel.srt'), toSrt(props.captions));
    fs.writeFileSync(
      path.join(job.tmp, 'reel.json'),
      JSON.stringify({ ...clip, output: outFile, seconds: Math.round(job.duration * 10) / 10, callouts: props.callouts, transcript: job.words.map((w) => w.text).join(' ') }, null, 2),
    );
    const produced = readProduced();
    produced[clipKey(clip)] = outFile;
    fs.writeFileSync(PRODUCED_FILE, JSON.stringify(produced, null, 2));
    log(`✓ ${outFile} (${job.duration.toFixed(1)} ث)`);
  }
  log(`انتهى: ${jobs.length} ريل في ${OUT}`);
}

main().catch((e) => fail(e.stack || e.message));
