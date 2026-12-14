import { useState } from 'react';
import { Link } from 'react-router';

import { errorMessage } from '@/api/client';
import { useMe, useProducts, useProductStores, useSetProductStatus } from '@/api/hooks';
import type { AdminProduct, ProductStatus } from '@/api/types';
import { Money, Num } from '@/components/inputs';
import { Async, Badge, Empty, Icon } from '@/components/ui';
import { mediaVariant } from '@/lib/media';
import { PRODUCT_STATUS } from '@/lib/sizes';

const TABS: { status: ProductStatus; label: string }[] = [
  { status: 'draft', label: 'مسودات' },
  { status: 'active', label: 'منشورة' },
  { status: 'archived', label: 'مؤرشفة' },
];

/**
 * «مهمة المنتجات»: the focused screen of staff given the products task — add, edit and publish,
 * nothing else of the back office. Publishing is one tap (the API refuses a product without a
 * photo, a category or a size and says what is missing).
 */
export function CatalogPage() {
  const me = useMe().data;
  const platform = !me?.store;
  const [status, setStatus] = useState<ProductStatus>('draft');
  const [storeId, setStoreId] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const products = useProducts({ status, q: q || undefined, storeId: storeId || undefined });
  const stores = useProductStores(platform);

  return (
    <div className="stack catalog">
      <div className="catalog-head">
        <div>
          <h1 className="catalog-title">إضافة وتعديل ونشر المنتجات</h1>
          <p className="catalog-sub">
            {me?.store ? `منتجات «${me.store.name}»` : 'كل المتاجر'} — المنتج الجديد يُحفظ مسودة، ثم «نشر» ليظهر للزبائن.
          </p>
        </div>
        <Link to="/catalog/new" className="btn btn-primary catalog-new">
          <Icon name="plus" />
          منتج جديد
        </Link>
      </div>

      <div className="tabs catalog-tabs">
        {TABS.map((t) => (
          <button key={t.status} className={`tab${status === t.status ? ' active' : ''}`} onClick={() => setStatus(t.status)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="catalog-filters">
        {platform && (
          <select className="select" value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="المتجر">
            <option value="">كل المتاجر</option>
            {stores.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} — {s.city}
              </option>
            ))}
          </select>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setQ(search.trim());
          }}
        >
          <input
            className="input"
            type="search"
            placeholder="ابحث باسم المنتج أو الماركة"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              if (!e.target.value) setQ('');
            }}
          />
        </form>
      </div>

      <Async query={products}>
        {(items) =>
          items.length === 0 ? (
            <Empty
              title={status === 'draft' ? 'لا توجد مسودات' : status === 'active' ? 'لا توجد منتجات منشورة' : 'لا توجد منتجات مؤرشفة'}
              hint={status === 'draft' ? 'اضغط «منتج جديد» لإضافة أول منتج.' : undefined}
            />
          ) : (
            <div className="catalog-list">
              {items.map((p) => (
                <CatalogCard key={p.id} p={p} showStore={platform} />
              ))}
            </div>
          )
        }
      </Async>
    </div>
  );
}

function CatalogCard({ p, showStore }: { p: AdminProduct; showStore: boolean }) {
  const setStatus = useSetProductStatus();
  const st = PRODUCT_STATUS[p.status];
  return (
    <div className="catalog-card">
      <Link to={`/catalog/${p.id}`} className="catalog-photo" aria-label={`تعديل ${p.nameAr}`}>
        {p.imageUrl ? <img src={mediaVariant(p.imageUrl, 320)} alt="" loading="lazy" /> : <Icon name="products" size={28} />}
      </Link>
      <div className="catalog-body">
        <Link to={`/catalog/${p.id}`} className="catalog-name">
          {p.nameAr}
        </Link>
        <div className="catalog-meta">
          <Badge tone={st.tone}>{st.label}</Badge>
          <Money value={p.basePrice} />
          <span>
            الكمية: <Num>{p.stockTotal}</Num>
          </span>
        </div>
        {showStore && <div className="catalog-store">{p.store.name}</div>}
        {!p.imageUrl && <div className="catalog-warn">بلا صورة — أضف صورة قبل النشر</div>}
        {setStatus.error && <div className="field-error">{errorMessage(setStatus.error)}</div>}
        <div className="catalog-actions">
          <Link to={`/catalog/${p.id}`} className="btn btn-ghost btn-sm">
            تعديل
          </Link>
          {p.status !== 'active' ? (
            <button
              className="btn btn-primary btn-sm"
              disabled={setStatus.isPending}
              onClick={() => setStatus.mutate({ id: p.id, status: 'active' })}
            >
              نشر
            </button>
          ) : (
            <button
              className="btn btn-ghost btn-sm"
              disabled={setStatus.isPending}
              onClick={() => setStatus.mutate({ id: p.id, status: 'draft' })}
            >
              إخفاء (مسودة)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
