import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';

import type { OperationsDriver, OperationsOrder, OperationsStore } from '@/api/types';

/**
 * The Tripoli operations map: free OpenStreetMap tiles drawn with Leaflet (no API key, no cost).
 * Pins are plain HTML (no image files): stores = navy squares, orders = round pins (red when late,
 * dashed when the position is the district centre), drivers = teal/amber discs with their initial.
 * Clicking a pin selects it; in `picking` mode a click on the map returns that point instead.
 */
export type MapSelection = { kind: 'order' | 'driver' | 'store'; id: string } | null;

const TRIPOLI: L.LatLngExpression = [32.875, 13.19];

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function pin(className: string, label: string, title: string) {
  return L.divIcon({
    className: '',
    html: `<div class="ops-pin ${className}" title="${esc(title)}"><span>${esc(label)}</span></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

export function OpsMap({
  orders,
  drivers,
  stores,
  selected,
  onSelect,
  picking,
  pickedPoint,
  onPick,
}: {
  orders: OperationsOrder[];
  drivers: OperationsDriver[];
  stores: OperationsStore[];
  selected: MapSelection;
  onSelect: (s: MapSelection) => void;
  picking: boolean;
  pickedPoint: { lat: number; lng: number } | null;
  onPick: (p: { lat: number; lng: number }) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const handlers = useRef({ onSelect, onPick, picking });
  handlers.current = { onSelect, onPick, picking };

  useEffect(() => {
    if (!box.current || map.current) return;
    const m = L.map(box.current, { zoomControl: true, attributionControl: true }).setView(TRIPOLI, 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    }).addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => {
      if (handlers.current.picking) handlers.current.onPick({ lat: e.latlng.lat, lng: e.latlng.lng });
    });
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    // The container may get its final size after layout (drawer, cards → re-measure).
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      layer.current = null;
    };
  }, []);

  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    const isSel = (kind: string, id: string) => selected?.kind === kind && selected.id === id;
    const add = (marker: L.Marker, sel: MapSelection) => {
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        if (!handlers.current.picking) handlers.current.onSelect(sel);
      });
      marker.addTo(g);
    };

    for (const s of stores) {
      if (!s.location) continue;
      const cls = `ops-pin-store${s.location.approx ? ' approx' : ''}${isSel('store', s.id) ? ' selected' : ''}`;
      const title = `${s.name}${s.district ? ` — ${s.district}` : ''}${s.location.approx ? ' (موقع تقريبي)' : ''}`;
      add(L.marker([s.location.lat, s.location.lng], { icon: pin(cls, s.name.slice(0, 1), title), zIndexOffset: 100 }), {
        kind: 'store',
        id: s.id,
      });
    }
    for (const o of orders) {
      if (!o.location) continue;
      const cls =
        `ops-pin-order${o.late ? ' late' : ''}${o.location.approx ? ' approx' : ''}` +
        `${isSel('order', o.id) ? ' selected' : ''}`;
      const title = `#${o.orderNumber} · ${o.store.name}${o.address.district ? ` · ${o.address.district}` : ''}${o.lateReason ? ` · ${o.lateReason}` : ''}`;
      add(L.marker([o.location.lat, o.location.lng], { icon: pin(cls, String(o.orderNumber).slice(-3), title), zIndexOffset: o.late ? 300 : 200 }), {
        kind: 'order',
        id: o.id,
      });
    }
    for (const d of drivers) {
      if (!d.location) continue;
      const cls = `ops-pin-driver ${d.status}${d.location.stale ? ' stale' : ''}${isSel('driver', d.id) ? ' selected' : ''}`;
      const title = `${d.name}${d.location.stale ? ' (موقع قديم)' : ''}`;
      add(L.marker([d.location.lat, d.location.lng], { icon: pin(cls, d.name.slice(0, 1), title), zIndexOffset: 400 }), {
        kind: 'driver',
        id: d.id,
      });
    }
    if (pickedPoint) {
      L.marker([pickedPoint.lat, pickedPoint.lng], { icon: pin('ops-pin-picked', '＋', 'الموقع الجديد') }).addTo(g);
    }
  }, [orders, drivers, stores, selected, pickedPoint]);

  // Centre on what was picked from a list.
  useEffect(() => {
    const m = map.current;
    if (!m || !selected) return;
    const p =
      selected.kind === 'order'
        ? orders.find((o) => o.id === selected.id)?.location
        : selected.kind === 'driver'
          ? drivers.find((d) => d.id === selected.id)?.location
          : stores.find((s) => s.id === selected.id)?.location;
    if (p) m.panTo([p.lat, p.lng]);
    // Only when the selection changes, not on every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.kind, selected?.id]);

  return (
    <div
      ref={box}
      dir="ltr"
      className={`ops-map${picking ? ' picking' : ''}`}
      role="application"
      aria-label="خريطة العمليات في طرابلس"
    />
  );
}
