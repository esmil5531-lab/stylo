import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WIN = process.platform === 'win32';

/** يشغّل أمراً ويعيد stdout/stderr؛ يرمي خطأً واضحاً عند الفشل. */
export function run(cmd, args, { capture = false, quiet = false, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => {
      out += d;
      if (!capture && !quiet) process.stdout.write(d);
    });
    child.stderr.on('data', (d) => {
      err += d;
      if (!capture && !quiet) process.stderr.write(d);
    });
    child.on('error', (e) => reject(new Error(`تعذّر تشغيل ${cmd}: ${e.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout: out, stderr: err });
      else reject(new Error(`${path.basename(cmd)} انتهى بالرمز ${code}\n${err.slice(-2000)}`));
    });
  });
}

export function venvBin(name) {
  const dir = path.join(ROOT, '.venv', WIN ? 'Scripts' : 'bin');
  const file = path.join(dir, WIN ? `${name}.exe` : name);
  return fs.existsSync(file) ? file : null;
}

export async function which(cmd) {
  try {
    await run(cmd, ['-version'], { capture: true });
    return true;
  } catch {
    return false;
  }
}

export async function probe(file) {
  const { stdout } = await run(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { capture: true },
  );
  const info = JSON.parse(stdout);
  const v = info.streams.find((s) => s.codec_type === 'video');
  const a = info.streams.find((s) => s.codec_type === 'audio');
  let width = v ? Number(v.width) : 0;
  let height = v ? Number(v.height) : 0;
  // فيديوهات الجوال: الدوران محفوظ كبيانات وصفية
  const rotation = Math.abs(Number(v?.tags?.rotate ?? v?.side_data_list?.find((d) => d.rotation != null)?.rotation ?? 0));
  if (rotation === 90 || rotation === 270) [width, height] = [height, width];
  return { duration: Number(info.format.duration), width, height, hasVideo: !!v, hasAudio: !!a };
}

/** مسار متصفح Chromium للتصيير: الإعداد، ثم متغيّر البيئة، ثم متصفح Playwright إن وُجد، وإلا يحمّله Remotion. */
export function findBrowser(configured) {
  const candidates = [configured, process.env.REMOTION_BROWSER_EXECUTABLE].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  const pw = process.env.PLAYWRIGHT_BROWSERS_PATH || '/opt/pw-browsers';
  if (fs.existsSync(pw)) {
    for (const d of fs.readdirSync(pw).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse()) {
      const exe = path.join(pw, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}
