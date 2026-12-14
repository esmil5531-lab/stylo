import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import sharp from 'sharp';

import type { MediaConfig } from '../config.js';
import type { FetchLike } from './media.js';

/**
 * «فحص تخزين الصور» (general manager): checks, step by step, that product photos can be saved and
 * shown, and with `fix` repairs what it safely can.
 *
 * Supabase: the bucket exists (fix = create it, public) → it is public (fix = make it public) → it
 * accepts WebP (fix = add image/webp to its allowed types) → a tiny test photo uploads with the
 * server's service key (which is what real uploads use; it bypasses Storage RLS, so no policy is
 * needed) → the photo opens from its public link without any key (what customers do) → the test
 * file is deleted. Local disk: write + delete a test file.
 *
 * Never returns the service key or the storage URL's secrets — only the bucket name and Arabic steps.
 */

export interface StorageCheckStep {
  key: 'bucket' | 'public' | 'mime' | 'upload' | 'read' | 'cleanup';
  ok: boolean;
  label: string;
  /** Arabic explanation when something is wrong (or what was fixed). */
  detail?: string;
}

export interface StorageCheckResult {
  ok: boolean;
  driver: 'local' | 'supabase';
  bucket: string | null;
  /** What `fix` changed: created, made_public, allowed_webp. */
  fixed: string[];
  steps: StorageCheckStep[];
}

const TIMEOUT_MS = 15_000;

async function testPhoto(): Promise<Buffer> {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: '#0B1F2E' } }).webp().toBuffer();
}

async function bodyText(res: Response | null): Promise<string> {
  if (!res) return '';
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return '';
  }
}

export async function checkMediaStorage(
  cfg: MediaConfig,
  fetchImpl: FetchLike,
  { fix }: { fix: boolean },
): Promise<StorageCheckResult> {
  if (cfg.driver !== 'supabase' || !cfg.supabase) return checkLocal(cfg);

  const { url, serviceKey, bucket } = cfg.supabase;
  const steps: StorageCheckStep[] = [];
  const fixed: string[] = [];
  const headers = { authorization: `Bearer ${serviceKey}`, apikey: serviceKey };
  const call = (path: string, init: RequestInit = {}) =>
    fetchImpl(`${url}/storage/v1/${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => null);
  const json = (method: string, path: string, body: unknown) =>
    call(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const done = () => ({ ok: steps.every((s) => s.ok), driver: 'supabase' as const, bucket, fixed, steps });

  // 1. The bucket exists.
  let res = await call(`bucket/${bucket}`);
  if (!res) {
    steps.push({ key: 'bucket', ok: false, label: `مساحة الصور «${bucket}»`, detail: 'تعذّر الاتصال بـ Supabase Storage' });
    return done();
  }
  if (res.status === 401 || res.status === 403) {
    steps.push({
      key: 'bucket',
      ok: false,
      label: `مساحة الصور «${bucket}»`,
      detail: 'مفتاح الخدمة مرفوض: تأكد من SUPABASE_SERVICE_ROLE_KEY في Vercel (مفتاح service_role لنفس المشروع)',
    });
    return done();
  }
  let info: { public?: boolean; allowed_mime_types?: string[] | null } | null = res.ok ? await res.json().catch(() => null) : null;
  if (!info) {
    if (!fix) {
      steps.push({ key: 'bucket', ok: false, label: `مساحة الصور «${bucket}»`, detail: 'غير موجودة — اضغط «إصلاح تلقائي» لإنشائها' });
      return done();
    }
    const created = await json('POST', 'bucket', { id: bucket, name: bucket, public: true });
    if (!created?.ok) {
      steps.push({
        key: 'bucket',
        ok: false,
        label: `مساحة الصور «${bucket}»`,
        detail: `غير موجودة وتعذّر إنشاؤها (${created?.status ?? 'لا اتصال'}) ${await bodyText(created)}`.trim(),
      });
      return done();
    }
    fixed.push('created');
    info = { public: true, allowed_mime_types: null };
    steps.push({ key: 'bucket', ok: true, label: `مساحة الصور «${bucket}»`, detail: 'لم تكن موجودة — أُنشئت الآن' });
  } else {
    steps.push({ key: 'bucket', ok: true, label: `مساحة الصور «${bucket}»` });
  }

  // 2. Public: customers load photos by their public link, without any key.
  if (info.public) {
    steps.push({ key: 'public', ok: true, label: 'عامة (Public) ليراها الزبائن' });
  } else if (!fix) {
    steps.push({ key: 'public', ok: false, label: 'عامة (Public) ليراها الزبائن', detail: 'المساحة خاصة — الزبائن لن يروا الصور. اضغط «إصلاح تلقائي»' });
  } else {
    const updated = await json('PUT', `bucket/${bucket}`, { public: true });
    if (updated?.ok) {
      fixed.push('made_public');
      steps.push({ key: 'public', ok: true, label: 'عامة (Public) ليراها الزبائن', detail: 'كانت خاصة — جُعلت عامة الآن' });
    } else {
      steps.push({ key: 'public', ok: false, label: 'عامة (Public) ليراها الزبائن', detail: `تعذّر جعلها عامة (${updated?.status ?? 'لا اتصال'})` });
    }
  }

  // 3. WebP allowed (our photos are always WebP).
  const allowed = info.allowed_mime_types ?? null;
  const webpOk = !allowed?.length || allowed.some((t) => t === 'image/webp' || t === 'image/*');
  if (webpOk) {
    steps.push({ key: 'mime', ok: true, label: 'تقبل صور WebP' });
  } else if (!fix) {
    steps.push({ key: 'mime', ok: false, label: 'تقبل صور WebP', detail: `الأنواع المسموحة: ${allowed!.join('، ')} — اضغط «إصلاح تلقائي»` });
  } else {
    const updated = await json('PUT', `bucket/${bucket}`, { public: true, allowed_mime_types: [...allowed!, 'image/webp'] });
    if (updated?.ok) {
      fixed.push('allowed_webp');
      steps.push({ key: 'mime', ok: true, label: 'تقبل صور WebP', detail: 'أُضيف image/webp إلى الأنواع المسموحة' });
    } else {
      steps.push({ key: 'mime', ok: false, label: 'تقبل صور WebP', detail: `تعذّر التعديل (${updated?.status ?? 'لا اتصال'})` });
    }
  }

  // 4. A test photo uploads (same request as a real upload).
  const path = `_check/${randomUUID()}.webp`;
  res = await call(`object/${bucket}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'image/webp', 'x-upsert': 'false' },
    body: new Uint8Array(await testPhoto()),
  });
  if (!res?.ok) {
    steps.push({ key: 'upload', ok: false, label: 'رفع صورة تجريبية', detail: `رُفض الرفع (${res?.status ?? 'لا اتصال'}) ${await bodyText(res)}`.trim() });
    return done();
  }
  steps.push({ key: 'upload', ok: true, label: 'رفع صورة تجريبية' });

  // 5. It opens from the public link without any key (what the customer's phone does).
  const read = await fetchImpl(`${url}/storage/v1/object/public/${bucket}/${path}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  steps.push(
    read?.ok
      ? { key: 'read', ok: true, label: 'فتح الصورة من رابطها العام' }
      : { key: 'read', ok: false, label: 'فتح الصورة من رابطها العام', detail: `لم تُفتح (${read?.status ?? 'لا اتصال'}) — المساحة ليست عامة` },
  );

  // 6. Remove the test file.
  const removed = await json('DELETE', `object/${bucket}`, { prefixes: [path] });
  steps.push(
    removed?.ok
      ? { key: 'cleanup', ok: true, label: 'حذف الصورة التجريبية' }
      : { key: 'cleanup', ok: true, label: 'حذف الصورة التجريبية', detail: `بقي ملف تجريبي صغير في ${path} (لا يضر)` },
  );
  return done();
}

async function checkLocal(cfg: MediaConfig): Promise<StorageCheckResult> {
  const dir = join(resolve(cfg.localDir), '_check');
  const file = join(dir, `${randomUUID()}.webp`);
  const steps: StorageCheckStep[] = [];
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(file, await testPhoto(), { flag: 'wx' });
    steps.push({ key: 'upload', ok: true, label: 'حفظ صورة تجريبية على قرص الخادم' });
  } catch {
    steps.push({ key: 'upload', ok: false, label: 'حفظ صورة تجريبية على قرص الخادم', detail: `لا يمكن الكتابة في ${cfg.localDir}` });
  }
  await rm(file, { force: true }).catch(() => undefined);
  steps.push({ key: 'cleanup', ok: true, label: 'حذف الصورة التجريبية' });
  return { ok: steps.every((s) => s.ok), driver: 'local', bucket: null, fixed: [], steps };
}
