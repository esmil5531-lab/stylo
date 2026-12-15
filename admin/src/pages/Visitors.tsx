import { useMemo, useState } from 'react';

import { useMe, useStores, useStoreVisitorReport, useVisitorReport } from '@/api/hooks';
import type { StoreVisitorReport, VisitorReport } from '@/api/types';
import { Count, Num } from '@/components/inputs';
import { useCan } from '@/components/Layout';
import { PieceThumbs } from '@/components/PieceThumbs';
import { PrintButton, PrintHeader } from '@/components/Print';
import { Async, PageHead } from '@/components/ui';
import { formatInt } from '@/lib/numbers';

import { Kpi, libyaToday, niceMax, PRESETS, type Preset, rangeFor, roundedTop, shift, shortDay, weekday } from './Reports';

/**
 * «الزوار والضغطات» (migration 0040). Stylo (`analytics.view`): visitors, the order funnel, peak
 * hours, banners and the most viewed products/stores, plus one store's numbers. A store owner
 * (`analytics.store`): their own store's visits, product views and adds to cart only.
 */

const FUNNEL_LABELS: Record<VisitorReport['funnel'][number]['key'], string> = {
  visited: 'زار المنصة',
  viewedProduct: 'شاهد منتجاً',
  addedToCart: 'أضاف إلى السلة',
  startedCheckout: 'بدأ إتمام الطلب',
  ordered: 'أكمل الطلب',
};

const SCREEN_LABELS: Record<string, string> = {
  home: 'الرئيسية',
  product: 'صفحة منتج',
  store: 'صفحة متجر',
  look: 'صفحة لوك',
  products: 'قائمة المنتجات والبحث',
  categories: 'الأقسام',
  cart: 'السلة',
  checkout: 'إتمام الطلب',
  orders: 'طلباتي',
  account: 'حسابي',
  wishlist: 'المفضلة',
  'shared-cart': 'سلة مشاركة',
  stores: 'المتاجر',
  login: 'تسجيل الدخول',
  legal: 'الصفحات القانونية',
  other: 'صفحات أخرى',
};

const PLATFORM_LABELS = { web: 'الموقع', ios: 'تطبيق آيفون', android: 'تطبيق أندرويد' } as const;

const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toLocaleString('en-US')}٪`);
function Pct({ value }: { value: number | null | undefined }) {
  return (
    <span dir="ltr" className="num">
      {pct(value)}
    </span>
  );
}

export function VisitorsPage() {
  const me = useMe().data;
  const full = useCan('analytics.view');
  const storeCan = useCan('analytics.store');
  const storeTeam = !!me?.store && storeCan;
  const [preset, setPreset] = useState<Preset>('7');
  const [custom, setCustom] = useState(() => ({ from: shift(libyaToday(), -6), to: libyaToday() }));
  const range = rangeFor(preset, custom);
  const report = useVisitorReport(range, full);
  const title = storeTeam ? `زوار متجر «${me?.store?.name}»` : 'الزوار والضغطات';

  return (
    <div className="stack">
      <PageHead
        title={title}
        subtitle="إحصاءات مجهولة الهوية (دون اسم أو رقم هاتف)، حسب أيام وساعات توقيت ليبيا"
        actions={<PrintButton fileName={`STYLO-visitors-${range.from}_${range.to}`} />}
      />
      <PrintHeader title={storeTeam ? title : 'تقرير الزوار والدخول اليومي'} lines={[`الفترة: ${range.from} → ${range.to}`]} />

      <div className="card card-pad range-bar no-print">
        <div className="tabs report-presets">
          {PRESETS.map((p) => (
            <button key={p.key} className={`tab${preset === p.key ? ' active' : ''}`} onClick={() => setPreset(p.key)}>
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <>
            <label className="field">
              <span className="field-label">من</span>
              <input
                type="date"
                className="input"
                dir="ltr"
                value={custom.from}
                max={custom.to}
                onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
              />
            </label>
            <label className="field">
              <span className="field-label">إلى</span>
              <input
                type="date"
                className="input"
                dir="ltr"
                value={custom.to}
                min={custom.from}
                max={libyaToday()}
                onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
              />
            </label>
          </>
        )}
      </div>

      {full ? (
        <>
          <Async query={report}>{(r) => <FullReport r={r} />}</Async>
          <StoreSection range={range} pick />
        </>
      ) : storeTeam ? (
        <StoreSection range={range} />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- the full report (Stylo)

function FullReport({ r }: { r: VisitorReport }) {
  const s = r.summary;
  const [dailyTable, setDailyTable] = useState(false);
  const [hourTable, setHourTable] = useState(false);
  const peakHours = useMemo(
    () =>
      r.hourly
        .map((n, h) => ({ h, n }))
        .filter((x) => x.n > 0)
        .sort((a, b) => b.n - a.n)
        .slice(0, 3),
    [r.hourly],
  );
  const maxFunnel = Math.max(r.funnel[0]?.count ?? 0, 1);

  return (
    <>
      <div className="muted small">
        الفترة: من <Num>{r.range.from}</Num> إلى <Num>{r.range.to}</Num> (<Num>{r.range.days}</Num> يوماً)
      </div>

      <div className="kpi-grid">
        <Kpi
          emph
          label="الزوار"
          value={<Count value={s.visitors} />}
          hint={
            <>
              <Num>{s.newVisitors}</Num> جديد · <Num>{s.returningVisitors}</Num> عائد
              {s.uniqueVisitors !== null && r.range.days > 1 && (
                <>
                  {' '}
                  · <Num>{s.uniqueVisitors}</Num> جهاز مختلف
                </>
              )}
            </>
          }
        />
        <Kpi
          label="الزيارات"
          value={<Count value={s.sessions} />}
          hint={
            <>
              <Num>{s.pageViews}</Num> صفحة
              {s.pagesPerSession !== null && (
                <>
                  {' '}
                  · <Num>{s.pagesPerSession}</Num> صفحة لكل زيارة
                </>
              )}
            </>
          }
        />
        <Kpi
          label="الطلبات"
          value={<Count value={s.orders} />}
          hint={
            s.conversionRate === null ? (
              'من كل نسخ التطبيق والموقع'
            ) : (
              <>
                نسبة التحويل <Pct value={s.conversionRate} /> من الزوار
              </>
            )
          }
        />
        <Kpi
          label="ساعة الذروة"
          value={s.peakHour === null ? '—' : <Num>{hourLabel(s.peakHour)}</Num>}
          hint="أكثر ساعة فيها زوار"
        />
        <Kpi
          label="مشاهدات المنتجات"
          value={<Count value={s.productViews} />}
          hint={
            <>
              من <Num>{s.productViewers}</Num> زائر
            </>
          }
        />
        <Kpi
          label="الإضافة إلى السلة"
          value={<Count value={s.addToCart} />}
          hint={
            <>
              <Num>{s.cartAdders}</Num> زائر · <Num>{s.checkoutStarters}</Num> بدأ إتمام الطلب
            </>
          }
        />
        <Kpi
          label="ضغطات البنرات"
          value={<Count value={s.bannerClicks} />}
          hint={
            <>
              من <Num>{s.bannerViews}</Num> ظهور · نسبة الضغط <Pct value={s.bannerCtr} />
            </>
          }
        />
        <Kpi
          label="الموقع / التطبيق"
          value={
            <>
              <Num>{s.webVisitors}</Num> / <Num>{s.appVisitors}</Num>
            </>
          }
          hint={
            <>
              <Num>{s.signedInVisitors}</Num> زائر مسجّل الدخول
            </>
          }
        />
      </div>

      <section className="card card-pad">
        <div className="card-title">مسار الطلب</div>
        <p className="muted small" style={{ marginTop: 0 }}>
          كم زائراً وصل إلى كل خطوة (مجموع زوار كل يوم). النسبة الثانية = من وصل من الخطوة السابقة. «أكمل الطلب» يُعدّ من
          الطلبات نفسها، فيشمل طلبات النسخ القديمة من التطبيق التي لا ترسل الزيارات (لا تُعرض نسبة تتجاوز 100٪).
        </p>
        <div className="funnel">
          {r.funnel.map((f) => (
            <div key={f.key} className="funnel-row">
              <div className="funnel-label">{FUNNEL_LABELS[f.key]}</div>
              <div className="funnel-track" title={`${FUNNEL_LABELS[f.key]}: ${formatInt(f.count)}`}>
                <span style={{ width: `${Math.min(100, Math.max((f.count / maxFunnel) * 100, f.count > 0 ? 1.5 : 0))}%` }} />
              </div>
              <div className="funnel-num">
                <strong>
                  <Count value={f.count} />
                </strong>
                <span className="muted small">
                  {' '}
                  {f.ofVisitors !== null && (
                    <>
                      <Pct value={f.ofVisitors} /> من الزوار
                    </>
                  )}
                  {f.ofPrevious !== null && (
                    <>
                      {' '}
                      · <Pct value={f.ofPrevious} /> من السابقة
                    </>
                  )}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card card-pad">
        <div className="row" style={{ marginBottom: 8 }}>
          <div className="card-title" style={{ margin: 0 }}>
            التقرير اليومي للدخول
          </div>
          <span className="spacer" />
          <button className="btn btn-ghost btn-sm no-print" onClick={() => setDailyTable((v) => !v)}>
            {dailyTable ? 'عرض كرسم' : 'عرض كجدول'}
          </button>
        </div>
        {!dailyTable && (
          <BarChart
            aria="الزوار في كل يوم"
            bars={r.daily.map((d) => ({
              key: d.day,
              label: shortDay(d.day),
              value: d.visitors,
              tip: (
                <>
                  <div className="strong">
                    <Num>{d.day}</Num> {weekday(d.day)}
                  </div>
                  <div>
                    الزوار: <Num>{d.visitors}</Num> (<Num>{d.newVisitors}</Num> جديد)
                  </div>
                  <div className="muted">
                    أضاف للسلة <Num>{d.cartAdders}</Num> · طلبات <Num>{d.orders}</Num>
                  </div>
                </>
              ),
            }))}
          />
        )}
        <div className={dailyTable ? '' : 'print-only'}>
          <DailyTable daily={r.daily} />
        </div>
      </section>

      <section className="card card-pad">
        <div className="row" style={{ marginBottom: 8 }}>
          <div className="card-title" style={{ margin: 0 }}>
            ساعات الذروة
          </div>
          <span className="spacer" />
          <button className="btn btn-ghost btn-sm no-print" onClick={() => setHourTable((v) => !v)}>
            {hourTable ? 'عرض كرسم' : 'عرض كجدول'}
          </button>
        </div>
        <p className="muted small" style={{ marginTop: 0 }}>
          {peakHours.length ? (
            <>
              أكثر الساعات زواراً:{' '}
              {peakHours.map((p, i) => (
                <span key={p.h}>
                  {i > 0 && '، '}
                  <Num>{hourLabel(p.h)}</Num> (<Num>{p.n}</Num>)
                </span>
              ))}
              . مناسبة لنشر البنرات والعروض وتجهيز المناديب.
            </>
          ) : (
            'لا زوار في هذه الفترة بعد.'
          )}
        </p>
        {!hourTable && (
          <BarChart
            aria="الزوار حسب ساعة اليوم"
            bars={r.hourly.map((n, h) => ({
              key: String(h),
              label: String(h),
              value: n,
              tip: (
                <>
                  <div className="strong">
                    <Num>{hourLabel(h)}</Num> – <Num>{hourLabel((h + 1) % 24)}</Num>
                  </div>
                  <div>
                    الزوار: <Num>{n}</Num>
                  </div>
                </>
              ),
            }))}
          />
        )}
        <div className={hourTable ? '' : 'print-only'}>
          <div className="table-wrap report-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>الساعة</th>
                  <th>الزوار</th>
                </tr>
              </thead>
              <tbody>
                {r.hourly.map((n, h) => (
                  <tr key={h}>
                    <td>
                      <Num>{hourLabel(h)}</Num>
                    </td>
                    <td>
                      <Count value={n} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {r.listsFrom === null ? (
        <p className="muted small">
          القوائم التفصيلية (المنتجات، البنرات، البحث…) تُحفظ آخر <Num>{r.retentionDays}</Num> يوماً فقط، وهذه الفترة أقدم من ذلك.
          الأرقام اليومية أعلاه محفوظة دائماً.
        </p>
      ) : (
        <>
          {r.listsFrom > r.range.from && (
            <p className="muted small">
              القوائم التالية تبدأ من <Num>{r.listsFrom}</Num> (تُحفظ التفاصيل آخر <Num>{r.retentionDays}</Num> يوماً).
            </p>
          )}
          <ProductsTable rows={r.topProducts} withStore />

          <section className="card">
            <div className="card-pad">
              <div className="card-title" style={{ margin: 0 }}>
                البنرات: الظهور والضغطات
              </div>
            </div>
            {r.banners.length === 0 ? (
              <p className="card-pad muted" style={{ margin: 0 }}>
                لا ظهور للبنرات في هذه الفترة.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>البنر</th>
                      <th>مرات الظهور</th>
                      <th>الضغطات</th>
                      <th>نسبة الضغط</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.banners.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                            <PieceThumbs urls={[b.imageUrl]} size={32} label={b.title} />
                            <span>{b.title}</span>
                          </span>
                        </td>
                        <td>
                          <Count value={b.views} />
                        </td>
                        <td className="strong">
                          <Count value={b.clicks} />
                        </td>
                        <td>
                          <Pct value={b.ctr} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-pad">
              <div className="card-title" style={{ margin: 0 }}>
                المتاجر الأكثر زيارة
              </div>
            </div>
            <SimpleTable
              empty="لا زيارات للمتاجر في هذه الفترة."
              head={['المتجر', 'الزوار', 'صفحة المتجر', 'مشاهدات المنتجات', 'أضيف للسلة']}
              rows={r.topStores.map((x) => [x.name, x.visitors, x.storeViews, x.productViews, x.addToCart])}
            />
          </section>

          <div className="grid-2 visitors-lists">
            <section className="card">
              <div className="card-pad">
                <div className="card-title" style={{ margin: 0 }}>
                  كلمات البحث
                </div>
              </div>
              <SimpleTable
                empty="لا عمليات بحث في هذه الفترة."
                head={['ما بحث عنه الزوار', 'مرات البحث', 'الزوار']}
                rows={r.topSearches.map((x) => [x.query, x.times, x.visitors])}
              />
            </section>
            <section className="card">
              <div className="card-pad">
                <div className="card-title" style={{ margin: 0 }}>
                  الأقسام الأكثر فتحاً
                </div>
              </div>
              <SimpleTable
                empty="لا فتح للأقسام في هذه الفترة."
                head={['القسم', 'مرات الفتح']}
                rows={r.topCategories.map((x) => [x.name, x.views])}
              />
            </section>
            <section className="card">
              <div className="card-pad">
                <div className="card-title" style={{ margin: 0 }}>
                  «كمّل اللوك»
                </div>
              </div>
              <SimpleTable
                empty="لا مشاهدات للوكات في هذه الفترة."
                head={['اللوك', 'المشاهدات', 'الزوار']}
                rows={r.topLooks.map((x) => [x.title, x.views, x.visitors])}
              />
            </section>
            <section className="card">
              <div className="card-pad">
                <div className="card-title" style={{ margin: 0 }}>
                  الصفحات الأكثر فتحاً
                </div>
              </div>
              <SimpleTable
                empty="لا صفحات في هذه الفترة."
                head={['الصفحة', 'مرات الفتح']}
                rows={r.screens.map((x) => [SCREEN_LABELS[x.screen] ?? x.screen, x.views])}
              />
            </section>
            <section className="card">
              <div className="card-pad">
                <div className="card-title" style={{ margin: 0 }}>
                  من أين جاء الزوار
                </div>
              </div>
              <SimpleTable
                empty="كل الزيارات مباشرة أو من التطبيق."
                head={['المصدر', 'الزيارات']}
                rows={r.sources.map((x) => [<span dir="ltr">{x.source}</span>, x.visits])}
              />
            </section>
            <section className="card">
              <div className="card-pad">
                <div className="card-title" style={{ margin: 0 }}>
                  الموقع والتطبيق
                </div>
              </div>
              <SimpleTable
                empty=""
                head={['المنصة', 'الزوار']}
                rows={r.platforms.map((x) => [PLATFORM_LABELS[x.platform], x.visitors])}
              />
            </section>
          </div>
        </>
      )}
      <p className="muted small">
        لا تُحسب زيارات الطاقم والمناديب وحسابات المتاجر ولا محركات البحث. الأرقام اليومية تُحفظ دائماً كمرجع، والتفاصيل
        تُحذف تلقائياً بعد <Num>{r.retentionDays}</Num> يوماً.
      </p>
    </>
  );
}

function DailyTable({ daily }: { daily: VisitorReport['daily'] }) {
  const t = (k: keyof VisitorReport['daily'][number]) => daily.reduce((a, d) => a + (Number(d[k]) || 0), 0);
  const cols: [string, keyof VisitorReport['daily'][number]][] = [
    ['الزوار', 'visitors'],
    ['جدد', 'newVisitors'],
    ['الزيارات', 'sessions'],
    ['الصفحات', 'pageViews'],
    ['شاهد منتجاً', 'productViewers'],
    ['أضاف للسلة', 'cartAdders'],
    ['بدأ الإتمام', 'checkoutStarters'],
    ['الطلبات', 'orders'],
  ];
  return (
    <div className="table-wrap report-scroll">
      <table className="table">
        <thead>
          <tr>
            <th>اليوم</th>
            {cols.map(([l]) => (
              <th key={l}>{l}</th>
            ))}
            <th>الذروة</th>
          </tr>
        </thead>
        <tbody>
          {[...daily].reverse().map((d) => (
            <tr key={d.day}>
              <td>
                <Num>{d.day}</Num> <span className="muted small">{weekday(d.day)}</span>
              </td>
              {cols.map(([l, k]) => (
                <td key={l}>
                  <Count value={Number(d[k]) || 0} />
                </td>
              ))}
              <td>{d.peakHour === null ? '—' : <Num>{hourLabel(d.peakHour)}</Num>}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="strong">
            <td>الإجمالي</td>
            {cols.map(([l, k]) => (
              <td key={l}>
                <Count value={t(k)} />
              </td>
            ))}
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function ProductsTable({
  rows,
  withStore,
}: {
  rows: (VisitorReport['topProducts'][number] | StoreVisitorReport['topProducts'][number])[];
  withStore?: boolean;
}) {
  return (
    <section className="card">
      <div className="card-pad">
        <div className="card-title" style={{ margin: 0 }}>
          المنتجات الأكثر مشاهدة
        </div>
        <div className="muted small">«مشاهدة كثيرة بلا طلب» = منتج يجذب الزوار ولا يُشترى: راجع سعره أو صوره أو مقاساته.</div>
      </div>
      {rows.length === 0 ? (
        <p className="card-pad muted" style={{ margin: 0 }}>
          لا مشاهدات للمنتجات في هذه الفترة.
        </p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>المنتج</th>
                {withStore && <th>المتجر</th>}
                <th>المشاهدات</th>
                <th>الزوار</th>
                <th>أضيف للسلة</th>
                <th>القطع المطلوبة</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => (
                <tr key={p.id}>
                  <td>
                    <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                      <PieceThumbs urls={[p.imageUrl]} size={32} label={p.name} />
                      <span>
                        <Num>{i + 1}.</Num> {p.name}
                        {p.viewers >= 5 && p.sold === 0 && (
                          <>
                            {' '}
                            <span className="badge tone-amber">مشاهدة كثيرة بلا طلب</span>
                          </>
                        )}
                      </span>
                    </span>
                  </td>
                  {withStore && <td>{'storeName' in p ? p.storeName : ''}</td>}
                  <td className="strong">
                    <Count value={p.views} />
                  </td>
                  <td>
                    <Count value={p.viewers} />
                  </td>
                  <td>
                    <Count value={p.addToCart} />
                  </td>
                  <td>
                    <Count value={p.sold} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: (React.ReactNode | number)[][]; empty: string }) {
  if (!rows.length) {
    return empty ? (
      <p className="card-pad muted" style={{ margin: 0 }}>
        {empty}
      </p>
    ) : null;
  }
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((c, j) => (
                <td key={j} className={j === 0 ? 'cell-title' : j === 1 ? 'strong' : undefined}>
                  {typeof c === 'number' ? <Count value={c} /> : c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- one store

function StoreSection({ range, pick }: { range: { from: string; to: string }; pick?: boolean }) {
  const stores = useStores({ status: 'active' }, !!pick);
  const [storeId, setStoreId] = useState('');
  const report = useStoreVisitorReport({ ...range, storeId: storeId || undefined }, !pick || !!storeId);
  return (
    <>
      {pick && (
        <section className="card card-pad no-print">
          <div className="row">
            <div className="card-title" style={{ margin: 0 }}>
              أرقام متجر واحد
            </div>
            <span className="spacer" />
            <label className="field" style={{ minWidth: 200 }}>
              <span className="field-label">المتجر</span>
              <select className="select" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                <option value="">اختر المتجر</option>
                {stores.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nameAr}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="muted small">ما يراه صاحب المتجر في لوحته: زيارات صفحة متجره ومشاهدات منتجاته والإضافة للسلة.</div>
        </section>
      )}
      {(!pick || storeId) && <Async query={report}>{(r) => <StoreReport r={r} />}</Async>}
    </>
  );
}

function StoreReport({ r }: { r: StoreVisitorReport }) {
  const [asTable, setAsTable] = useState(false);
  const s = r.summary;
  return (
    <>
      <div className="kpi-grid">
        <Kpi emph label="زوار المتجر" value={<Count value={s.visitors} />} hint="مجموع زوار كل يوم" />
        <Kpi label="زيارات صفحة المتجر" value={<Count value={s.storeViews} />} />
        <Kpi label="مشاهدات المنتجات" value={<Count value={s.productViews} />} />
        <Kpi
          label="الإضافة إلى السلة"
          value={<Count value={s.addToCart} />}
          hint={
            <>
              <Pct value={s.addRate} /> من المشاهدات
            </>
          }
        />
      </div>
      <section className="card card-pad">
        <div className="row" style={{ marginBottom: 8 }}>
          <div className="card-title" style={{ margin: 0 }}>
            زوار «{r.store.name}» يومياً
          </div>
          <span className="spacer" />
          <button className="btn btn-ghost btn-sm no-print" onClick={() => setAsTable((v) => !v)}>
            {asTable ? 'عرض كرسم' : 'عرض كجدول'}
          </button>
        </div>
        {!asTable && (
          <BarChart
            aria="زوار المتجر في كل يوم"
            bars={r.daily.map((d) => ({
              key: d.day,
              label: shortDay(d.day),
              value: d.visitors,
              tip: (
                <>
                  <div className="strong">
                    <Num>{d.day}</Num> {weekday(d.day)}
                  </div>
                  <div>
                    الزوار: <Num>{d.visitors}</Num>
                  </div>
                  <div className="muted">
                    منتجات <Num>{d.productViews}</Num> · سلة <Num>{d.addToCart}</Num>
                  </div>
                </>
              ),
            }))}
          />
        )}
        <div className={asTable ? '' : 'print-only'}>
          <div className="table-wrap report-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>اليوم</th>
                  <th>الزوار</th>
                  <th>صفحة المتجر</th>
                  <th>مشاهدات المنتجات</th>
                  <th>أضيف للسلة</th>
                </tr>
              </thead>
              <tbody>
                {[...r.daily].reverse().map((d) => (
                  <tr key={d.day}>
                    <td>
                      <Num>{d.day}</Num> <span className="muted small">{weekday(d.day)}</span>
                    </td>
                    <td>
                      <Count value={d.visitors} />
                    </td>
                    <td>
                      <Count value={d.storeViews} />
                    </td>
                    <td>
                      <Count value={d.productViews} />
                    </td>
                    <td>
                      <Count value={d.addToCart} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="strong">
                  <td>الإجمالي</td>
                  <td>
                    <Count value={s.visitors} />
                  </td>
                  <td>
                    <Count value={s.storeViews} />
                  </td>
                  <td>
                    <Count value={s.productViews} />
                  </td>
                  <td>
                    <Count value={s.addToCart} />
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>
      {r.listsFrom !== null && <ProductsTable rows={r.topProducts} />}
    </>
  );
}

// ---------------------------------------------------------------- one-series bar chart
// Same look as «التقارير»: brand colour, rounded data-end on the baseline, recessive grid,
// hover tooltip, table view next to it.

const W = 820;
const H = 220;
const PAD = { top: 12, right: 8, bottom: 26, left: 44 };

function BarChart({ bars, aria }: { bars: { key: string; label: string; value: number; tip: React.ReactNode }[]; aria: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = useMemo(() => {
    const m = Math.max(...bars.map((b) => b.value), 0);
    return m <= 4 ? 4 : niceMax(m);
  }, [bars]);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const band = innerW / Math.max(bars.length, 1);
  const barW = Math.max(2, Math.min(22, band * 0.62));
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const labelEvery = Math.ceil(bars.length / 12);
  const h = hover !== null ? bars[hover] : null;
  return (
    <div className="chart" dir="ltr" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={aria}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis-label" x={PAD.left - 8} y={y(t) + 4} textAnchor="end">
              {Number.isInteger(t) ? formatInt(t) : ''}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x = PAD.left + i * band + (band - barW) / 2;
          const top = y(b.value);
          const hgt = PAD.top + innerH - top;
          return (
            <g key={b.key}>
              {hgt > 0 && <path className={`bar${hover === i ? ' hover' : ''}`} d={roundedTop(x, top, barW, hgt, Math.min(4, barW / 2))} />}
              {i % labelEvery === 0 && (
                <text className="axis-label" x={x + barW / 2} y={H - 8} textAnchor="middle">
                  {b.label}
                </text>
              )}
              <rect
                x={PAD.left + i * band}
                y={PAD.top}
                width={band}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onClick={() => setHover(i)}
              />
            </g>
          );
        })}
      </svg>
      {h && hover !== null && (
        <div
          className="chart-tip"
          dir="rtl"
          style={{ left: `${((PAD.left + hover * band + band / 2) / W) * 100}%`, top: `${(y(h.value) / H) * 100}%` }}
        >
          {h.tip}
        </div>
      )}
    </div>
  );
}
