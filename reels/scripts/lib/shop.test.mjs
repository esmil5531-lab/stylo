import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { desktopCandidates, findDesktopFolders, looseKey } from './desktop.mjs';
import { classifyTopic, detectModel, detectCallouts, findCallouts, phoneHook, postCaption } from './phone.mjs';

const profile = JSON.parse(fs.readFileSync(new URL('../../profiles/ly-mobile.json', import.meta.url), 'utf8'));
const IN = 'LY MOBILE خام';
const OUT = 'LY MOBILE جاهز';

function tmpHome(dirs) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-home-'));
  for (const d of dirs) fs.mkdirSync(path.join(home, d), { recursive: true });
  return home;
}

test('Windows: Desktop moved to OneDrive is found and both folders match exactly', () => {
  const home = tmpHome(['Desktop', `OneDrive/Desktop/${IN}`, `OneDrive/Desktop/${OUT}`]);
  const c = desktopCandidates({ platform: 'win32', env: { USERPROFILE: home, OneDrive: path.join(home, 'OneDrive') }, home, knownDesktop: null });
  const r = findDesktopFolders(c, { input: IN, output: OUT });
  assert.equal(r.ok, true);
  assert.equal(r.desktop, path.join(home, 'OneDrive', 'Desktop'));
  assert.equal(r.folders.input, path.join(home, 'OneDrive', 'Desktop', IN));
  assert.equal(r.folders.output, path.join(home, 'OneDrive', 'Desktop', OUT));
});

test('Windows: "OneDrive - Company" and plain Desktop', () => {
  const home = tmpHome([`OneDrive - LY/Desktop`, `Desktop/${IN}`, `Desktop/${OUT}`]);
  const c = desktopCandidates({ platform: 'win32', env: { USERPROFILE: home }, home, knownDesktop: null });
  assert.ok(c.includes(path.join(home, 'OneDrive - LY', 'Desktop')));
  const r = findDesktopFolders(c, { input: IN, output: OUT });
  assert.equal(r.ok, true);
  assert.equal(r.desktop, path.join(home, 'Desktop'));
});

test('the known Desktop (from Windows) is tried first; macOS and Arabic Desktop names', () => {
  const home = tmpHome([`سطح المكتب/${IN}`, `سطح المكتب/${OUT}`]);
  const c = desktopCandidates({ platform: 'linux', env: {}, home, knownDesktop: null });
  assert.equal(findDesktopFolders(c, { input: IN, output: OUT }).ok, true);
  const mac = desktopCandidates({ platform: 'darwin', env: {}, home: '/Users/a', knownDesktop: null, listDir: () => [] });
  assert.equal(mac[0], path.join('/Users/a', 'Desktop'));
  const win = desktopCandidates({ platform: 'win32', env: { USERPROFILE: 'C:/U' }, home: 'C:/U', knownDesktop: 'D:/Desk', listDir: () => [] });
  assert.equal(win[0], 'D:/Desk');
});

test('names must match exactly: near misses are reported, not accepted', () => {
  const home = tmpHome([`Desktop/${IN} `, `Desktop/\u200F${OUT}`]);
  const r = findDesktopFolders([path.join(home, 'Desktop')], { input: IN, output: OUT });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.sort(), ['input', 'output']);
  const reasons = Object.fromEntries(r.nearMisses.map((n) => [n.key, n.reason]));
  assert.match(reasons.input, /مسافة/);
  assert.match(reasons.output, /غير مرئية/);
  assert.equal(looseKey('LY MOBILE خام '), looseKey('ly mobile خام'));
});

test('a file with the folder name is not a folder', () => {
  const home = tmpHome(['Desktop']);
  fs.writeFileSync(path.join(home, 'Desktop', IN), '');
  const r = findDesktopFolders([path.join(home, 'Desktop')], { input: IN });
  assert.equal(r.ok, false);
});

test('classifyTopic picks the right phone topic', () => {
  const t = (s) => classifyTopic(s, profile.topics).key;
  assert.equal(t('عرض خاص اليوم خصم على ايفون 15 بسعر 3200 دينار متوفر'), 'offer');
  assert.equal(t('الكاميرا الخلفية 200 ميجا بكسل والتصوير الليلي ممتاز والزوم'), 'camera');
  assert.equal(t('البطارية 5000 ملي أمبير وشحن 67 واط تصمد يوم كامل'), 'battery');
  assert.equal(t('المعالج سناب دراجون والرام 12 جيجا والشاشة اموليد 120 هرتز'), 'specs');
  assert.equal(t('نصيحة قبل ما تشتري موبايل انتبه للإعدادات'), 'tips');
  assert.equal(t('كلام عام بدون أي شيء'), 'review');
});

test('detectModel normalises Arabic and Latin names', () => {
  assert.equal(detectModel('اليوم معنا آيفون 16 برو ماكس، الآيفون 16 برو ماكس رهيب'), 'iPhone 16 Pro Max');
  assert.equal(detectModel('جالكسي اس 25 الترا'), 'Galaxy S25 Ultra');
  assert.equal(detectModel('Samsung Galaxy A55 وجالكسي A55'), 'Galaxy A55');
  assert.equal(detectModel('ريدمي نوت ١٤ برو'), 'Redmi Note 14 Pro');
  assert.equal(detectModel('infinix hot 40'), 'Infinix Hot 40');
  assert.equal(detectModel('الكاميرا 200 ميجا بكسل'), null);
});

test('callouts: spoken numbers become timed spec cards', () => {
  const words = [
    ['البطارية', 0, 0.5], ['5000', 0.6, 1.0], ['ملي', 1.05, 1.2], ['أمبير', 1.25, 1.6],
    ['والشحن', 2.0, 2.4], ['67', 4.0, 4.3], ['واط', 4.35, 4.6], ['والسعر', 7.0, 7.4], ['٣٢٠٠', 7.5, 8.0], ['دينار', 8.05, 8.4],
    ['يعني', 9.0, 9.2], ['5000', 9.5, 9.9], ['ملي', 10, 10.2], ['أمبير', 10.2, 10.5],
  ].map(([text, start, end]) => ({ text, start, end }));
  const c = detectCallouts(words);
  assert.deepEqual(c.map((x) => x.text), ['5000 mAh', 'شحن 67W', '3200 د.ل']);
  assert.equal(c[0].t, 0.6);
  assert.deepEqual(findCallouts('شاشة 6.7 انش 120 هرتز وذاكرة 256 جيجا وكاميرا 50MP').map((x) => x.text).sort(), ['120Hz', '256GB', '50MP', '6.7"'].sort());
});

test('phoneHook: strong speaker question wins, otherwise a topic template with the model', () => {
  const strong = phoneHook({ segments: [{ text: 'هل كاميرا الآيفون 16 تستاهل سعرها؟' }], topic: profile.topics.camera, model: 'iPhone 16', hookWords: profile.hookWords });
  assert.equal(strong.source, 'speaker');
  const tpl = phoneHook({ segments: [{ text: 'السلام عليكم' }], topic: profile.topics.camera, model: 'iPhone 16', hookWords: profile.hookWords });
  assert.equal(tpl.source, 'template');
  assert.ok(tpl.text.includes('iPhone 16'));
  const noModel = phoneHook({ segments: [{ text: 'السلام عليكم' }], topic: profile.topics.camera, model: null, seed: 0 });
  assert.ok(!noModel.text.includes('{model}'));
  const cap = postCaption({ hook: tpl.text, topic: profile.topics.camera, model: 'iPhone 16', hashtags: profile.hashtags, callouts: [{ text: '48MP' }] });
  assert.match(cap, /#LY_MOBILE/);
  assert.match(cap, /#iPhone_16/);
  assert.match(cap, /48MP/);
});

test('phoneHook ignores a tail of the previous sentence and a bare model name', () => {
  const topic = profile.topics.battery;
  const tail = phoneHook({ segments: [{ text: 'سنة. البطارية فعلاً من أقوى البطاريات' }], topic, model: 'Galaxy S25', hookWords: profile.hookWords });
  assert.equal(tail.source, 'template');
  const bare = phoneHook({ segments: [{ text: 'جالكسي اس 25 الترا' }], topic, model: 'Galaxy S25 Ultra', hookWords: profile.hookWords });
  assert.equal(bare.source, 'template');
  assert.match(bare.text, /Galaxy S25 Ultra/);
  const q = phoneHook({ segments: [{ text: 'تمام. ليش بطارية الآيفون تخلص بسرعة؟' }], topic, model: null, hookWords: profile.hookWords });
  assert.equal(q.source, 'speaker');
  assert.equal(q.text, 'ليش بطارية الآيفون تخلص بسرعة؟');
});
