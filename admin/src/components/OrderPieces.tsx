import { useState } from 'react';

import type { AdminOrderDetail } from '@/api/types';

import { Count, Money, Num } from './inputs';
import { Modal, OrderNo } from './ui';

type Piece = AdminOrderDetail['items'][number];

/**
 * «القطع المطلوبة» on the order page: every piece with the photo of the ordered colour (else the
 * product's main photo), shown whole (object-fit: contain, never cropped), and its name, size,
 * colour, quantity, unit price and line total — what the store needs to prepare and match the
 * order. Clicking the photo opens it at full size.
 */
export function OrderPieces({ order }: { order: AdminOrderDetail }) {
  const [zoom, setZoom] = useState<Piece | null>(null);
  const pieces = order.items.reduce((s, i) => s + i.quantity, 0);

  return (
    <>
      <div className="card-pad pieces-head">
        <div className="card-title" style={{ margin: 0 }}>
          القطع المطلوبة (<Count value={pieces} /> {pieces === 1 ? 'قطعة' : pieces === 2 ? 'قطعتان' : 'قطع'})
        </div>
        <div className="pieces-who">
          <span>
            رقم الطلب: <OrderNo n={order.orderNumber} />
          </span>
          <span>
            الزبون: <strong>{order.customer.name}</strong>
          </span>
        </div>
      </div>
      <ul className="pieces">
        {order.items.map((it) => (
          <li key={it.id} className="piece">
            <button
              type="button"
              className="piece-photo"
              disabled={!it.imageUrl}
              onClick={() => setZoom(it)}
              aria-label={it.imageUrl ? `تكبير صورة ${it.name}` : `لا توجد صورة لـ ${it.name}`}
            >
              {it.imageUrl ? <img src={it.imageUrl} alt={it.name} loading="lazy" /> : <span>لا توجد صورة</span>}
            </button>
            <div className="piece-info">
              <div className="piece-name">{it.name}</div>
              <dl className="piece-kv">
                <dt>المقاس</dt>
                <dd>{it.size ? <Num>{it.size}</Num> : 'مقاس واحد'}</dd>
                <dt>اللون</dt>
                <dd>{it.colorName ?? '—'}</dd>
                <dt>الكمية</dt>
                <dd className={it.quantity > 1 ? 'piece-qty-many' : undefined}>
                  <Count value={it.quantity} />
                </dd>
                <dt>سعر القطعة</dt>
                <dd>
                  <Money value={it.unitPrice} />
                </dd>
                <dt>المجموع</dt>
                <dd className="strong">
                  <Money value={it.lineTotal} />
                </dd>
                <dt>الرمز</dt>
                <dd className="muted">
                  <Num>{it.sku}</Num>
                </dd>
              </dl>
              {it.returned > 0 && (
                <div className="piece-returned">
                  أُرجع منها <Count value={it.returned} />
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
      {zoom && (
        <Modal
          title={zoom.name}
          onClose={() => setZoom(null)}
          footer={
            <button className="btn btn-ghost" onClick={() => setZoom(null)}>
              إغلاق
            </button>
          }
        >
          <img className="piece-full" src={zoom.imageFullUrl ?? zoom.imageUrl ?? ''} alt={zoom.name} />
          <p className="piece-caption">
            {[zoom.size ? `المقاس ${zoom.size}` : 'مقاس واحد', zoom.colorName, `الكمية ${zoom.quantity}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </Modal>
      )}
    </>
  );
}
