import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { markDriverOrdersSeen } from '@/api/hooks';
import type { DriverOrder } from '@/api/types';

/**
 * «شاهد الطلب»: driver mode shows each active order in full (stores, address, items, cash), so an
 * order on this screen while the app is in the foreground counts as seen. Unseen ones are reported
 * once; dispatch then sees «شاهد الطلب» in the back office instead of calling the driver.
 */
export function useReportSeenOrders(active: DriverOrder[] | undefined): void {
  const sent = useRef(new Set<string>());
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setForeground(s === 'active'));
    return () => sub.remove();
  }, []);
  const unseen = (active ?? [])
    .filter((o) => !o.seen)
    .map((o) => o.id)
    .join(',');
  useEffect(() => {
    if (!foreground || !unseen) return;
    const ids = unseen.split(',').filter((id) => !sent.current.has(id)).slice(0, 50);
    if (ids.length === 0) return;
    ids.forEach((id) => sent.current.add(id));
    markDriverOrdersSeen(ids).catch(() => {
      ids.forEach((id) => sent.current.delete(id)); // try again on the next refresh
    });
  }, [unseen, foreground]);
}
