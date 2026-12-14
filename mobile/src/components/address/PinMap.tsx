import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import type { LatLng } from '@/api/types';
import { ar } from '@/i18n/ar';
import { colors, fonts, radius, spacing } from '@/theme';

export interface PinMapProps {
  value: LatLng | null;
  onChange: (p: LatLng) => void;
}

/**
 * Phones (native build): no interactive map yet (a native map needs a paid Google key) — the pin
 * comes from «تحديد موقعي الحالي» or a pasted Google Maps link. The website uses PinMap.web.tsx.
 */
export function PinMap({ value }: PinMapProps) {
  return (
    <View style={styles.box}>
      <Ionicons name={value ? 'location' : 'map-outline'} size={32} color={colors.primary} />
      <Text style={styles.text}>{value ? ar.addresses.pinSet : ar.addresses.mapHintNative}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  text: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 20, color: colors.inkSecondary, textAlign: 'center' },
});
