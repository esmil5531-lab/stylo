import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';

import { useStopRing } from '@/api/hooks';
import type { RingingAlert, RingStopAction } from '@/api/types';
import { audioRunning, onAudioState, ring, unlockAudio } from '@/lib/alertSound';

import { ErrorAlert, OrderNo } from './ui';

/**
 * «رنّة الطلب الجديد» — store teams only (owner request Dec 2026).
 * - Each new pending order rings (a phone-like ring every few seconds) for at most `ringing.minutes`
 *   (5): the server stops listing it after 5 minutes from the order, when the order is confirmed or
 *   cancelled, or once someone of the store pressed «استلمت» / «إيقاف الرنّة» (on any device).
 *   This browser also never rings longer than 5 minutes from when it first saw the order.
 * - Orders arriving together ring as ONE ring with one bar («3 طلبات جديدة»).
 * - Browsers play sound only after a click on the page, so a store team starts its day with
 *   «تشغيل التنبيهات» (which also keeps the screen on while the panel is open — «شاشة المتجر»).
 */

const RING_EVERY_MS = 3_000;

/** «طلبان جديدان» · «3 طلبات جديدة» · «11 طلباً جديداً». */
function newOrders(n: number): string {
  if (n === 2) return 'طلبان جديدان';
  if (n >= 3 && n <= 10) return `${n} طلبات جديدة`;
  return `${n} طلباً جديداً`;
}

type WakeLockSentinelLike = { release: () => Promise<void>; released?: boolean };
type WakeLockNavigator = Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } };
const wakeLockSupported = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator;

/** Keeps the screen on while `on` and the page is visible (re-acquired when the page comes back). */
function useScreenOn(on: boolean) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!on || !wakeLockSupported()) return;
    let lock: WakeLockSentinelLike | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        lock = await (navigator as WakeLockNavigator).wakeLock!.request('screen');
        if (cancelled) void lock.release();
        else setHeld(true);
      } catch {
        setHeld(false);
      }
    };
    void acquire();
    const onVisible = () => void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
      setHeld(false);
    };
  }, [on]);
  return held;
}

export function StoreRing({ ringing, soundOn }: { ringing: RingingAlert; soundOn: boolean }) {
  const soundAllowed = useSyncExternalStore(onAudioState, audioRunning, () => false);
  const [screenWanted, setScreenWanted] = useState(false);
  const screenOn = useScreenOn(screenWanted);
  const stop = useStopRing();
  const navigate = useNavigate();
  // Stopped here a moment ago (before the server answers), and when this browser first saw each order.
  const [stoppedHere, setStoppedHere] = useState<Set<string>>(() => new Set());
  const firstSeen = useRef(new Map<string, number>());
  const [now, setNow] = useState(() => Date.now());

  for (const item of ringing.items) if (!firstSeen.current.has(item.id)) firstSeen.current.set(item.id, now);
  const limitMs = ringing.minutes * 60_000;
  const active = ringing.items.filter(
    (i) => !stoppedHere.has(i.id) && now - (firstSeen.current.get(i.id) ?? now) < limitMs,
  );
  const ringingNow = active.length > 0;

  // One ring for all orders together, every few seconds, while any order rings.
  useEffect(() => {
    if (!ringingNow) return;
    const beat = () => {
      setNow(Date.now());
      if (soundOn) ring();
    };
    beat();
    const timer = window.setInterval(beat, RING_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [ringingNow, soundOn]);

  const start = () => {
    unlockAudio();
    setScreenWanted(true);
    // A short test so the person knows the sound works (only when the sound setting is on).
    window.setTimeout(() => soundOn && ring(), 150);
  };

  const stopAll = (action: RingStopAction) => {
    const ids = active.map((i) => i.id);
    setStoppedHere((s) => new Set([...s, ...ids]));
    stop.mutate(
      { orderIds: ids, action },
      {
        onError: () => setStoppedHere((s) => new Set([...s].filter((id) => !ids.includes(id)))),
      },
    );
    if (action === 'acknowledged') navigate(ids.length === 1 ? `/orders/${ids[0]}` : '/orders?status=pending');
  };

  const armButton = (
    <button type="button" className="btn btn-primary btn-sm" onClick={start}>
      تشغيل التنبيهات
    </button>
  );

  if (!ringingNow) {
    // Sound already allowed (this button, or any click on the page): a quiet line, or nothing.
    if (soundAllowed) {
      return screenOn ? (
        <div className="ring-ready no-print" role="status">
          تنبيهات الطلبات تعمل · الشاشة تبقى مضاءة ما دامت اللوحة مفتوحة
        </div>
      ) : null;
    }
    return (
      <div className="ring-arm no-print">
        <span>لتسمع رنّة الطلبات الجديدة على هذا الجهاز اضغط في بداية اليوم:</span>
        {armButton}
      </div>
    );
  }

  const one = active.length === 1 ? active[0] : null;
  return (
    <div className="ring-bar no-print" role="alert">
      <span className="ring-icon" aria-hidden="true">
        🔔
      </span>
      <div className="ring-text">
        <strong>
          {one ? (
            <>
              طلب جديد <OrderNo n={one.orderNumber} /> — بانتظار تأكيدك
            </>
          ) : (
            <>{newOrders(active.length)} بانتظار تأكيدك</>
          )}
        </strong>
        {!one && (
          <span className="ring-orders">
            {active.map((i) => (
              <OrderNo key={i.id} n={i.orderNumber} />
            ))}
          </span>
        )}
        {!soundAllowed && <span className="ring-hint">الصوت لا يعمل بعد على هذا الجهاز — اضغط «تشغيل التنبيهات»</span>}
        {soundAllowed && !soundOn && <span className="ring-hint">صوت التنبيه متوقف من إعدادات التنبيه</span>}
        <span className="ring-hint">تتوقف الرنّة وحدها بعد {ringing.minutes} دقائق من الطلب</span>
      </div>
      <div className="ring-actions">
        {!soundAllowed && armButton}
        <button type="button" className="btn btn-primary btn-sm" onClick={() => stopAll('acknowledged')} disabled={stop.isPending}>
          {one ? 'استلمت' : 'استلمت الكل'}
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => stopAll('silenced')} disabled={stop.isPending}>
          إيقاف الرنّة
        </button>
      </div>
      {stop.error && <ErrorAlert error={stop.error} />}
    </div>
  );
}
