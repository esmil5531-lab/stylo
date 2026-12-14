import * as Location from 'expo-location';

import type { LatLng } from '@/api/types';

/**
 * «عنوان جديد» on the map. Greater Tripoli = the delivery area at launch; the same box as the
 * server's `TRIPOLI_BOUNDS` (api/src/lib/geo.ts), which has the final say when the address is saved.
 */
export const TRIPOLI_CENTER: LatLng = { lat: 32.8872, lng: 13.1913 };
const BOUNDS = { south: 32.62, north: 32.97, west: 12.9, east: 13.48 };

export function inTripoli(p: LatLng): boolean {
  return p.lat >= BOUNDS.south && p.lat <= BOUNDS.north && p.lng >= BOUNDS.west && p.lng <= BOUNDS.east;
}

/** A pin to 6 decimals, as the server stores it. */
export const roundPoint = (p: LatLng): LatLng => ({
  lat: Math.round(p.lat * 1e6) / 1e6,
  lng: Math.round(p.lng * 1e6) / 1e6,
});

export const googleMapsUrl = (p: LatLng) =>
  `https://www.google.com/maps/search/?api=1&query=${roundPoint(p).lat},${roundPoint(p).lng}`;

/** «تحديد موقعي الحالي»: asks for permission once (when in use only), 15 s at most. */
export async function currentPosition(): Promise<LatLng | 'denied' | null> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return 'denied';
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000)),
    ]);
    return pos ? roundPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude }) : null;
  } catch {
    return null;
  }
}
