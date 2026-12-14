import type * as Leaflet from 'leaflet';
import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { LatLng } from '@/api/types';
import { ar } from '@/i18n/ar';
import { roundPoint, TRIPOLI_CENTER } from '@/lib/location';
import { colors, fonts, radius, spacing } from '@/theme';

import { LEAFLET_CSS } from './leafletCss';
import type { PinMapProps } from './PinMap';

const HEIGHT = 300;

/** Navy pin (inline SVG, no image files), its tip on the delivery point. */
const PIN_HTML = `<svg width="34" height="44" viewBox="0 0 34 44" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M17 43C17 43 32 27.5 32 16.5C32 8 25.3 1.5 17 1.5S2 8 2 16.5C2 27.5 17 43 17 43Z" fill="${colors.primary}" stroke="#fff" stroke-width="2"/>
  <circle cx="17" cy="16.5" r="5.5" fill="#fff"/>
</svg>`;

/**
 * Website: an interactive map (Leaflet + free OpenStreetMap tiles, no key). Tap to drop the pin,
 * drag it to the exact door; GPS / a pasted link move it from outside (`value`). Leaflet touches
 * `window` when loaded, so it is required inside the effect — the static export renders without it.
 */
export function PinMap({ value, onChange }: PinMapProps) {
  const host = useRef<HTMLDivElement | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const marker = useRef<Leaflet.Marker | null>(null);
  const lib = useRef<typeof Leaflet | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  /** Last point the map itself reported: a `value` equal to it needs no re-centring. */
  const own = useRef<LatLng | null>(null);

  useEffect(() => {
    if (!host.current || map.current) return;
    if (!document.getElementById('stylo-leaflet-css')) {
      const style = document.createElement('style');
      style.id = 'stylo-leaflet-css';
      style.textContent = LEAFLET_CSS;
      document.head.appendChild(style);
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const L = require('leaflet') as typeof Leaflet;
    lib.current = L;
    const m = L.map(host.current, {
      center: value ? [value.lat, value.lng] : [TRIPOLI_CENTER.lat, TRIPOLI_CENTER.lng],
      zoom: value ? 17 : 12,
      zoomControl: true,
    });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(m);
    m.on('click', (e: Leaflet.LeafletMouseEvent) => place(e.latlng.lat, e.latlng.lng, false));
    map.current = m;
    if (value) place(value.lat, value.lng, false, true);
    return () => {
      m.remove();
      map.current = null;
      marker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Draw / move the pin; `silent` = do not report it back (it came from `value`). */
  function place(lat: number, lng: number, recentre: boolean, silent = false) {
    const L = lib.current;
    const m = map.current;
    if (!L || !m) return;
    if (!marker.current) {
      const icon = L.divIcon({ html: PIN_HTML, className: 'stylo-pin', iconSize: [34, 44], iconAnchor: [17, 43] });
      marker.current = L.marker([lat, lng], { icon, draggable: true, keyboard: false }).addTo(m);
      marker.current.on('dragend', () => {
        const p = marker.current!.getLatLng();
        report(p.lat, p.lng);
      });
    } else {
      marker.current.setLatLng([lat, lng]);
    }
    if (recentre) m.setView([lat, lng], Math.max(m.getZoom(), 17));
    if (!silent) report(lat, lng);
  }

  function report(lat: number, lng: number) {
    const p = roundPoint({ lat, lng });
    own.current = p;
    onChangeRef.current(p);
  }

  // GPS or a pasted link moved the pin from outside: show it and zoom in.
  useEffect(() => {
    if (!value || !map.current) return;
    if (own.current && own.current.lat === value.lat && own.current.lng === value.lng) return;
    own.current = value;
    place(value.lat, value.lng, true, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.lat, value?.lng]);

  return (
    <View style={styles.wrap}>
      {/* Leaflet lays its panes out left-to-right: keep the map itself LTR inside the RTL page. */}
      <div ref={host} dir="ltr" style={{ height: HEIGHT, width: '100%' }} aria-label={ar.addresses.mapTitle} />
      {!value && (
        <View style={styles.hint} pointerEvents="none">
          <Text style={styles.hintText}>{ar.addresses.mapHint}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
  },
  hint: {
    position: 'absolute',
    top: spacing.sm,
    start: spacing.sm,
    end: spacing.sm,
    zIndex: 1000,
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
  hintText: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 20, color: colors.ink },
});
