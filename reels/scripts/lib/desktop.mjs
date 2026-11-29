// العثور على سطح المكتب على هذا الجهاز (Windows / OneDrive / macOS / Linux)
// ثم على مجلدَي الإدخال والإخراج بالاسم الحرفي.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// محارف اتجاه غير مرئية قد تدخل اسم المجلد عند كتابته بالعربية
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const HAS_INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;

/** مقارنة «حرفية»: نفس الحروف بالضبط (مع توحيد ترميز يونيكود فقط، فهو لا يُرى). */
export const sameName = (a, b) => a.normalize('NFC') === b.normalize('NFC');

/** مقارنة متسامحة — فقط لاكتشاف الأسماء القريبة وشرح الفرق، لا للقبول. */
export function looseKey(name) {
  return name
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** يشرح لماذا الاسم الموجود لا يطابق المطلوب حرفياً. */
export function explainDifference(found, wanted) {
  const reasons = [];
  if (HAS_INVISIBLE.test(found)) reasons.push('يحتوي محارف اتجاه غير مرئية');
  if (found !== found.trim()) reasons.push('فيه مسافة في البداية أو النهاية');
  if (/\s{2,}/.test(found)) reasons.push('فيه مسافتان متتاليتان');
  if (found.replace(INVISIBLE, '').trim().toLowerCase() === wanted.toLowerCase() && found.trim() !== wanted) {
    reasons.push('اختلاف في الأحرف الكبيرة/الصغيرة');
  }
  if (!reasons.length) reasons.push('اختلاف في كتابة بعض الحروف (أ/ا، ة/ه، ى/ي أو تشكيل)');
  return reasons.join('، ');
}

/** مسار سطح المكتب كما يعرفه Windows (يتبع نقله إلى OneDrive). */
function windowsKnownDesktop() {
  try {
    const out = execFileSync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath('Desktop')"],
      { encoding: 'utf8', timeout: 15000, windowsHide: true },
    );
    return out.trim() || null;
  } catch {
    return null;
  }
}

function xdgDesktop() {
  try {
    return execFileSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8', timeout: 5000 }).trim() || null;
  } catch {
    return null;
  }
}

function subdirs(dir, startsWith, listDir) {
  try {
    return listDir(dir).filter((n) => n.startsWith(startsWith)).map((n) => path.join(dir, n));
  } catch {
    return [];
  }
}

/**
 * كل المواضع المحتملة لسطح المكتب، الأرجح أولاً.
 * المدخلات قابلة للحقن حتى تُختبر الدالة على أي نظام.
 */
export function desktopCandidates({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  knownDesktop = platform === 'win32' ? windowsKnownDesktop() : platform === 'linux' ? xdgDesktop() : null,
  listDir = (d) => fs.readdirSync(d),
} = {}) {
  const names = ['Desktop', 'سطح المكتب'];
  const list = [];
  const add = (p) => p && list.push(p);
  add(knownDesktop);
  if (platform === 'win32') {
    for (const v of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
      if (env[v]) names.forEach((n) => add(path.join(env[v], n)));
    }
    // OneDrive و «OneDrive - اسم الشركة»
    for (const od of subdirs(home, 'OneDrive', listDir)) names.forEach((n) => add(path.join(od, n)));
    names.forEach((n) => add(path.join(env.USERPROFILE || home, n)));
  } else if (platform === 'darwin') {
    names.forEach((n) => add(path.join(home, n)));
    for (const od of subdirs(path.join(home, 'Library', 'CloudStorage'), 'OneDrive', listDir)) {
      names.forEach((n) => add(path.join(od, n)));
    }
  } else {
    names.forEach((n) => add(path.join(home, n)));
  }
  const seen = new Set();
  return list.filter((p) => {
    const k = path.resolve(p).toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * يبحث عن المجلدات المطلوبة (بالاسم الحرفي) في مواضع سطح المكتب.
 * @param {string[]} candidates
 * @param {Record<string,string>} wanted مثل { input: 'LY MOBILE خام', output: 'LY MOBILE جاهز' }
 * @returns {{ ok: boolean, desktop: string|null, folders: Record<string,string>, missing: string[], nearMisses: Array<{key,wanted,found,path,reason}>, searched: string[] }}
 */
export function findDesktopFolders(candidates, wanted, { listDir = (d) => fs.readdirSync(d), isDir = isDirectory } = {}) {
  const searched = [];
  const nearMisses = [];
  let best = null;
  for (const desktop of candidates) {
    let entries;
    try {
      if (!isDir(desktop)) continue;
      entries = listDir(desktop);
    } catch {
      continue;
    }
    searched.push(desktop);
    const folders = {};
    for (const [key, name] of Object.entries(wanted)) {
      const exact = entries.find((e) => sameName(e, name) && isDir(path.join(desktop, e)));
      if (exact) folders[key] = path.join(desktop, exact);
      else {
        for (const e of entries) {
          if (looseKey(e) === looseKey(name) && isDir(path.join(desktop, e))) {
            nearMisses.push({ key, wanted: name, found: e, path: path.join(desktop, e), reason: explainDifference(e, name) });
          }
        }
      }
    }
    const count = Object.keys(folders).length;
    if (!best || count > Object.keys(best.folders).length) best = { desktop, folders };
    if (count === Object.keys(wanted).length) break;
  }
  const folders = best?.folders ?? {};
  const missing = Object.keys(wanted).filter((k) => !folders[k]);
  return { ok: missing.length === 0, desktop: best?.desktop ?? null, folders, missing, nearMisses, searched };
}

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
