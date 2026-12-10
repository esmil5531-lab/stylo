import { useSyncExternalStore } from 'react';

import type { AdminOrderDetail } from '@/api/types';

/**
 * «تم الإسناد — أرسل له واتساب؟»: right after an order is assigned (order page or operations),
 * one prompt for the whole back office (`<DriverPromptHost>` in Layout), so it survives the
 * assigning row re-rendering or leaving its list.
 */
export interface DriverPrompt {
  orderId: string;
  orderNumber: number;
  driverName: string;
  whatsappUrl: string;
}

let current: DriverPrompt | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function showDriverPrompt(order: AdminOrderDetail): void {
  if (!order.driver || !order.driverContact) return;
  current = {
    orderId: order.id,
    orderNumber: order.orderNumber,
    driverName: order.driver.name,
    whatsappUrl: order.driverContact.whatsappUrl,
  };
  emit();
}

export function closeDriverPrompt(): void {
  current = null;
  emit();
}

export function useDriverPrompt(): DriverPrompt | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
