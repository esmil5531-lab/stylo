import { useState } from 'react';

import { useDeliveryPricing, useSaveDeliveryOffer, useSetCityCap } from '@/api/hooks';
import type { DeliveryOffer, DeliveryOfferKind, DeliveryOfferState, DeliveryPricingData } from '@/api/types';
import { Async, Badge, Empty, ErrorAlert, Field, Icon, Modal, PageHead } from '@/components/ui';
import { Count, Money, MoneyInput, PercentInput } from '@/components/inputs';
import { dirhamsToInput, formatDateTime, parseLYD } from '@/lib/format';
import { toWesternDigits } from '@/lib/numbers';

const STATE: Record<DeliveryOfferState, { label: string; tone: 'green' | 'amber' | 'gray' | 'red' }> = {
  live: { label: 'ساري', tone: 'green' },
  scheduled: { label: 'مجدول', tone: 'amber' },
  expired: { label: 'منتهي', tone: 'red' },
  stopped: { label: 'موقوف', tone: 'gray' },
};

const KIND: Record<DeliveryOfferKind, string> = {
  free: 'توصيل مجاني',
  fixed: 'رسوم توصيل خاصة',
  percent: 'خصم نسبة من رسوم التوصيل',
};

function OfferValue({ o }: { o: Pick<DeliveryOffer, 'kind' | 'value' | 'minSubtotal'> }) {
  return (
    <>
      {o.kind === 'free' && 'توصيل مجاني'}
      {o.kind === 'fixed' && (
        <>
          توصيل بـ <Money value={o.value} />
        </>
      )}
      {o.kind === 'percent' && <>خصم {o.value}٪ من رسوم التوصيل</>}
      {o.minSubtotal !== null && (
        <>
          {' '}
          للطلبات من <Money value={o.minSubtotal} /> فأكثر
        </>
      )}
    </>
  );
}

/**
 * «التوصيل والعروض» (permission delivery.pricing: general manager + operations manager).
 * The Tripoli «سقف رسوم التوصيل» (one number, no customer pays more) and «عروض التوصيل» for a
 * store or every store for a period. Stylo pays the discount; the store's dues never change.
 */
export function DeliveryPricingPage() {
  const pricing = useDeliveryPricing();
  const save = useSaveDeliveryOffer();
  const [editing, setEditing] = useState<DeliveryOffer | 'new' | null>(null);

  return (
    <div className="stack">
      <PageHead
        title="التوصيل والعروض"
        subtitle="سقف أعلى لرسوم التوصيل في طرابلس، وعروض توصيل مخفّض أو مجاني لمتجر أو لكل المتاجر لفترة محددة. الخصم على حساب ستايلو ولا يغيّر مستحقات المتجر."
        actions={
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            <Icon name="plus" />
            عرض توصيل جديد
          </button>
        }
      />
      <ErrorAlert error={save.error} />
      <Async query={pricing}>
        {(data) => (
          <>
            {data.cities.map((c) => (
              <CityCap key={c.city} city={c.city} maxFee={c.maxFee} stores={data.stores} />
            ))}
            <section className="card">
              <h2 className="card-title">عروض التوصيل</h2>
              <p className="muted small">
                يطبَّق تلقائياً أرخص عرض ساري على سلة الزبون، ولا يزيد السعر أبداً عن رسوم المتجر ولا عن السقف. لإنهاء عرض قبل موعده
                اضغط «إيقاف» — يبقى في السجل مع الطلبات التي استفادت منه.
              </p>
              {data.offers.length === 0 ? (
                <Empty title="لا توجد عروض توصيل" hint="أضف عرضاً لمتجر عنده تخفيضات، أو توصيلاً مجانياً فوق مبلغ معيّن" />
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>العرض</th>
                      <th>المتجر</th>
                      <th>السعر للزبون</th>
                      <th>الفترة</th>
                      <th>الحالة</th>
                      <th>الطلبات · الخصم</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.offers.map((o) => (
                      <tr key={o.id}>
                        <td>
                          <strong>{o.title}</strong>
                        </td>
                        <td>{o.store ? o.store.name : 'كل المتاجر'}</td>
                        <td>
                          <OfferValue o={o} />
                        </td>
                        <td className="small">
                          من {formatDateTime(o.startsAt)}
                          <br />
                          حتى {formatDateTime(o.endsAt)}
                        </td>
                        <td>
                          <Badge tone={STATE[o.state].tone}>{STATE[o.state].label}</Badge>
                        </td>
                        <td>
                          <Count value={o.ordersCount} /> · <Money value={o.discountTotal} />
                        </td>
                        <td>
                          <div className="row">
                            <button className="btn btn-outline btn-sm" onClick={() => setEditing(o)}>
                              تعديل
                            </button>
                            <button
                              className="btn btn-ghost btn-sm"
                              disabled={save.isPending}
                              onClick={() => save.mutate({ id: o.id, isActive: !o.isActive })}
                            >
                              {o.isActive ? 'إيقاف' : 'تفعيل'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            {editing && (
              <OfferForm offer={editing === 'new' ? null : editing} stores={data.stores} onClose={() => setEditing(null)} />
            )}
          </>
        )}
      </Async>
    </div>
  );
}

function CityCap({ city, maxFee, stores }: { city: string; maxFee: number | null; stores: DeliveryPricingData['stores'] }) {
  const set = useSetCityCap();
  const [value, setValue] = useState(maxFee === null ? '' : dirhamsToInput(maxFee));
  const [error, setError] = useState<string | null>(null);
  const local = stores.filter((s) => s.city === city);
  const above = maxFee === null ? [] : local.filter((s) => s.deliveryFee > maxFee);

  const submit = () => {
    const v = parseLYD(value);
    if (v === null) return setError('اكتب المبلغ بالدينار، مثل 10');
    setError(null);
    set.mutate({ city, maxFee: v });
  };

  return (
    <section className="card">
      <h2 className="card-title">سقف رسوم التوصيل في {city}</h2>
      <p className="muted small">
        أعلى رسوم توصيل يدفعها الزبون في {city} مهما كانت رسوم المتجر. المتجر الذي رسومه أقل يبقى على رسومه. اتركه فارغاً لإلغاء السقف.
      </p>
      <ErrorAlert error={set.error} />
      <div className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="السقف" error={error} hint={maxFee === null ? 'لا يوجد سقف الآن' : undefined}>
          <MoneyInput value={value} onChange={setValue} />
        </Field>
        <button className="btn btn-primary" disabled={set.isPending} onClick={submit}>
          حفظ السقف
        </button>
        {maxFee !== null && (
          <button
            className="btn btn-ghost"
            disabled={set.isPending}
            onClick={() => {
              setValue('');
              set.mutate({ city, maxFee: null });
            }}
          >
            إلغاء السقف
          </button>
        )}
      </div>
      {maxFee !== null && (
        <p className="small" style={{ marginTop: 10 }}>
          السقف الحالي: <Money value={maxFee} />
          {above.length > 0 ? (
            <>
              {' '}
              — يخفّض رسوم {above.length} {above.length === 1 ? 'متجر' : 'متاجر'}: {above.map((s) => s.name).join('، ')}
            </>
          ) : (
            ' — كل المتاجر رسومها ضمن السقف'
          )}
        </p>
      )}
    </section>
  );
}

const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function OfferForm({
  offer,
  stores,
  onClose,
}: {
  offer: DeliveryOffer | null;
  stores: DeliveryPricingData['stores'];
  onClose: () => void;
}) {
  const save = useSaveDeliveryOffer();
  const now = new Date();
  const week = new Date(now.getTime() + 7 * 86_400_000);
  const [f, setF] = useState({
    storeId: offer?.store?.id ?? '',
    title: offer?.title ?? '',
    kind: offer?.kind ?? ('free' as DeliveryOfferKind),
    fee: offer?.kind === 'fixed' ? dirhamsToInput(offer.value) : '',
    percent: offer?.kind === 'percent' ? String(offer.value) : '',
    hasMin: offer ? offer.minSubtotal !== null : false,
    min: offer?.minSubtotal != null ? dirhamsToInput(offer.minSubtotal) : '',
    startsAt: toLocalInput(offer?.startsAt ?? now.toISOString()),
    endsAt: toLocalInput(offer?.endsAt ?? week.toISOString()),
    isActive: offer?.isActive ?? true,
  });
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));

  const fee = parseLYD(f.fee);
  const percent = Number(toWesternDigits(f.percent));
  const min = parseLYD(f.min);
  const store = stores.find((s) => s.id === f.storeId);
  const errors = {
    title: f.title.trim().length < 2 ? 'اكتب اسماً قصيراً للعرض، مثل «توصيل مجاني لعرض الشتاء»' : null,
    fee: f.kind === 'fixed' && fee === null ? 'اكتب رسوم التوصيل أثناء العرض' : null,
    percent:
      f.kind === 'percent' && !(Number.isInteger(percent) && percent >= 1 && percent <= 100) ? 'نسبة بين 1 و 100' : null,
    min: f.hasMin && (min === null || min <= 0) ? 'اكتب أقل مبلغ للطلب' : null,
    endsAt: !f.startsAt || !f.endsAt || f.endsAt <= f.startsAt ? 'نهاية العرض بعد بدايته' : null,
  };
  const show = (e: string | null) => (submitted ? e : null);

  const submit = () => {
    setSubmitted(true);
    if (Object.values(errors).some(Boolean)) return;
    save.mutate(
      {
        id: offer?.id,
        storeId: f.storeId || null,
        title: f.title.trim(),
        kind: f.kind,
        value: f.kind === 'fixed' ? fee! : f.kind === 'percent' ? percent : 0,
        minSubtotal: f.hasMin ? min : null,
        startsAt: new Date(f.startsAt).toISOString(),
        endsAt: new Date(f.endsAt).toISOString(),
        isActive: f.isActive,
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Modal
      title={offer ? 'تعديل عرض التوصيل' : 'عرض توصيل جديد'}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn btn-primary" disabled={save.isPending} onClick={submit}>
            حفظ
          </button>
        </>
      }
    >
      <ErrorAlert error={save.error} />
      <div className="form-grid">
        <Field label="اسم العرض" required error={show(errors.title)} hint="يراه الزبون في السلة" full>
          <input className="input" value={f.title} maxLength={60} onChange={(e) => set('title', e.target.value)} autoFocus />
        </Field>
        <Field label="المتجر" hint={store ? `رسوم توصيله الآن: ${dirhamsToInput(store.deliveryFee)} د.ل` : 'يشمل كل المتاجر'}>
          <select className="select" value={f.storeId} onChange={(e) => set('storeId', e.target.value)}>
            <option value="">كل المتاجر</option>
            {stores
              .filter((s) => s.inServiceArea || s.id === f.storeId)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="نوع العرض">
          <select className="select" value={f.kind} onChange={(e) => set('kind', e.target.value as DeliveryOfferKind)}>
            {(Object.keys(KIND) as DeliveryOfferKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND[k]}
              </option>
            ))}
          </select>
        </Field>
        {f.kind === 'fixed' && (
          <Field label="رسوم التوصيل أثناء العرض" required error={show(errors.fee)}>
            <MoneyInput value={f.fee} onChange={(v) => set('fee', v)} />
          </Field>
        )}
        {f.kind === 'percent' && (
          <Field label="نسبة الخصم" required error={show(errors.percent)}>
            <PercentInput value={f.percent} onChange={(v) => set('percent', v)} />
          </Field>
        )}
        <Field label="شرط مبلغ الطلب" full>
          <label className="row small">
            <input type="checkbox" checked={f.hasMin} onChange={(e) => set('hasMin', e.target.checked)} />
            فقط للطلبات فوق مبلغ معيّن (مثل: توصيل مجاني للطلبات من 300 د.ل)
          </label>
        </Field>
        {f.hasMin && (
          <Field label="أقل مبلغ للطلب" required error={show(errors.min)} hint="سعر المنتجات دون التوصيل">
            <MoneyInput value={f.min} onChange={(v) => set('min', v)} />
          </Field>
        )}
        <Field label="يبدأ" required>
          <input className="input" type="datetime-local" value={f.startsAt} onChange={(e) => set('startsAt', e.target.value)} />
        </Field>
        <Field label="ينتهي" required error={show(errors.endsAt)}>
          <input className="input" type="datetime-local" value={f.endsAt} onChange={(e) => set('endsAt', e.target.value)} />
        </Field>
        <Field label="الحالة" full>
          <label className="row small">
            <input type="checkbox" checked={f.isActive} onChange={(e) => set('isActive', e.target.checked)} />
            مفعّل (يظهر للزبائن خلال الفترة)
          </label>
        </Field>
      </div>
    </Modal>
  );
}
