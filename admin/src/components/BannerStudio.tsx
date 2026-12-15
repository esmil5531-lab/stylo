import { useEffect, useRef, useState } from 'react';

import { errorMessage, uploadImage } from '@/api/client';
import { useStores } from '@/api/hooks';
import type { AdminStore } from '@/api/types';
import {
  BANNER_H,
  BANNER_W,
  bannerBlob,
  drawBanner,
  loadFonts,
  loadImage,
  TEMPLATES,
  type DesignInput,
  type TemplateKey,
} from '@/lib/bannerDesign';
import { IMAGE_ACCEPT, mediaVariant } from '@/lib/media';

import { Field, Icon, Modal } from './ui';

/** What the generator hands to the banner form (the picture is already uploaded). */
export interface BannerDraft {
  imageUrl: string;
  designed: true;
  title: string;
  subtitle: string;
  cta: string;
  /** /store/<slug> when a store was picked. */
  link: string | null;
}

interface Photo {
  url: string;
  img: HTMLImageElement;
  name: string;
}

/**
 * «مولّد البنرات»: pick a template, add photos, write the texts — the banner is drawn live at
 * 1600 × 800 (the shape the app shows designed banners in). Photos are fitted inside their frames
 * whatever their size or shape (never stretched or cropped); a picked store adds its logo (or its
 * written name). «استخدم هذا التصميم» uploads the picture and opens the usual banner form for the
 * link and the schedule.
 */
export function BannerStudio({ onClose, onDone }: { onClose: () => void; onDone: (d: BannerDraft) => void }) {
  const [template, setTemplate] = useState<TemplateKey>('product');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [cta, setCta] = useState('تسوّق الآن');
  const [badge, setBadge] = useState('-30%');
  const [storeId, setStoreId] = useState('');
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [assets, setAssets] = useState<DesignInput['assets']>({ fabric: null, mark: null });
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const stores = useStores({ status: 'active' });
  const store: AdminStore | undefined = stores.data?.find((s) => s.id === storeId);
  const tpl = TEMPLATES.find((t) => t.key === template)!;
  const [minPhotos, maxPhotos] = tpl.photos;

  // Brand fonts + fabric texture + monogram, once.
  useEffect(() => {
    let live = true;
    const base = import.meta.env.BASE_URL;
    void Promise.all([loadFonts(), loadImage(`${base}brand/navy-fabric-wide.jpg`), loadImage(`${base}brand/mark-silver.svg`)]).then(
      ([, fabric, mark]) => {
        if (!live) return;
        setAssets({ fabric, mark });
        setReady(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  // The store's logo (cross-origin needs CORS; without it the written name is drawn instead).
  useEffect(() => {
    let live = true;
    setLogo(null);
    if (store?.logoUrl) {
      void loadImage(mediaVariant(store.logoUrl, 800), true).then((img) => live && setLogo(img));
    }
    return () => {
      live = false;
    };
  }, [store?.logoUrl]);

  // Photos beyond what the template takes are kept but not drawn (switching back shows them again).
  const drawn = photos.slice(0, maxPhotos);

  useEffect(() => {
    if (!ready || !canvas.current) return;
    drawBanner(canvas.current, {
      template,
      photos: drawn.map((p) => p.img),
      title,
      subtitle,
      cta,
      badge,
      store: store ? { name: store.nameAr, logoText: store.logoText || store.nameEn?.toUpperCase() || store.nameAr, logo } : null,
      assets,
    });
  });

  // Free the photos' memory when the dialog closes.
  const photosRef = useRef(photos);
  photosRef.current = photos;
  useEffect(() => () => photosRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const addFiles = async (files: File[]) => {
    setError(null);
    const room = 3 - photos.length;
    for (const file of files.slice(0, Math.max(0, room))) {
      if (!file.type.startsWith('image/')) {
        setError('اختر ملف صورة (JPG أو PNG أو WebP)');
        continue;
      }
      const url = URL.createObjectURL(file);
      const img = await loadImage(url);
      if (!img || !img.naturalWidth) {
        URL.revokeObjectURL(url);
        setError(`تعذّرت قراءة «${file.name}». احفظها بصيغة JPG أو PNG ثم أعد المحاولة`);
        continue;
      }
      setPhotos((list) => (list.length >= 3 ? list : [...list, { url, img, name: file.name }]));
    }
    if (files.length > room) setError('حتى 3 صور للبنر الواحد');
  };

  const removePhoto = (i: number) =>
    setPhotos((list) => {
      URL.revokeObjectURL(list[i]!.url);
      return list.filter((_, j) => j !== i);
    });
  const movePhoto = (i: number, d: number) =>
    setPhotos((list) => {
      const next = [...list];
      const [m] = next.splice(i, 1);
      next.splice(i + d, 0, m!);
      return next;
    });

  const errors = {
    title: title.trim().length < 2 ? 'اكتب عنوان البنر' : null,
    photos: drawn.length < minPhotos ? (minPhotos === 1 ? 'أضف صورة واحدة على الأقل' : `أضف ${minPhotos} صور على الأقل`) : null,
    store: template === 'store' && !store ? 'اختر المتجر' : null,
  };

  const use = async () => {
    setSubmitted(true);
    if (Object.values(errors).some(Boolean) || !canvas.current) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await bannerBlob(canvas.current);
      const img = await uploadImage(blob, 'banner');
      onDone({
        imageUrl: img.url,
        designed: true,
        title: title.trim(),
        subtitle: subtitle.trim(),
        cta: cta.trim(),
        link: store ? `/store/${store.slug}` : null,
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const show = (e: string | null) => (submitted ? e : null);

  return (
    <Modal
      title="تصميم بنر من قالب"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn btn-primary" disabled={busy || !ready} onClick={() => void use()}>
            {busy ? 'جارٍ الحفظ…' : 'استخدم هذا التصميم'}
          </button>
        </>
      }
    >
      <div className="studio">
        <div className="studio-canvas">
          <canvas ref={canvas} width={BANNER_W} height={BANNER_H} aria-label="معاينة البنر المصمَّم" />
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          المعاينة بالمقاس الحقيقي للبنر في التطبيق ({BANNER_W}×{BANNER_H}). الصور تُصغَّر وتُوضع داخل إطارها تلقائياً دون تمطيط أو قص.
        </p>

        <div className="studio-templates" role="radiogroup" aria-label="القالب">
          {TEMPLATES.map((t) => (
            <button
              key={t.key}
              type="button"
              role="radio"
              aria-checked={template === t.key}
              className={`studio-template${template === t.key ? ' is-on' : ''}`}
              onClick={() => setTemplate(t.key)}
            >
              <span className="strong">{t.label}</span>
              <span className="muted small">{t.hint}</span>
            </button>
          ))}
        </div>

        <div className="form-grid">
          <Field label={`الصور (${drawn.length} من ${maxPhotos})`} error={show(errors.photos)} full group>
            <div className="studio-photos">
              {photos.map((p, i) => (
                <div key={p.url} className={`studio-photo${i >= maxPhotos ? ' is-off' : ''}`}>
                  <img src={p.url} alt={p.name} />
                  <div className="studio-photo-tools">
                    <button type="button" className="btn btn-ghost btn-sm" disabled={i === 0} onClick={() => movePhoto(i, -1)} aria-label="تقديم الصورة">
                      ▶
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={i === photos.length - 1} onClick={() => movePhoto(i, 1)} aria-label="تأخير الصورة">
                      ◀
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => removePhoto(i)} aria-label="إزالة الصورة">
                      ✕
                    </button>
                  </div>
                </div>
              ))}
              {photos.length < 3 && (
                <button type="button" className="studio-add" onClick={() => fileInput.current?.click()}>
                  <Icon name="plus" size={20} />
                  <span>إضافة صورة</span>
                </button>
              )}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept={IMAGE_ACCEPT}
              multiple
              hidden
              onChange={(e) => {
                void addFiles(Array.from(e.target.files ?? []));
                e.target.value = '';
              }}
            />
          </Field>
          <Field
            label="المتجر"
            required={template === 'store'}
            error={show(errors.store)}
            hint={store ? (store.logoUrl ? 'يُضاف شعار المتجر تلقائياً' : 'لا يوجد شعار مرفوع — يظهر اسم المتجر') : 'اختياري — يضيف شعار المتجر ويفتح الزر صفحته'}
          >
            <select className="input" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
              <option value="">بدون متجر</option>
              {stores.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nameAr}
                </option>
              ))}
            </select>
          </Field>
          {template === 'sale' && (
            <Field label="شارة الخصم" hint="مثل: -30% أو خصم 50%">
              <input className="input" value={badge} maxLength={10} onChange={(e) => setBadge(e.target.value)} />
            </Field>
          )}
          <Field label="العنوان" required error={show(errors.title)} full>
            <input className="input" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="الوصف" hint="اختياري">
            <input className="input" value={subtitle} maxLength={90} onChange={(e) => setSubtitle(e.target.value)} />
          </Field>
          <Field label="نص الزر" hint="اختياري، مثل: تسوّق الآن">
            <input className="input" value={cta} maxLength={24} onChange={(e) => setCta(e.target.value)} />
          </Field>
        </div>
        {error && <div className="alert alert-error">{error}</div>}
      </div>
    </Modal>
  );
}
