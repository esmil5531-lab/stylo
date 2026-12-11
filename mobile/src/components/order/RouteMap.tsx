import { Ionicons } from '@expo/vector-icons';
import { useState, type ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { OrderDetail } from '@/api/types';
import { ar } from '@/i18n/ar';
import { colors, fonts, radius } from '@/theme';

type Route = NonNullable<OrderDetail['route']>;
/** Where the Stylo driver is drawn: not yet, at the store, half-way, or arrived. */
export type DriverPhase = 'none' | 'atStore' | 'onTheWay' | 'arrived';

const HEIGHT = 190;
const PIN = 38;
const MIN_GAP = 120;

/**
 * «خريطة تقريبية»: a drawn map (no tiles, no API key, same on phone and web) with the store and the
 * customer's address placed by district, a dotted route between them and the Stylo driver drawn by
 * the order's status — never a GPS position. North is up; the map is laid out LTR like any map.
 */
export function RouteMap({ route, phase }: { route: Route; phase: DriverPhase }) {
  const [width, setWidth] = useState(0);
  const pts = width ? project(route, width) : null;

  const t = phase === 'atStore' ? 0 : phase === 'onTheWay' ? 0.5 : phase === 'arrived' ? 1 : 0;
  const storeLabel = route.store.district ?? ar.orders.map.store;
  const homeLabel = route.home.district ?? ar.orders.map.home;

  return (
    <View
      style={styles.map}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={ar.orders.map.label(storeLabel, homeLabel)}
    >
      <View style={styles.sea}>
        <Text style={styles.seaText}>{ar.orders.map.sea}</Text>
      </View>
      {/* A few light streets so it reads as a map. */}
      {[0.42, 0.68].map((y) => (
        <View key={`h${y}`} style={[styles.streetH, { top: HEIGHT * y }]} />
      ))}
      {[0.22, 0.5, 0.8].map((x) => (
        <View key={`v${x}`} style={[styles.streetV, { start: `${x * 100}%` }]} />
      ))}

      {pts && (
        <>
          {dots(pts.a, pts.b).map((d, i, all) => (
            <View
              key={i}
              style={[
                styles.dot,
                { start: d.x - 2.5, top: d.y - 2.5 },
                phase !== 'none' && i / all.length <= t && styles.dotDone,
              ]}
            />
          ))}
          <Pin at={pts.a} icon="storefront" label={storeLabel} filled />
          <Pin at={pts.b} icon={phase === 'arrived' ? 'checkmark' : 'home'} label={homeLabel} />
          {phase !== 'none' && phase !== 'arrived' && (
            <View
              style={[
                styles.driver,
                {
                  start: pts.a.x + (pts.b.x - pts.a.x) * t - 15 + (phase === 'atStore' ? 22 : 0),
                  top: pts.a.y + (pts.b.y - pts.a.y) * t - 15 - (phase === 'atStore' ? 22 : 0),
                },
              ]}
            >
              <Ionicons name="car" size={16} color={colors.white} />
            </View>
          )}
        </>
      )}
    </View>
  );
}

function Pin({
  at,
  icon,
  label,
  filled,
}: {
  at: { x: number; y: number };
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  filled?: boolean;
}) {
  return (
    <View style={[styles.pinWrap, { start: at.x - 60, top: at.y - PIN / 2 }]} pointerEvents="none">
      <View style={[styles.pin, filled ? styles.pinStore : styles.pinHome]}>
        <Ionicons name={icon} size={18} color={filled ? colors.white : colors.secondary} />
      </View>
      <Text style={styles.pinLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Places both ends inside the box (north up, east right), far enough apart to read. */
function project(route: Route, width: number) {
  const top = 46;
  const bottom = HEIGHT - 34;
  const side = 70;
  const { store, home } = route;
  const kx = Math.cos((((store.lat + home.lat) / 2) * Math.PI) / 180);
  const dx = (home.lng - store.lng) * kx;
  const dy = home.lat - store.lat;
  const len = Math.hypot(dx, dy);
  // Direction from the store to the address (screen y grows downwards); same district → side by side.
  let ux = len > 1e-6 ? dx / len : 1;
  let uy = len > 1e-6 ? -dy / len : 0;
  // Keep the route mostly across the card: limit how steep it can be.
  if (Math.abs(uy) > 0.45) {
    uy = Math.sign(uy) * 0.45;
    ux = Math.sign(ux || 1) * Math.sqrt(1 - uy * uy);
  }
  const cx = width / 2;
  const cy = (top + bottom) / 2;
  const half = Math.max(MIN_GAP, Math.min(width - 2 * side, 260)) / 2;
  const clampX = (x: number) => Math.min(width - side, Math.max(side, x));
  const clampY = (y: number) => Math.min(bottom, Math.max(top, y));
  return {
    a: { x: clampX(cx - ux * half), y: clampY(cy - uy * half) },
    b: { x: clampX(cx + ux * half), y: clampY(cy + uy * half) },
  };
}

function dots(a: { x: number; y: number }, b: { x: number; y: number }) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(2, Math.floor((len - PIN) / 9));
  const out: { x: number; y: number }[] = [];
  for (let i = 1; i < n; i++) {
    const k = (PIN / 2 + ((len - PIN) * i) / n) / len;
    out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  }
  return out;
}

const styles = StyleSheet.create({
  map: {
    height: HEIGHT,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
    direction: 'ltr',
  },
  sea: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    height: 26,
    backgroundColor: colors.secondarySoft,
    justifyContent: 'center',
    alignItems: 'center',
  },
  seaText: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.secondary },
  streetH: { position: 'absolute', start: 0, end: 0, height: 6, backgroundColor: colors.surface, opacity: 0.8 },
  streetV: { position: 'absolute', top: 26, bottom: 0, width: 6, backgroundColor: colors.surface, opacity: 0.8 },
  dot: { position: 'absolute', width: 5, height: 5, borderRadius: 3, backgroundColor: colors.inkFaint },
  dotDone: { backgroundColor: colors.secondary },
  pinWrap: { position: 'absolute', width: 120, alignItems: 'center', gap: 2 },
  pin: {
    width: PIN,
    height: PIN,
    borderRadius: PIN / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  pinStore: { backgroundColor: colors.primary, borderColor: colors.surface },
  pinHome: { backgroundColor: colors.surface, borderColor: colors.secondary },
  pinLabel: {
    fontFamily: fonts.semiBold,
    fontSize: 11,
    lineHeight: 16,
    color: colors.ink,
    backgroundColor: colors.surface,
    paddingHorizontal: 6,
    borderRadius: radius.sm,
    overflow: 'hidden',
    textAlign: 'center',
    writingDirection: 'rtl',
  },
  driver: {
    position: 'absolute',
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.secondary,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
