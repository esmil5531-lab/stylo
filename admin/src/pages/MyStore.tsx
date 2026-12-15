import { useState } from 'react';

import { useMyDeliveryPricing, useMyStore, useMyStoreBank, useSaveMyStoreBank, useUpdateMyStore } from '@/api/hooks';
import type { AdminStore, StoreBank } from '@/api/types';
import { IntInput, Money, PhoneInput, phoneToInput } from '@/components/inputs';
import { StoreLocationField } from '@/components/StoreLocation';
import { StoreLogoField } from '@/components/StoreLogo';
import { Async, Badge, Empty, ErrorAlert, Field, PageHead } from '@/components/ui';
import { STORE_STATUS } from '@/lib/constants';
import { normaliseLibyanPhone, parseIntInput, toWesternDigits } from '@/lib/numbers';

/** «إعدادات متجري»: what a store can change about itself. */
export function MyStorePage() {
  const store = useMyStore();
  return (
    <Async query={store}>
      {(s) => (s ? <MyStoreForm key={s.id} store={s} /> : <Empty title="هذه الصفحة لموظفي المتاجر" />)}
    </Async>
  );
}

function MyStoreForm({ store }: { store: AdminStore }) {
  const update = useUpdateMyStore();
  const [f, setF] = useState({
    nameAr: store.nameAr,
    nameEn: store.nameEn ?? '',
    logoText: store.logoText ?? '',
    logoUrl: store.logoUrl ?? '',
    phone: phoneToInput(store.phone),
    district: store.district ?? '',
    addressLine: store.addressLine ?? '',
    prepHours: String(store.prepHours),
  });
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    update.reset();
  };

  const phone = f.phone.trim() ? normaliseLibyanPhone(f.phone) : null;
  const prep = parseIntInput(f.prepHours, 0, 72);
  const errors = {
    nameAr: f.nameAr.trim().length < 2 ? 'اكتب اسم المتجر' : null,
    phone: f.phone.trim() && !phone ? 'رقم ليبي غير صحيح، مثال: 0912345678' : null,
    prepHours: prep === null ? 'من 0 إلى 72 ساعة' : null,
  };
  const show = (e: string | null) => (submitted ? e : null);

  const submit = () => {
    setSubmitted(true);
    if (Object.values(errors).some(Boolean) || prep === null) return;
    update.mutate({
      nameAr: f.nameAr,
      nameEn: f.nameEn || null,
      logoText: f.logoText || null,
      logoUrl: f.logoUrl || null,
      phone: phone ?? null,
      district: f.district || null,
      addressLine: f.addressLine || null,
      prepHours: prep,
    });
  };

  return (
    <div className="stack">
      <PageHead title="إعدادات متجري" subtitle={`${store.nameAr} · ${store.city}`} />

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <section className="card section-card">
            <h2>بيانات المتجر</h2>
            <div className="form-grid">
              <Field label="اسم المتجر بالعربية" required error={show(errors.nameAr)}>
                <input className="input" value={f.nameAr} onChange={(e) => set('nameAr', e.target.value)} />
              </Field>
              <Field label="الاسم بالإنجليزية">
                <input className="input" dir="ltr" value={f.nameEn} onChange={(e) => set('nameEn', e.target.value)} />
              </Field>
              <Field
                label="شعار المتجر"
                hint="اختياري — يُفضّل PNG بخلفية شفافة؛ يظهر كاملاً دون قص في صفحة متجرك والسلة والطلبات"
                full
                group
              >
                <StoreLogoField
                  value={f.logoUrl}
                  onChange={(u) => set('logoUrl', u)}
                  logoText={f.logoText || f.nameEn.toUpperCase() || f.nameAr}
                />
              </Field>
              <Field label="الشعار النصي" hint="يظهر في التطبيق إن لم ترفع صورة الشعار، مثل LAURA">
                <input
                  className="input"
                  dir="ltr"
                  maxLength={12}
                  value={f.logoText}
                  onChange={(e) => set('logoText', e.target.value.toUpperCase())}
                />
              </Field>
              <Field label="هاتف المتجر" error={show(errors.phone)} hint="للتنسيق مع السائقين وخدمة العملاء">
                <PhoneInput value={f.phone} onChange={(v) => set('phone', v)} />
              </Field>
            </div>
          </section>

          {!store.inServiceArea && (
            <div className="alert alert-error" role="alert">
              مدينة متجرك ({store.city}) خارج منطقة التوصيل الحالية لستايلو، لذلك لا يظهر المتجر للزبائن حالياً.
              سيظهر المتجر تلقائياً عند فتح التوصيل في مدينته.
            </div>
          )}

          <section className="card section-card">
            <h2>العنوان والتجهيز</h2>
            <div className="form-grid">
              <Field label="المدينة" hint="يغيّرها فريق ستايلو">
                <div className="readonly-value">{store.city}</div>
              </Field>
              <Field label="الحي / المنطقة">
                <input className="input" value={f.district} onChange={(e) => set('district', e.target.value)} />
              </Field>
              <Field label="العنوان التفصيلي" hint="الشارع وأقرب معلم — يستلم منه السائق" full>
                <input className="input" value={f.addressLine} onChange={(e) => set('addressLine', e.target.value)} />
              </Field>
              <Field
                label="وقت تجهيز الطلب"
                required
                error={show(errors.prepHours)}
                hint="الوقت الذي يحتاجه المتجر قبل أن يستلم المندوب الطلب"
              >
                <IntInput value={f.prepHours} onChange={(v) => set('prepHours', v)} unit="ساعة" />
              </Field>
              <StoreLocationField store={store} storeId={null} />
            </div>
          </section>

          <div className="row">
            <button className="btn btn-primary" onClick={submit} disabled={update.isPending}>
              حفظ الإعدادات
            </button>
            {update.isSuccess && <span className="alert alert-info">تم الحفظ ✓</span>}
          </div>
          <ErrorAlert error={update.error} />

          <BankSection />
        </div>

        <aside className="card section-card">
          <h2>يحددها فريق ستايلو</h2>
          <div className="section-sub">للتعديل تواصل مع فريق ستايلو</div>
          <dl className="kv">
            <dt>حالة المتجر</dt>
            <dd>
              <Badge tone={STORE_STATUS[store.status].tone}>{STORE_STATUS[store.status].label}</Badge>
            </dd>
            <dt>رسوم التوصيل المباشر</dt>
            <dd>
              <Money value={store.deliveryFee} />
            </dd>
          </dl>
          <MyDeliveryOffers fee={store.deliveryFee} />
        </aside>
      </div>
    </div>
  );
}

/**
 * «الحساب البنكي» — where Stylo transfers the store's dues. Any change needs a new check by the
 * general manager («موثّق») before the next transfer.
 */
function BankSection() {
  const bank = useMyStoreBank();
  return <Async query={bank}>{(b) => <BankForm bank={b} />}</Async>;
}

function BankForm({ bank }: { bank: StoreBank }) {
  const save = useSaveMyStoreBank();
  const [f, setF] = useState({
    bankName: bank.bankName ?? '',
    accountName: bank.accountName ?? '',
    iban: bank.iban ?? '',
    accountNumber: bank.accountNumber ?? '',
  });
  const [submitted, setSubmitted] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const errors = {
    bankName: f.bankName.trim().length < 2 ? 'اسم المصرف مطلوب' : null,
    accountName: f.accountName.trim().length < 2 ? 'اسم صاحب الحساب كما في المصرف' : null,
    iban: /^LY\d{23}$/.test(toWesternDigits(f.iban).replace(/[\s-]/g, '').toUpperCase()) ? null : 'الآيبان 25 خانة تبدأ بـ LY',
  };
  const submit = () => {
    setSubmitted(true);
    if (Object.values(errors).some(Boolean)) return;
    save.mutate({ bankName: f.bankName, accountName: f.accountName, iban: f.iban, accountNumber: f.accountNumber.trim() || null });
  };
  const current = save.data ?? bank;
  return (
    <section className="card section-card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>الحساب البنكي لتحويل المستحقات</h2>
        {current.complete && (
          <Badge tone={current.verified ? 'green' : 'amber'}>{current.verified ? 'موثّق من ستايلو' : 'بانتظار توثيق ستايلو'}</Badge>
        )}
      </div>
      <div className="section-sub">يراجع فريق ستايلو أي تعديل قبل التحويل التالي، حمايةً لمستحقاتك.</div>
      <div className="form-grid">
        <Field label="المصرف" required error={submitted ? errors.bankName : null}>
          <input className="input" value={f.bankName} onChange={(e) => set('bankName', e.target.value)} placeholder="مثال: مصرف الجمهورية" />
        </Field>
        <Field label="اسم صاحب الحساب" required error={submitted ? errors.accountName : null}>
          <input className="input" value={f.accountName} onChange={(e) => set('accountName', e.target.value)} />
        </Field>
        <Field label="رقم الآيبان (IBAN)" required error={submitted ? errors.iban : null} hint="25 خانة تبدأ بـ LY، من كشف الحساب">
          <input className="input" dir="ltr" value={f.iban} onChange={(e) => set('iban', e.target.value)} placeholder="LY00 0000 0000 0000 0000 0000 0" />
        </Field>
        <Field label="رقم الحساب (اختياري)">
          <input className="input" dir="ltr" inputMode="numeric" value={f.accountNumber} onChange={(e) => set('accountNumber', e.target.value)} />
        </Field>
      </div>
      <div className="row">
        <button className="btn btn-primary" onClick={submit} disabled={save.isPending}>
          حفظ الحساب البنكي
        </button>
        {save.isSuccess && <span className="alert alert-info">تم الحفظ ✓ — بانتظار توثيق ستايلو</span>}
      </div>
      <ErrorAlert error={save.error} />
    </section>
  );
}

/** The store's delivery cap and offers (read-only; set by Stylo in «التوصيل والعروض», migration 0037). */
function MyDeliveryOffers({ fee }: { fee: number }) {
  const q = useMyDeliveryPricing();
  const data = q.data;
  if (!data) return null;
  const capped = data.cap !== null && data.cap < fee;
  if (!capped && data.offers.length === 0) return null;
  return (
    <div style={{ marginTop: 12 }}>
      <h3 className="small" style={{ fontWeight: 700 }}>عروض التوصيل لزبائنك</h3>
      {capped && (
        <p className="small muted">
          يدفع زبائنك <Money value={data.cap!} /> فقط (سقف رسوم التوصيل في المدينة).
        </p>
      )}
      {data.offers.map((o) => (
        <p key={o.id} className="small">
          <Badge tone={o.state === 'live' ? 'green' : 'amber'}>{o.state === 'live' ? 'ساري' : 'قادم'}</Badge> {o.title}
          {o.allStores ? ' (لكل المتاجر)' : ''} — حتى {new Date(o.endsAt).toLocaleDateString('ar-LY')}
        </p>
      ))}
      <p className="small muted">الخصم على حساب ستايلو ولا يغيّر مستحقاتك.</p>
    </div>
  );
}
