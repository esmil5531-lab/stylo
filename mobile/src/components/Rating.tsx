import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import { Stars } from '@/components/Stars';
import { ar } from '@/i18n/ar';
import { colors, fonts } from '@/theme';

/**
 * Ratings next to a product or a store. `compact` (cards): «★ 4.8 (320)»; `full` (product and
 * store pages): five stars filled to the average + «4.3 · 12 تقييمات». Nothing when there are no
 * reviews yet (never «0.0»).
 */
export function Rating({
  value,
  count,
  size = 12,
  variant = 'compact',
}: {
  value: number;
  count?: number;
  size?: number;
  variant?: 'compact' | 'full';
}) {
  if (count === 0 || !value) return null;
  const v = Number(value);
  if (variant === 'full') {
    return (
      <View style={styles.row}>
        <Stars value={v} size={size + 2} />
        <Text style={[styles.value, { fontSize: size, lineHeight: size * 1.6 }]}>{v.toFixed(1)}</Text>
        {count != null && (
          <Text style={[styles.count, { fontSize: size - 1, lineHeight: size * 1.6 }]}>· {ar.reviews.count(count)}</Text>
        )}
      </View>
    );
  }
  return (
    <View style={styles.row}>
      <Ionicons name="star" size={size} color={colors.star} />
      <Text style={[styles.value, { fontSize: size }]}>{v.toFixed(1)}</Text>
      {count != null && <Text style={[styles.count, { fontSize: size - 1 }]}>({count})</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  value: { fontFamily: fonts.bold, color: colors.ink },
  count: { fontFamily: fonts.regular, color: colors.inkMuted, writingDirection: 'rtl' },
});
