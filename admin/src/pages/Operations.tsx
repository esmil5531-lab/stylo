import { useMemo, useState } from 'react';
import { Link } from 'react-router';

import { DriverSeen, DriverWhatsApp } from '@/components/DriverContact';
import { showDriverPrompt } from '@/lib/driverPrompt';
import { useLaunchResetPlan, useOperations, useOpsAssignDriver, useSetStoreLocation } from '@/api/hooks';
import type { OperationBucket, Operations, OperationsDriver, OperationsOrder, OperationsStore } from '@/api/types';
import { useCan } from '@/components/Layout';
import { Count, Money, Phone } from '@/components/inputs';
import { OpsMap, type MapSelection } from '@/components/OpsMap';
import { Async, Badge, ErrorAlert, OrderNo, PageHead } from '@/components/ui';
import { DRIVER_STATUS, ORDER_STATUS, VEHICLE, type Tone } from '@/lib/constants';
import { formatDateTime, timeAgo } from '@/lib/format';
import { PieceThumbs } from '@/components/PieceThumbs';

/**
 * «إدارة العمليات» (general manager + operations staff, `operations.view`): the Tripoli map with
 * stores, active deliveries and drivers' last positions; live orders by stage with their delays;
 * drivers with active orders and cash in custody; assign / change a driver from any of them.
 * Refreshed every 20 s. Free OpenStreetMap tiles — no paid map key.
 */
type Tab = OperationBucket | 'active';

const TABS: { key: Tab; label: string; tone: Tone }[] = [
  { key: 'active', label: 'كل النشطة', tone: 'brand' },
  { key: 'new', label: 'جديد', tone: 'amber' },
  { key: 'preparing', label: 'قيد التجهيز', tone: 'blue' },
  { key: 'awaiting_driver', label: 'بانتظار مندوب', tone: 'orange' },
  { key: 'delivering', label: 'قيد التوصيل المباشر', tone: 'violet' },
  { key: 'delivered', label: 'مكتمل (24 ساعة)', tone: 'green' },
  { key: 'cancelled', label: 'ملغي (24 ساعة)', tone: 'gray' },
];
const ACTIVE: OperationBucket[] = ['new', 'preparing', 'awaiting_driver', 'delivering'];
const BUCKET_LABEL = Object.fromEntries(TABS.map((t) => [t.key, t])) as Record<Tab, (typeof TABS)[number]>;
const ASSIGNABLE = new Set(['confirmed', 'processing']);

/** «25 د» · «3 س 10 د» · «2 ي» */
function Since({ minutes }: { minutes: number }) {
  if (minutes < 60) return <>{minutes} د</>;
  if (minutes >= 48 * 60) return <>{Math.floor(minutes / 1440)} ي</>;
  return (
    <>
      {Math.floor(minutes / 60)} س{minutes % 60 ? ` ${minutes % 60} د` : ''}
    </>
  );
}

export function OperationsPage() {
  const ops = useOperations();
  const canReset = useCan('launch.reset');
  return (
    <div className="stack">
      <PageHead
        title="إدارة العمليات"
        subtitle="الخريطة والطلبات الحية والمناديب في طرابلس — تتحدّث كل 20 ثانية. اضغط على طلب أو مندوب أو متجر لعرض تفاصيله وإسناد المندوب."
        actions={
          ops.data && (
            <span className="muted small" aria-live="polite">
              آخر تحديث {formatDateTime(ops.data.now)}
            </span>
          )
        }
      />
      <Async query={ops}>{(data) => <Board data={data} />}</Async>
      {canReset && <LaunchResetCard />}
    </div>
  );
}

function Board({ data }: { data: Operations }) {
  const [tab, setTab] = useState<Tab>('active');
  const [selected, setSelected] = useState<MapSelection>(null);
  const [picking, setPicking] = useState<string | null>(null); // store id being pinned
  const [picked, setPicked] = useState<{ lat: number; lng: number } | null>(null);

  const inTab = useMemo(
    () =>
      data.orders
        .filter((o) => (tab === 'active' ? ACTIVE.includes(o.bucket) : o.bucket === tab))
        .sort((a, b) => Number(b.late) - Number(a.late) || b.minutes - a.minutes),
    [data.orders, tab],
  );
  const activeCount = ACTIVE.reduce((s, b) => s + data.counts[b].count, 0);
  const activeLate = ACTIVE.reduce((s, b) => s + data.counts[b].late, 0);
  const onMapDrivers = data.drivers.filter((d) => d.location).length;
  const totalCustody = data.drivers.reduce((s, d) => s + (d.custody ?? 0), 0);
  const seesCustody = data.drivers.some((d) => d.custody !== null);

  const select = (s: MapSelection) => {
    setPicking(null);
    setPicked(null);
    setSelected(s);
  };

  return (
    <>
      {activeLate > 0 && (
        <div className="alert alert-error" role="alert">
          <strong>
            <Count value={activeLate} /> {activeLate === 1 ? 'طلب متأخر' : 'طلبات متأخرة'}
          </strong>{' '}
          — مدة التأكيد {data.sla.pendingMinutes} د · الإسناد {data.sla.assignMinutes} د · التوصيل {data.sla.deliveryMinutes} د
        </div>
      )}

      <div className="ops-tabs" role="tablist" aria-label="مراحل الطلبات">
        {TABS.map((t) => {
          const c = t.key === 'active' ? { count: activeCount, late: activeLate } : data.counts[t.key];
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              className={`ops-tab${tab === t.key ? ' active' : ''}`}
              onClick={() => setTab(t.key)}
            >
              <span>{t.label}</span>
              <Badge tone={t.tone}>
                <Count value={c.count} />
              </Badge>
              {c.late > 0 && (
                <span className="ops-late-dot" title="متأخر">
                  متأخر <Count value={c.late} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="ops-grid">
        <section className="card ops-map-card">
          <OpsMap
            orders={inTab}
            drivers={data.drivers}
            stores={data.stores}
            selected={selected}
            onSelect={select}
            picking={picking !== null}
            pickedPoint={picked}
            onPick={setPicked}
          />
          <div className="ops-legend muted small">
            <span>
              <i className="ops-key store" /> متجر
            </span>
            <span>
              <i className="ops-key order" /> طلب
            </span>
            <span>
              <i className="ops-key late" /> طلب متأخر
            </span>
            <span>
              <i className="ops-key driver" /> مندوب ({onMapDrivers} على الخريطة)
            </span>
            <span>إطار متقطع = موقع تقريبي حسب الحي</span>
          </div>
        </section>
        <aside className="card ops-side" aria-label="التفاصيل">
          <Details
            data={data}
            selected={selected}
            onSelect={select}
            picking={picking}
            picked={picked}
            onStartPick={(id) => {
              setPicked(null);
              setPicking(id);
            }}
            onStopPick={() => {
              setPicking(null);
              setPicked(null);
            }}
          />
        </aside>
      </div>

      <section className="card">
        <div className="card-pad">
          <div className="card-title" style={{ margin: 0 }}>
            {BUCKET_LABEL[tab].label} · <Count value={inTab.length} />
          </div>
          <div className="muted small">المتأخرة أولاً. «إسناد» يعمل للطلبات المؤكدة أو قيد التجهيز.</div>
        </div>
        {inTab.length === 0 ? (
          <div className="state muted">لا توجد طلبات في هذه المرحلة</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>الطلب</th>
                  <th>المرحلة</th>
                  <th>المتجر</th>
                  <th>الحي</th>
                  <th>منذ</th>
                  <th>المندوب</th>
                </tr>
              </thead>
              <tbody>
                {inTab.map((o) => (
                  <tr
                    key={o.id}
                    className={`clickable${o.late ? ' row-late' : ''}${selected?.id === o.id ? ' row-selected' : ''}`}
                    onClick={() => select({ kind: 'order', id: o.id })}
                  >
                    <td>
                      <div className="cell-title">
                        <OrderNo n={o.orderNumber} />
                      </div>
                      <div className="cell-sub">
                        <Money value={o.total} />
                      </div>
                      <PieceThumbs urls={o.thumbs ?? []} size={28} />
                    </td>
                    <td>
                      <Badge tone={BUCKET_LABEL[o.bucket].tone}>{BUCKET_LABEL[o.bucket].label}</Badge>
                      {o.late && (
                        <div className="ops-late-text" role="note">
                          ⚠ {o.lateReason}
                        </div>
                      )}
                    </td>
                    <td>{o.store.name}</td>
                    <td>{o.address.district ?? o.address.city ?? '—'}</td>
                    <td>
                      <Since minutes={o.minutes} />
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {ASSIGNABLE.has(o.status) ? (
                        <QuickAssign order={o} drivers={data.drivers} />
                      ) : (
                        (o.driver?.name ?? '—')
                      )}
                      {o.driver && ACTIVE.includes(o.bucket) && (
                        <div className="ops-driver-contact">
                          <DriverSeen seenAt={o.driver.seenAt} />
                          {o.driver.whatsappUrl && <DriverWhatsApp url={o.driver.whatsappUrl} small />}
                        </div>
                      )}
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
            المناديب
          </div>
          <div className="muted small">
            الحالة، الطلبات النشطة، والنقد في العُهدة
            {seesCustody && (
              <>
                {' '}
                — الإجمالي <Money value={totalCustody} /> (
                <Link to="/custody">تقفيل العُهدة</Link>)
              </>
            )}
          </div>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>المندوب</th>
                <th>الحالة</th>
                <th>طلبات نشطة</th>
                {seesCustody && <th>العُهدة (كاش)</th>}
                <th>آخر موقع</th>
                <th>إسناد سريع</th>
              </tr>
            </thead>
            <tbody>
              {data.drivers.map((d) => (
                <tr
                  key={d.id}
                  className={`clickable${selected?.id === d.id ? ' row-selected' : ''}`}
                  onClick={() => select({ kind: 'driver', id: d.id })}
                >
                  <td>
                    <div className="cell-title">{d.name}</div>
                    <div className="cell-sub">{VEHICLE[d.vehicle]}</div>
                  </td>
                  <td>
                    <Badge tone={DRIVER_STATUS[d.status].tone}>{DRIVER_STATUS[d.status].label}</Badge>
                  </td>
                  <td>
                    <Count value={d.activeOrders} />
                  </td>
                  {seesCustody && (
                    <td>
                      <Money value={d.custody ?? 0} />
                    </td>
                  )}
                  <td>
                    <LocationAge driver={d} />
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <AssignToDriver driver={d} orders={data.orders} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function LocationAge({ driver }: { driver: OperationsDriver }) {
  if (!driver.location) return <span className="muted">{driver.status === 'offline' ? 'غير متصل' : 'لم يُرسل بعد'}</span>;
  return (
    <span className={driver.location.stale ? 'ops-stale' : undefined}>
      {timeAgo(driver.location.at)}
      {driver.location.stale && ' · موقع قديم'}
    </span>
  );
}

/** Drivers who can take an order now: active and not offline; free ones first. */
function availableDrivers(drivers: OperationsDriver[]) {
  return drivers
    .filter((d) => d.status !== 'offline')
    .sort((a, b) => Number(a.status !== 'available') - Number(b.status !== 'available') || a.activeOrders - b.activeOrders);
}

function QuickAssign({ order, drivers }: { order: OperationsOrder; drivers: OperationsDriver[] }) {
  const assign = useOpsAssignDriver();
  const choices = availableDrivers(drivers);
  const [driverId, setDriverId] = useState(order.driver?.id ?? '');
  const changed = driverId && driverId !== order.driver?.id;
  return (
    <div className="ops-assign">
      <select
        className="input input-sm"
        aria-label={`مندوب الطلب ${order.orderNumber}`}
        value={driverId}
        onChange={(e) => setDriverId(e.target.value)}
      >
        <option value="">{order.driver ? order.driver.name : '— اختر مندوباً —'}</option>
        {choices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name} · {DRIVER_STATUS[d.status].label} · {d.activeOrders} نشط
          </option>
        ))}
      </select>
      <button
        className="btn btn-primary btn-sm"
        disabled={!changed || assign.isPending}
        onClick={() => assign.mutate({ orderId: order.id, driverId }, { onSuccess: showDriverPrompt })}
      >
        {order.driver ? 'تغيير' : 'إسناد'}
      </button>
      {assign.isError && <ErrorAlert error={assign.error} />}
    </div>
  );
}

function AssignToDriver({ driver, orders }: { driver: OperationsDriver; orders: OperationsOrder[] }) {
  const assign = useOpsAssignDriver();
  const waiting = orders.filter((o) => o.bucket === 'awaiting_driver');
  const [orderId, setOrderId] = useState('');
  if (driver.status === 'offline') return <span className="muted small">غير متصل</span>;
  if (waiting.length === 0) return <span className="muted small">لا طلبات بانتظار مندوب</span>;
  return (
    <div className="ops-assign">
      <select
        className="input input-sm"
        aria-label={`طلب لإسناده إلى ${driver.name}`}
        value={orderId}
        onChange={(e) => setOrderId(e.target.value)}
      >
        <option value="">— طلب بانتظار مندوب —</option>
        {waiting.map((o) => (
          <option key={o.id} value={o.id}>
            #{o.orderNumber} · {o.store.name}
            {o.late ? ' · متأخر' : ''}
          </option>
        ))}
      </select>
      <button
        className="btn btn-primary btn-sm"
        disabled={!orderId || assign.isPending}
        onClick={() =>
          assign.mutate(
            { orderId, driverId: driver.id },
            {
              onSuccess: (order) => {
                setOrderId('');
                showDriverPrompt(order);
              },
            },
          )
        }
      >
        إسناد
      </button>
      {assign.isError && <ErrorAlert error={assign.error} />}
    </div>
  );
}

function Details(props: {
  data: Operations;
  selected: MapSelection;
  onSelect: (s: MapSelection) => void;
  picking: string | null;
  picked: { lat: number; lng: number } | null;
  onStartPick: (storeId: string) => void;
  onStopPick: () => void;
}) {
  const { data, selected } = props;
  if (!selected) {
    return (
      <div className="ops-empty muted">
        اضغط على طلب أو مندوب أو متجر في الخريطة أو في الجداول لعرض تفاصيله، وإسناد المندوب أو تغييره مباشرة.
      </div>
    );
  }
  if (selected.kind === 'order') {
    const o = data.orders.find((x) => x.id === selected.id);
    return o ? <OrderDetails order={o} drivers={data.drivers} /> : <Gone />;
  }
  if (selected.kind === 'driver') {
    const d = data.drivers.find((x) => x.id === selected.id);
    return d ? <DriverDetails driver={d} orders={data.orders} onSelect={props.onSelect} /> : <Gone />;
  }
  const s = data.stores.find((x) => x.id === selected.id);
  return s ? <StoreDetails store={s} {...props} /> : <Gone />;
}

const Gone = () => <div className="ops-empty muted">لم يعد هذا العنصر في القائمة (اكتمل أو أُلغي).</div>;

function OrderDetails({ order: o, drivers }: { order: OperationsOrder; drivers: OperationsDriver[] }) {
  const canAssign = useCan('orders.assign_driver');
  return (
    <div className="ops-detail">
      <div className="ops-detail-head">
        <h2 className="card-title" style={{ margin: 0 }}>
          طلب <OrderNo n={o.orderNumber} />
        </h2>
        <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
      </div>
      {o.late && (
        <div className="alert alert-error" role="alert">
          ⚠ متأخر: {o.lateReason}
        </div>
      )}
      <dl className="ops-dl">
        <dt>المرحلة</dt>
        <dd>
          {BUCKET_LABEL[o.bucket].label} · منذ <Since minutes={o.minutes} />
        </dd>
        <dt>المتجر</dt>
        <dd>
          {o.store.name}
          {o.store.phone && (
            <>
              {' · '}
              <Phone value={o.store.phone} />
            </>
          )}
        </dd>
        <dt>الزبون</dt>
        <dd>
          {o.customer.name}
          {o.customer.phone && (
            <>
              {' · '}
              <Phone value={o.customer.phone} />
            </>
          )}
        </dd>
        <dt>العنوان</dt>
        <dd>
          {[o.address.district, o.address.street].filter(Boolean).join('، ') || o.address.city || '—'}
          {o.address.landmark && <div className="muted small">أقرب معلم: {o.address.landmark}</div>}
          {o.location?.approx && <div className="muted small">على الخريطة: موقع تقريبي حسب الحي</div>}
          {o.address.mapsUrl && (
            <div className="small">
              <a href={o.address.mapsUrl} target="_blank" rel="noopener noreferrer">
                فتح موقع التسليم في خرائط قوقل
              </a>
            </div>
          )}
        </dd>
        <dt>المبلغ</dt>
        <dd>
          <Money value={o.total} /> · {o.paymentMethod === 'cod' ? 'نقداً عند الاستلام' : 'مدفوع'} ·{' '}
          <Count value={o.itemsCount} /> قطعة
          <div style={{ marginTop: 6 }}>
            <PieceThumbs urls={o.thumbs ?? []} size={48} />
          </div>
        </dd>
        <dt>المندوب</dt>
        <dd>
          {o.driver?.name ?? 'لم يُسند بعد'}
          {o.driver && ACTIVE.includes(o.bucket) && (
            <div className="ops-driver-contact">
              <DriverSeen seenAt={o.driver.seenAt} />
            </div>
          )}
        </dd>
      </dl>
      {o.driver?.whatsappUrl && ACTIVE.includes(o.bucket) && <DriverWhatsApp url={o.driver.whatsappUrl} small />}
      {canAssign && ASSIGNABLE.has(o.status) && (
        <div className="stack-sm">
          <div className="field-label">{o.driver ? 'تغيير المندوب' : 'تعيين مندوب'}</div>
          <QuickAssign key={o.id} order={o} drivers={drivers} />
        </div>
      )}
      <Link className="btn btn-ghost btn-sm" to={`/orders/${o.id}`}>
        فتح الطلب كاملاً
      </Link>
    </div>
  );
}

function DriverDetails({
  driver: d,
  orders,
  onSelect,
}: {
  driver: OperationsDriver;
  orders: OperationsOrder[];
  onSelect: (s: MapSelection) => void;
}) {
  const mine = orders.filter((o) => o.driver?.id === d.id && ACTIVE.includes(o.bucket));
  return (
    <div className="ops-detail">
      <div className="ops-detail-head">
        <h2 className="card-title" style={{ margin: 0 }}>
          {d.name}
        </h2>
        <Badge tone={DRIVER_STATUS[d.status].tone}>{DRIVER_STATUS[d.status].label}</Badge>
      </div>
      <dl className="ops-dl">
        <dt>الهاتف</dt>
        <dd>{d.phone ? <Phone value={d.phone} /> : '—'}</dd>
        <dt>المركبة</dt>
        <dd>{VEHICLE[d.vehicle]}</dd>
        <dt>طلبات نشطة</dt>
        <dd>
          <Count value={d.activeOrders} />
        </dd>
        {d.custody !== null && (
          <>
            <dt>العُهدة (كاش)</dt>
            <dd>
              <Money value={d.custody} />
            </dd>
          </>
        )}
        <dt>آخر موقع</dt>
        <dd>
          <LocationAge driver={d} />
        </dd>
      </dl>
      {mine.length > 0 && (
        <ul className="ops-list">
          {mine.map((o) => (
            <li key={o.id}>
              <button className="link-btn" onClick={() => onSelect({ kind: 'order', id: o.id })}>
                <OrderNo n={o.orderNumber} /> · {o.store.name} · {BUCKET_LABEL[o.bucket].label}
                {o.late ? ' · ⚠ متأخر' : ''}
              </button>{' '}
              {o.driver && <DriverSeen seenAt={o.driver.seenAt} />}
            </li>
          ))}
        </ul>
      )}
      <div className="stack-sm">
        <div className="field-label">إسناد طلب لهذا المندوب</div>
        <AssignToDriver driver={d} orders={orders} />
      </div>
    </div>
  );
}

function StoreDetails({
  store: s,
  picking,
  picked,
  onStartPick,
  onStopPick,
}: {
  store: OperationsStore;
  picking: string | null;
  picked: { lat: number; lng: number } | null;
  onStartPick: (storeId: string) => void;
  onStopPick: () => void;
}) {
  const canPin = useCan('stores.write');
  const save = useSetStoreLocation();
  const isPicking = picking === s.id;
  return (
    <div className="ops-detail">
      <div className="ops-detail-head">
        <h2 className="card-title" style={{ margin: 0 }}>
          {s.name}
        </h2>
        <Badge tone="brand">متجر</Badge>
      </div>
      <dl className="ops-dl">
        <dt>الحي</dt>
        <dd>{s.district ?? '—'}</dd>
        <dt>الهاتف</dt>
        <dd>{s.phone ? <Phone value={s.phone} /> : '—'}</dd>
        <dt>طلبات قيد العمل</dt>
        <dd>
          <Count value={s.activeOrders} />
        </dd>
        <dt>الموقع</dt>
        <dd>{s.location?.approx ? 'تقريبي حسب الحي' : 'محدد على الخريطة'}</dd>
      </dl>
      {canPin && !isPicking && (
        <div className="row">
          <button className="btn btn-ghost btn-sm" onClick={() => onStartPick(s.id)}>
            تحديد موقع المتجر على الخريطة
          </button>
          {s.location && !s.location.approx && (
            <button
              className="btn btn-ghost btn-sm"
              disabled={save.isPending}
              onClick={() => save.mutate({ storeId: s.id, location: null })}
            >
              الرجوع لموقع الحي
            </button>
          )}
        </div>
      )}
      {isPicking && (
        <div className="stack-sm">
          <div className="alert alert-info">اضغط على مكان المتجر في الخريطة، ثم احفظ.</div>
          <div className="row">
            <button
              className="btn btn-primary btn-sm"
              disabled={!picked || save.isPending}
              onClick={() =>
                picked && save.mutate({ storeId: s.id, location: picked }, { onSuccess: () => onStopPick() })
              }
            >
              حفظ الموقع
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onStopPick}>
              إلغاء
            </button>
          </div>
        </div>
      )}
      {save.isError && <ErrorAlert error={save.error} />}
    </div>
  );
}

/**
 * «تصفير الإطلاق» — general manager only. Shows what the launch-day reset would erase; there is
 * deliberately no button: it runs once, from the server's command line, with a confirmation phrase.
 */
function LaunchResetCard() {
  const [open, setOpen] = useState(false);
  const plan = useLaunchResetPlan(open);
  return (
    <section className="card card-pad stack-sm">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <div className="card-title" style={{ margin: 0 }}>
            أداة التصفير قبل الإطلاق
          </div>
          <div className="muted small">
            جاهزة ولم تُنفَّذ. لا تُشغَّل من هنا: تُنفَّذ مرة واحدة يوم الإطلاق من سطر الأوامر على الخادم بعد أخذ نسخة احتياطية.
          </div>
        </div>
        <Badge tone="gray">لم تُنفَّذ</Badge>
      </div>
      {!open ? (
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
          عرض ما سيُصفَّر
        </button>
      ) : (
        <Async query={plan}>
          {({ plan: p, command }) => (
            <div className="stack-sm">
              <ul className="ops-list">
                <li>
                  الطلبات: <Count value={p.orders} /> · المرتجعات: <Count value={p.returns} /> · التسويات:{' '}
                  <Count value={p.payouts} /> · تقفيلات العُهدة: <Count value={p.settlements} />
                </li>
                <li>
                  الزبائن: <Count value={p.customers} /> · الزوار: <Count value={p.guests} /> · التقييمات:{' '}
                  <Count value={p.reviews} /> · السلال: <Count value={p.carts} />
                </li>
                <li>
                  إحصاءات الزوار التجريبية: <Count value={p.visitorEvents ?? 0} /> حدث · <Count value={p.visitorDays ?? 0} /> يوم
                </li>
                <li>تعود أرقام الطلبات من #100001، وتُصفَّر المبيعات والتقييمات وعُهد المناديب.</li>
                <li>
                  اختياري: المتاجر التجريبية <Count value={p.demoStores} /> (<Count value={p.demoProducts} /> منتج) ·
                  البنرات التجريبية <Count value={p.demoBanners} /> · حسابات تجريبية <Count value={p.demoPeople} />
                </li>
                <li>يبقى: الأقسام، الأدوار، المتاجر والمنتجات الحقيقية، الموظفون والمناديب، الصور، وحساب المدير العام.</li>
                {p.openCustody > 0 && (
                  <li className="ops-late-text">
                    ⚠ يوجد <Money value={p.openCustody} /> في عُهد المناديب — اعمل «تقفيل العُهدة» قبل التصفير.
                  </li>
                )}
              </ul>
              <div className="muted small">الأمر (يوم الإطلاق فقط):</div>
              <code className="ops-code" dir="ltr">
                {command}
              </code>
            </div>
          )}
        </Async>
      )}
    </section>
  );
}
