import * as Location from 'expo-location';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { api } from '@/api/client';

/**
 * Driver's last position for «إدارة العمليات» (staff map). Only while driver mode is open and the
 * driver is not offline: sent every minute and right after each order action. The server ignores
 * it while offline. Never blocks anything: no permission, no fix or no network = simply not sent.
 */
export type Point = { lat: number; lng: number };

const PING_MS = 60_000;
/** A cached fix older than this is not attached to an order action. */
const FRESH_MS = 2 * 60_000;

let last: { point: Point; at: number } | null = null;
let denied = false;

async function readPosition(): Promise<Point | null> {
  if (denied) return null;
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (!perm.granted) {
      if (!perm.canAskAgain) {
        denied = true;
        return null;
      }
      const asked = await Location.requestForegroundPermissionsAsync();
      if (!asked.granted) {
        denied = !asked.canAskAgain;
        return null;
      }
    }
    const pos =
      (await Location.getLastKnownPositionAsync({ maxAge: FRESH_MS })) ??
      (await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
      ]));
    if (!pos) return null;
    const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    last = { point, at: Date.now() };
    return point;
  } catch {
    return null;
  }
}

/** Reads the position and sends it (fire-and-forget). */
export async function sendDriverLocation(): Promise<void> {
  const point = await readPosition();
  if (!point) return;
  // Outside Libya (e.g. an emulator in California) the API answers 400: ignore.
  await api.put('/driver/me/location', point).catch(() => undefined);
}

/** The last fix if recent — attached to «استلمت» / «تم التسليم» / «تعذّر التسليم» without waiting. */
export function recentDriverLocation(): Point | undefined {
  return last && Date.now() - last.at < FRESH_MS ? last.point : undefined;
}

/** Keeps the position updated while driver mode is on screen and the driver is on duty. */
export function useDriverLocationUpdates(onDuty: boolean) {
  useEffect(() => {
    if (!onDuty) return;
    let active = AppState.currentState === 'active';
    const tick = () => {
      if (active) void sendDriverLocation();
    };
    tick();
    const timer = setInterval(tick, PING_MS);
    const sub = AppState.addEventListener('change', (s) => {
      const wasActive = active;
      active = s === 'active';
      if (active && !wasActive) tick();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [onDuty]);
}
