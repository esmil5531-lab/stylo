#!/usr/bin/env node
// مصنع الريلز: raw_videos/ → final_reels/
//
//   npm run make-reels                       يقترح أقوى المقاطع وينتجها كلها
//   npm run make-reels -- --plan-only        يكتب الاقتراحات في final_reels/plan.json فقط (للمراجعة والتعديل)
//   npm run make-reels -- --plan final_reels/plan.json   ينتج من خطة معدّلة يدوياً
//   خيارات: --count 2  --only <اسم الملف>  --model medium  --no-music  --font cairo  --force
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { suggestClips } from './lib/select.mjs';
import { buildCaptionPages, speechIntervals } from './lib/captions.mjs';
import { cropPath, zoomKeyframes } from './lib/crop.mjs';
import { ROOT, run, venvBin, probe, which, findBrowser } from './lib/proc.mjs';
import { toSrt } from './lib/srt.mjs';

const VIDEO_EXT = new Set(['.mp4', '.mov', '.mkv', '.m4v', '.webm', '.avi']);
const MUSIC_EXT = new Set(['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.flac']);
const RAW = path.join(ROOT, 'raw_videos');
const OUT = path.join(ROOT, 'final_reels');
const WORK = path.join(ROOT, '.work');
const PUBLIC = path.join(WORK, 'public');
const MUSIC = path.join(ROOT, 'assets', 'music');

const { values: args } = parseArgs({
  options: {
    'plan-only': { type: 'boolean', default: false },
    plan: { type: 'string' },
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
if (args.font) config.style.font = args.font;

const log = (...m) => console.log('\u001b[36m[reels]\u001b[0m', ...m);
const step = (id, msg) => console.log(`\u001b[33m  ↳ ${id}\u001b[0m ${msg}`);

async function main() {
  if (args.clean) {
    fs.rmSync(WORK, { recursive: true, force: true });
    log('حُذفت الملفات المؤقتة (.work).');
    return;
  }
  await checkTools();
  for (const d of [RAW, OUT, WORK, PUBLIC, MUSIC]) fs.mkdirSync(d, { recursive: true });

  let plan;
  if (args.plan) {
    plan = JSON.parse(fs.readFileSync(path.resolve(args.plan), 'utf8'));
    log(`الخطة من ${args.plan}: ${plan.clips.filter((c) => c.enabled !== false).length} مقطع مفعّل.`);
  } else {
    plan = await buildPlan();
    const planFile = path.join(OUT, 'plan.json');
    fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
    printPlan(plan);
    log(`الخطة محفوظة في ${path.relative(process.cwd(), planFile)} — عدّلي العنوان أو التوقيت أو enabled ثم: npm run make-reels -- --plan final_reels/plan.json`);
    if (args['plan-only']) return;
  }

  const clips = plan.clips.filter((c) => c.enabled !== false);
  if (!clips.length) {
    log('لا توجد مقاطع للإنتاج.');
    return;
  }

  prepareFonts();
  const music = listMusic();
  if (!music.length && !args['no-music']) log('لا توجد موسيقى في assets/music — ستُنتج الريلز بدون موسيقى خلفية.');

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
}

// ───────────────────────── أدوات ─────────────────────────

async function checkTools() {
  const missing = [];
  if (!(await which('ffmpeg'))) missing.push('ffmpeg');
  if (!(await which('ffprobe'))) missing.push('ffprobe');
  if (!venvBin('python') && !venvBin('python3')) missing.push('Python venv (.venv)');
  if (!venvBin('auto-editor')) missing.push('auto-editor');
  if (!fs.existsSync(path.join(ROOT, 'node_modules', 'remotion'))) missing.push('node_modules (Remotion)');
  if (missing.length) {
    console.error(`ناقص: ${missing.join('، ')}\nشغّلي أولاً: npm run setup`);
    process.exit(1);
  }
}

const python = () => venvBin('python') ?? venvBin('python3');

function slugFor(file) {
  const base = path.parse(file).name;
  const ascii = base.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 32);
  const hash = crypto.createHash('sha1').update(base).digest('hex').slice(0, 6);
  return ascii ? `${ascii}-${hash}` : `video-${hash}`;
}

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

// ───────────────────────── 1) الاقتراح ─────────────────────────

async function buildPlan() {
  let files = fs.readdirSync(RAW).filter((f) => VIDEO_EXT.has(path.extname(f).toLowerCase())).sort();
  if (args.only) files = files.filter((f) => f === args.only || f.includes(args.only));
  if (!files.length) {
    log(`لا توجد فيديوهات في ${path.relative(process.cwd(), RAW) || RAW} (${[...VIDEO_EXT].join(' ')}).`);
    process.exit(0);
  }
  const clips = [];
  for (const file of files) {
    const full = path.join(RAW, file);
    const slug = slugFor(file);
    const dir = path.join(WORK, slug);
    fs.mkdirSync(dir, { recursive: true });
    const info = await probe(full);
    log(`${file} — ${info.width}×${info.height}, ${info.duration.toFixed(1)} ث`);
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
    });
    if (!picks.length) log('  لم يُعثر على كلام كافٍ لريل.');
    picks.forEach((p, i) =>
      clips.push({
        id: `${slug}-${i + 1}`,
        source: file,
        enabled: true,
        start: p.start,
        end: p.end,
        estimatedSeconds: p.estimatedSeconds,
        score: p.score,
        hookTitle: p.hookTitle,
        text: p.text,
        breakdown: p.breakdown,
      }),
    );
  }
  return { createdAt: new Date().toISOString(), clips };
}

function printPlan(plan) {
  log(`المقترح: ${plan.clips.length} ريل`);
  for (const c of plan.clips) {
    console.log(
      `  • ${c.id}  [${fmtTime(c.start)} → ${fmtTime(c.end)}] ≈${Math.round(c.estimatedSeconds)} ث  درجة ${c.score.toFixed(2)}\n    «${c.hookTitle}»`,
    );
  }
}

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ───────────────────────── 2) تجهيز المقطع ─────────────────────────

async function prepareClip(clip, musicFile) {
  const src = path.join(RAW, clip.source);
  const slug = slugFor(clip.source);
  const tmp = path.join(WORK, slug, clip.id);
  const pub = path.join(PUBLIC, 'jobs', clip.id);
  fs.mkdirSync(tmp, { recursive: true });
  fs.mkdirSync(pub, { recursive: true });
  const fps = config.render.fps;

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
  const s = config.silence;
  await run(venvBin('auto-editor'), [
    cut, '-o', edited, '--edit', `audio:threshold=${s.threshold}`, '--margin', s.margin,
    '--smooth', `${s.minCut},0.1s`, '-c:v', 'libx264', '-crf', '14', '-c:a', 'pcm_s16le', '--no-open', '--progress', 'none',
  ], { quiet: true });

  // ج) تنقية الصوت + loudnorm بمرورين (قياس ثم تطبيق خطي)
  step(clip.id, 'تنقية الصوت وتوحيد مستواه (loudnorm)…');
  const a = config.audio;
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

  const pages = buildCaptionPages(words, config.captions);
  const props = {
    fps,
    durationInFrames: Math.max(1, Math.floor(info.duration * fps)),
    video: { src: `jobs/${clip.id}/clip.mp4`, width: info.width, height: info.height },
    captions: pages,
    hook: { text: clip.hookTitle, seconds: config.hook.seconds },
    crop: cropPath(track),
    faceY,
    zoom: zoomKeyframes(info.duration, pages.map((p) => p.start), config.zoom),
    music: { src: musicSrc, volume: config.music.volume, duckedVolume: config.music.duckedVolume },
    speech: speechIntervals(words),
    style: config.style,
  };
  fs.writeFileSync(path.join(tmp, 'props.json'), JSON.stringify(props));
  return { clip, props, words, duration: info.duration };
}

function prepareFonts() {
  const dest = path.join(PUBLIC, 'fonts');
  fs.mkdirSync(dest, { recursive: true });
  const sources = [
    // خط هوية ستايلو من brand/fonts في المستودع
    ...['IBMPlexSansArabic_700Bold.ttf', 'IBMPlexSansArabic_600SemiBold.ttf'].map((f) => path.resolve(ROOT, '..', 'brand', 'fonts', f)),
    ...['cairo-arabic-700-normal.woff2', 'cairo-arabic-800-normal.woff2'].map((f) => path.join(ROOT, 'node_modules', '@fontsource', 'cairo', 'files', f)),
  ];
  for (const from of sources) {
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dest, path.basename(from)));
  }
  if (config.style.font === 'brand' && !fs.existsSync(path.join(dest, 'IBMPlexSansArabic_700Bold.ttf'))) {
    log('لم يُعثر على خط الهوية (brand/fonts) — سيُستخدم خط Cairo.');
    config.style.font = 'cairo';
  }
  if (!['brand', 'cairo'].includes(config.style.font)) {
    log(`خط غير معروف «${config.style.font}» — الخيارات: brand أو cairo. سيُستخدم brand.`);
    config.style.font = 'brand';
  }
}

function listMusic() {
  if (!fs.existsSync(MUSIC)) return [];
  return fs
    .readdirSync(MUSIC)
    .filter((f) => MUSIC_EXT.has(path.extname(f).toLowerCase()))
    .sort()
    .map((f) => path.join(MUSIC, f));
}

// ───────────────────────── 3) التصيير (Remotion) ─────────────────────────

async function renderAll(jobs) {
  const { bundle } = await import('@remotion/bundler');
  const { renderMedia, selectComposition } = await import('@remotion/renderer');
  log('تجميع قالب Remotion…');
  const serveUrl = await bundle({
    entryPoint: path.join(ROOT, 'src', 'index.ts'),
    publicDir: PUBLIC,
  });
  const browserExecutable = findBrowser(config.render.browserExecutable);

  for (const job of jobs) {
    const { clip, props } = job;
    const outFile = path.join(OUT, `${clip.id}.mp4`);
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
      outputLocation: outFile,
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
    fs.writeFileSync(path.join(OUT, `${clip.id}.srt`), toSrt(props.captions));
    fs.writeFileSync(
      path.join(OUT, `${clip.id}.json`),
      JSON.stringify(
        {
          id: clip.id,
          source: clip.source,
          sourceStart: clip.start,
          sourceEnd: clip.end,
          seconds: Math.round(job.duration * 10) / 10,
          hookTitle: clip.hookTitle,
          score: clip.score,
          transcript: job.words.map((w) => w.text).join(' '),
        },
        null,
        2,
      ),
    );
    log(`✓ ${path.relative(process.cwd(), outFile)} (${job.duration.toFixed(1)} ث)`);
  }
  log(`انتهى: ${jobs.length} ريل في ${path.relative(process.cwd(), OUT) || OUT}`);
}

main().catch((e) => {
  console.error(`\u001b[31m✗\u001b[0m ${e.stack || e.message}`);
  process.exit(1);
});
