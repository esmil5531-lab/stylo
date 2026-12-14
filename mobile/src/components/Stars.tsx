import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';

import { ar } from '@/i18n/ar';
import { colors } from '@/theme';

/**
 * Five stars filled to the exact average (4.3 → four full stars and a third of the fifth). The
 * partial star is an outline with a filled star clipped on top. The clip is a flex child of a row
 * (no absolute `start`, which the website maps to `left`), so it sits on the reading side and the
 * star fills right-to-left in Arabic like the row itself — on phones and on the website.
 */
export function Stars({ value, size = 14, gap = 2 }: { value: number; size?: number; gap?: number }) {
  const v = Math.max(0, Math.min(5, value));
  return (
    <View style={[styles.row, { gap }]} accessibilityRole="image" accessibilityLabel={ar.reviews.star(Math.round(v * 10) / 10)}>
      {[0, 1, 2, 3, 4].map((i) => {
        // Rounded to quarters so 4.96 reads as five stars and 4.1 as barely a fifth.
        const fill = Math.round(Math.max(0, Math.min(1, v - i)) * 4) / 4;
        return (
          <View key={i} style={[styles.cell, { width: size, height: size }]}>
            <View style={StyleSheet.absoluteFill}>
              <Ionicons name="star-outline" size={size} color={colors.star} />
            </View>
            {fill > 0 && (
              <View style={[styles.clip, { width: size * fill, height: size }]}>
                <View style={{ width: size, height: size, flexShrink: 0 }}>
                  <Ionicons name="star" size={size} color={colors.star} />
                </View>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  cell: { flexDirection: 'row' },
  clip: { flexDirection: 'row', overflow: 'hidden' },
});
