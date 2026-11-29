#!/usr/bin/env node
// تجهيز مصنع الريلز مرة واحدة: بيئة Python (faster-whisper + auto-editor + OpenCV) وفحص FFmpeg.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, run, venvBin, which } from './lib/proc.mjs';

const ok = (m) => console.log(`\u001b[32m✓\u001b[0m ${m}`);
const bad = (m) => console.log(`\u001b[31m✗\u001b[0m ${m}`);

async function findPython() {
  for (const cmd of process.platform === 'win32' ? ['py', 'python', 'python3'] : ['python3', 'python']) {
    try {
      const { stdout, stderr } = await run(cmd, ['--version'], { capture: true });
      const v = (stdout || stderr).match(/(\d+)\.(\d+)/);
      if (v && (Number(v[1]) > 3 || Number(v[2]) >= 9)) return cmd;
    } catch {}
  }
  return null;
}

let failed = false;
for (const tool of ['ffmpeg', 'ffprobe']) {
  if (await which(tool)) ok(tool);
  else {
    bad(`${tool} غير مثبت — ثبّتيه (Windows: winget install ffmpeg · macOS: brew install ffmpeg · Linux: apt install ffmpeg)`);
    failed = true;
  }
}

if (!venvBin('python') && !venvBin('python3')) {
  const py = await findPython();
  if (!py) {
    bad('Python 3.9+ غير مثبت.');
    process.exit(1);
  }
  console.log(`إنشاء البيئة .venv بـ ${py}…`);
  await run(py, ['-m', 'venv', path.join(ROOT, '.venv')]);
}
const pip = venvBin('pip') ?? venvBin('pip3');
console.log('تثبيت faster-whisper و auto-editor و OpenCV…');
await run(pip, ['install', '-q', '-r', path.join(ROOT, 'requirements.txt')]);
ok('Python: faster-whisper, auto-editor, opencv');

fs.mkdirSync(path.join(ROOT, 'assets', 'music'), { recursive: true });
if (failed) process.exit(1);
console.log('\nجاهز. ضع الفيديوهات في مجلد «LY MOBILE خام» على سطح المكتب (والموسيقى في assets/music) ثم: npm run make-reels');
console.log('للتأكد من المجلدين: npm run folders');
console.log('(أول تشغيل يحمّل نموذج Whisper مرة واحدة؛ لا يُرفع أي فيديو إلى أي مكان.)');
