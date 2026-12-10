import { useEffect } from 'react';

import { closeDriverPrompt, useDriverPrompt } from '@/lib/driverPrompt';
import { formatDateTime, timeAgo } from '@/lib/format';
import { OrderNo } from './ui';

/** «واتساب للمندوب»: opens WhatsApp with the ready message (built by the API, no delivery code). */
export function DriverWhatsApp({ url, small, onClick }: { url: string; small?: boolean; onClick?: () => void }) {
  return (
    <a
      className={`btn btn-whatsapp${small ? ' btn-sm' : ''}`}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClick}
    >
      واتساب للمندوب
    </a>
  );
}

/** «شاهد الطلب» — the driver opened it in driver mode — or «لم يفتح الطلب بعد». */
export function DriverSeen({ seenAt }: { seenAt: string | null }) {
  return seenAt ? (
    <span className="badge tone-green" title={formatDateTime(seenAt)}>
      شاهد الطلب · {timeAgo(seenAt)}
    </span>
  ) : (
    <span className="badge tone-amber">لم يفتح الطلب بعد</span>
  );
}

/** The prompt after an assignment; closes by itself after a minute. */
export function DriverPromptHost() {
  const prompt = useDriverPrompt();
  useEffect(() => {
    if (!prompt) return;
    const t = window.setTimeout(closeDriverPrompt, 60_000);
    return () => window.clearTimeout(t);
  }, [prompt]);
  if (!prompt) return null;
  return (
    <div className="driver-prompt" role="status" aria-live="polite">
      <div className="driver-prompt-text">
        تم إسناد الطلب <OrderNo n={prompt.orderNumber} /> إلى <strong>{prompt.driverName}</strong> — أرسل له
        واتساب؟
      </div>
      <div className="driver-prompt-actions">
        <DriverWhatsApp url={prompt.whatsappUrl} small onClick={closeDriverPrompt} />
        <button className="btn btn-ghost btn-sm" onClick={closeDriverPrompt}>
          لاحقاً
        </button>
      </div>
    </div>
  );
}
