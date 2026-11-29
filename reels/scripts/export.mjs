#!/usr/bin/env node
// ينسخ مصنع الريلز إلى مجلد مستقل (خارج أي مستودع) ليعمل محلياً وحده:
//   npm run export -- "C:\Users\<اسمك>\Documents\LY MOBILE Reels"
// ثم في المجلد الجديد: npm install && npm run setup && npm run make-reels
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/proc.mjs';

const target = process.argv[2];
if (!target) {
  console.error('حدّد المجلد: npm run export -- "<المسار>"');
  process.exit(1);
}
const dest = path.resolve(target);
if (dest.startsWith(ROOT + path.sep) || dest === ROOT) {
  console.error('اختر مجلداً خارج مجلد الأداة الحالي.');
  process.exit(1);
}
if (fs.existsSync(dest) && fs.readdirSync(dest).length) {
  console.error(`المجلد موجود وليس فارغاً: ${dest}`);
  process.exit(1);
}
// لا يُنسخ: المكتبات (تُثبَّت من جديد)، الملفات المؤقتة، الخطة، ولا أي موسيقى
const SKIP = new Set(['node_modules', '.venv', '.work', 'plan.json', 'raw_videos', 'final_reels', '__pycache__']);
fs.cpSync(ROOT, dest, {
  recursive: true,
  filter: (src) => {
    const rel = path.relative(ROOT, src);
    if (!rel) return true;
    const first = rel.split(path.sep)[0];
    if (SKIP.has(first) || rel.split(path.sep).includes('__pycache__')) return false;
    if (rel.startsWith(path.join('assets', 'music') + path.sep) && !rel.endsWith('README.md')) return false;
    return true;
  },
});
console.log(`✓ نُسخت الأداة إلى: ${dest}`);
console.log('التالي (مرة واحدة):');
console.log(`  cd "${dest}"`);
console.log('  npm install');
console.log('  npm run setup');
console.log('ثم: npm run make-reels');
