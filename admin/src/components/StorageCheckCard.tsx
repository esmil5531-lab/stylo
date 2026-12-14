import { useStorageCheck } from '@/api/hooks';
import { Badge } from '@/components/ui';
import { errorMessage } from '@/api/client';

/**
 * «فحص تخزين الصور» — general manager only (`launch.reset`). Checks that product photos can be
 * saved and shown (bucket exists, public, accepts WebP, a test photo uploads and opens from its
 * public link, then is deleted); «إصلاح تلقائي» creates the bucket or makes it public.
 */
export function StorageCheckCard() {
  const check = useStorageCheck();
  const r = check.data;
  return (
    <section className="card card-pad stack-sm">
      <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div>
          <div className="card-title" style={{ margin: 0 }}>
            فحص تخزين الصور
          </div>
          <div className="muted small">يتأكد أن صور المنتجات والبنرات تُرفع وتظهر للزبائن، بصورة تجريبية تُحذف بعد الفحص.</div>
        </div>
        {r && <Badge tone={r.ok ? 'green' : 'red'}>{r.ok ? 'جاهز لرفع الصور' : 'يحتاج إصلاحاً'}</Badge>}
      </div>

      {r && (
        <ul className="storage-steps">
          {r.steps.map((s) => (
            <li key={s.key} className={s.ok ? 'ok' : 'bad'}>
              <span aria-hidden>{s.ok ? '✓' : '✗'}</span>
              <span>
                {s.label}
                {s.detail && <span className="muted small storage-detail">{s.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {check.isError && <div className="alert alert-error">{errorMessage(check.error)}</div>}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-primary btn-sm" disabled={check.isPending} onClick={() => check.mutate(false)}>
          {check.isPending ? 'جارٍ الفحص…' : r ? 'إعادة الفحص' : 'فحص تخزين الصور'}
        </button>
        {r && !r.ok && (
          <button className="btn btn-ghost btn-sm" disabled={check.isPending} onClick={() => check.mutate(true)}>
            إصلاح تلقائي
          </button>
        )}
      </div>
    </section>
  );
}
