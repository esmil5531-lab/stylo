import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { errorMessage } from '@/api/client';
import { useChangeOrderStatus, useDashboard, useMe, useOrders } from '@/api/hooks';
import type { AdminOrder, OrderStatus } from '@/api/types';
import { Money, Phone } from '@/components/inputs';
import { useCan } from '@/components/Layout';
import { Async, Badge, Empty, OrderNo, PageHead } from '@/components/ui';
import { DELIVERY_MODE, ORDER_STATUS, ORDER_STATUSES } from '@/lib/constants';
import { timeAgo } from '@/lib/format';
import { PieceThumbs } from '@/components/PieceThumbs';

const PAGE = 25;
/** Phones get shorter pages of compact cards. */
const PHONE_PAGE = 10;
const PHONE = '(max-width: 700px)';

function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

/** The one safe step forward a quick button may take from the list (shipping needs a driver: order page). */
const QUICK_NEXT: Partial<Record<OrderStatus, { to: OrderStatus; label: string; confirm: string }>> = {
  pending: { to: 'confirmed', label: 'تأكيد الطلب', confirm: 'تأكيد الطلب' },
  confirmed: {
    to: 'processing',
    label: 'بدء التجهيز',
    confirm: 'نقل الطلب إلى «قيد التجهيز»',
  },
};

function CustomerFlag({ o }: { o: AdminOrder }) {
  if (o.customer.blocked)
    return (
      <span className="refusal-flag" title="لا يستطيع إتمام طلبات جديدة">
        محظور
      </span>
    );
  if ((o.customer.refusals ?? 0) >= 2)
    return (
      <span className="refusal-flag" title="تعذّر التسليم: رفض الاستلام أو لم يرد">
        رفض {o.customer.refusals}
      </span>
    );
  return null;
}

/** Phone view: number, customer, total, status and the quick actions — nothing else. */
function OrderCard({ o, showStore, canChange }: { o: AdminOrder; showStore: boolean; canChange: boolean }) {
  const change = useChangeOrderStatus(o.id);
  const quick = QUICK_NEXT[o.status];
  const canQuick = canChange && quick && (o.allowedNext ?? []).includes(quick.to);
  return (
    <li className="order-card">
      <Link to={`/orders/${o.id}`} className="order-card-main">
        <div className="order-card-top">
          <span className="cell-title">
            <OrderNo n={o.orderNumber} />
          </span>
          <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
        </div>
        <div className="order-card-mid">
          <span className="order-card-customer">
            {o.customer.name}
            <CustomerFlag o={o} />
          </span>
          <strong>
            <Money value={o.total} />
          </strong>
        </div>
        <PieceThumbs urls={o.thumbs ?? []} size={44} />
        <div className="cell-sub">
          {timeAgo(o.placedAt)}
          {showStore && ` · ${o.store.name}`}
        </div>
      </Link>
      <div className="order-card-actions">
        {canQuick && quick && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={change.isPending}
            onClick={() => {
              if (window.confirm(`${quick.confirm} رقم ${o.orderNumber}؟`)) change.mutate({ to: quick.to });
            }}
          >
            {change.isPending ? 'جارٍ الحفظ…' : quick.label}
          </button>
        )}
        {o.customer.phone && (
          <a className="btn btn-ghost btn-sm" href={`tel:${o.customer.phone}`}>
            اتصال
          </a>
        )}
        <Link className="btn btn-ghost btn-sm" to={`/orders/${o.id}`}>
          التفاصيل
        </Link>
      </div>
      {change.isError && <div className="field-error">{errorMessage(change.error)}</div>}
    </li>
  );
}

function Pager({
  offset,
  size,
  count,
  onPage,
}: {
  offset: number;
  size: number;
  count: number;
  onPage: (o: number) => void;
}) {
  if (count <= size) return null;
  const page = Math.floor(offset / size) + 1;
  const pages = Math.ceil(count / size);
  return (
    <nav className="card-pad row pager" aria-label="صفحات الطلبات">
      <button
        className="btn btn-ghost btn-sm"
        disabled={offset === 0}
        onClick={() => onPage(Math.max(0, offset - size))}
      >
        السابق
      </button>
      <span className="muted small num pager-info">
        صفحة {page} من {pages} · {offset + 1}–{Math.min(offset + size, count)} من {count}
      </span>
      <button className="btn btn-ghost btn-sm" disabled={offset + size >= count} onClick={() => onPage(offset + size)}>
        التالي
      </button>
    </nav>
  );
}

export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const status = ORDER_STATUSES.find((s) => s === params.get('status'));
  const q = params.get('q') ?? '';
  const offset = Number(params.get('offset') ?? 0);
  const [search, setSearch] = useState(q);

  const phone = useIsPhone();
  const size = phone ? PHONE_PAGE : PAGE;
  const orders = useOrders({ status, q: q || undefined, offset }, size);
  const counts = useDashboard().data?.ordersByStatus;
  const navigate = useNavigate();
  const canChange = useCan('orders.update_status');
  // Phones: the status tabs are one swipeable strip; keep the selected one in view.
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current?.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [status]);
  const storeTeam = Boolean(useMe().data?.store); // a store's team knows its own name

  const update = (next: Record<string, string | undefined>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) v ? p.set(k, v) : p.delete(k);
    if (!('offset' in next)) p.delete('offset');
    setParams(p);
  };

  const total = Object.values(counts ?? {}).reduce((s, n) => s + (n ?? 0), 0);

  return (
    <div className="stack">
      <PageHead title="الطلبات" subtitle="تابع الطلبات وحرّك حالاتها الست حتى التسليم" />

      <div className="row">
        <div className="tabs orders-tabs" role="tablist" ref={tabsRef}>
          <button className={`tab${!status ? ' active' : ''}`} onClick={() => update({ status: undefined })}>
            الكل<span className="count num">{total}</span>
          </button>
          {ORDER_STATUSES.map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={status === s}
              className={`tab${status === s ? ' active' : ''}`}
              onClick={() => update({ status: s })}
            >
              {ORDER_STATUS[s].label}
              <span className="count num">{counts?.[s as OrderStatus] ?? 0}</span>
            </button>
          ))}
        </div>
        <span className="spacer" />
        <form
          className="orders-search"
          onSubmit={(e) => {
            e.preventDefault();
            update({ q: search.trim() || undefined });
          }}
        >
          <input
            className="input"
            placeholder="رقم الطلب، اسم أو هاتف العميل، المتجر"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </form>
      </div>

      <section className="card">
        <Async query={orders}>
          {({ items, total: count }) =>
            items.length === 0 ? (
              <Empty
                title="لا توجد طلبات"
                hint={status ? `لا طلبات بحالة «${ORDER_STATUS[status].label}»` : undefined}
              />
            ) : (
              <>
                {phone ? (
                  <ul className="order-cards">
                    {items.map((o) => (
                      <OrderCard key={o.id} o={o} showStore={!storeTeam} canChange={canChange} />
                    ))}
                  </ul>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>الطلب</th>
                          <th>القطع</th>
                        <th>المتجر</th>
                          <th>العميل</th>
                          <th>المدينة</th>
                          <th>التوصيل</th>
                          <th>السائق</th>
                          <th>الإجمالي</th>
                          <th>الحالة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((o) => (
                          <tr key={o.id} className="clickable" onClick={() => navigate(`/orders/${o.id}`)}>
                            <td>
                              <div className="cell-title">
                                <OrderNo n={o.orderNumber} />
                              </div>
                              <div className="cell-sub">{timeAgo(o.placedAt)}</div>
                            </td>
                            <td>
                              <PieceThumbs urls={o.thumbs ?? []} size={36} />
                            </td>
                            <td>{o.store.name}</td>
                            <td>
                              <div>
                                {o.customer.name}
                                <CustomerFlag o={o} />
                              </div>
                              <div className="cell-sub">
                                <Phone value={o.customer.phone} />
                              </div>
                            </td>
                            <td>{o.city}</td>
                            <td>{DELIVERY_MODE[o.deliveryMode] ?? o.deliveryMode}</td>
                            <td>{o.driver?.name ?? <span className="muted">—</span>}</td>
                            <td className="strong">
                              <Money value={o.total} />
                            </td>
                            <td>
                              <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <Pager offset={offset} size={size} count={count} onPage={(o) => update({ offset: String(o) })} />
              </>
            )
          }
        </Async>
      </section>
    </div>
  );
}
