import { useState } from 'react';

import { useLocateMapsLink, useSetStoreLocation } from '@/api/hooks';
import type { AdminStore } from '@/api/types';

import { Badge, ErrorAlert } from './ui';

type Point = { lat: number; lng: number };

/**
 * «موقع المتجر على خرائط قوقل»: the store's exact pin, which the driver opens to drive to the store.
 * Set by pasting the link from Google Maps «مشاركة», or from the current position while standing
 * in the store. Saves on its own (not with the form). `storeId` null = the signed-in store itself.
 */
export function StoreLocationField({ store, storeId }: { store: AdminStore; storeId: string | null }) {
  const locate = useLocateMapsLink();
  const save = useSetStoreLocation();
  const [link, setLink] = useState('');
  const [current, setCurrent] = useState<{ location: Point | null; mapsLink: string | null; mapsUrl: string | null }>({
    location: store.location,
    mapsLink: store.mapsLink ?? null,
    mapsUrl: store.mapsUrl,
  });
  const [geoError, setGeoError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const busy = locate.isPending || save.isPending;

  /** mapsLink: the pasted link (kept with or without a pin), null = remove it, undefined = keep it. */
  const store_ = (location: Point | null, mapsLink?: string | null) => {
    setSaved(false);
    save.mutate(
      { storeId, location, mapsLink },
      {
        onSuccess: (r) => {
          setCurrent({ location: r.location, mapsLink: r.mapsLink, mapsUrl: r.mapsUrl });
          setSaved(true);
          setLink('');
        },
      },
    );
  };

  const fromLink = () => {
    setGeoError(null);
    if (!link.trim()) return;
    // Every Google Maps link is accepted: with its pin when Google gives it, else the link itself.
    locate.mutate(link.trim(), { onSuccess: (r) => store_(r.location, r.link ?? null) });
  };

  const fromHere = () => {
    setGeoError(null);
    locate.reset();
    if (!('geolocation' in navigator)) {
      setGeoError('المتصفح لا يدعم تحديد الموقع، الصق رابط خرائط قوقل بدلاً من ذلك');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => store_({ lat: p.coords.latitude, lng: p.coords.longitude }, null),
      () => setGeoError('لم نتمكن من معرفة موقعك. اسمح للمتصفح بالوصول إلى الموقع، أو الصق رابط خرائط قوقل'),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  return (
    <div className="store-location full">
      <div className="field-label">موقع المتجر على خرائط قوقل</div>
      <p className="field-hint">يفتحه المندوب ليصل إلى المتجر ويستلم الطلب مباشرة.</p>
      {current.location || current.mapsLink ? (
        <div className="store-location-set">
          {current.location ? (
            <Badge tone="green">الموقع محدد</Badge>
          ) : (
            <Badge tone="green">رابط خرائط قوقل محفوظ</Badge>
          )}
          <a className="btn btn-ghost btn-sm" href={current.mapsUrl ?? '#'} target="_blank" rel="noreferrer">
            فتح في خرائط قوقل للتأكد
          </a>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => store_(null, null)}>
            إزالة الموقع
          </button>
        </div>
      ) : (
        <div className="alert alert-info">لم يُحدَّد بعد — سيبحث المندوب بالعنوان المكتوب.</div>
      )}
      <div className="store-location-paste">
        <input
          className="input"
          dir="ltr"
          inputMode="url"
          placeholder="https://maps.app.goo.gl/… أو 32.8872, 13.1913"
          aria-label="الصق رابط موقع المتجر من خرائط قوقل أو إحداثياته"
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            setSaved(false);
          }}
        />
        <button type="button" className="btn btn-primary" disabled={busy || !link.trim()} onClick={fromLink}>
          {current.location || current.mapsLink ? 'تحديث من الرابط' : 'حفظ من الرابط'}
        </button>
      </div>
      <p className="field-hint">
        تُقبل كل الطرق: رابط «مشاركة» من تطبيق خرائط قوقل (maps.app.goo.gl)، أو الرابط من شريط المتصفح، أو
        الإحداثيات (اضغط مطولاً على مكان المتجر وانسخها، مثل 32.8872, 13.1913).
      </p>
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={fromHere}>
        تحديد موقعي الحالي (وأنا داخل المتجر)
      </button>
      {saved && (
        <div className="alert alert-info">
          {current.location ? 'تم حفظ موقع المتجر ✓' : 'تم حفظ رابط خرائط قوقل ✓ — يفتحه المندوب كما هو'}
        </div>
      )}
      {geoError && <div className="field-error">{geoError}</div>}
      <ErrorAlert error={locate.error ?? save.error} />
    </div>
  );
}
