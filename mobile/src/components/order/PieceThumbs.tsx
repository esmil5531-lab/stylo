import { StyleSheet, Text, View } from 'react-native';

import { colors, fonts, radius } from '@/theme';

import { ProductImage } from '../ProductImage';

/**
 * Photos of an order's pieces in a row (orders list, order placed): the customer sees what he
 * bought at a glance. «+N» when the order has more pieces than photos shown.
 */
export function PieceThumbs({ uris, count, size = 56 }: { uris: (string | null | undefined)[]; count?: number; size?: number }) {
  const shown = uris.slice(0, 4);
  const more = Math.max(0, (count ?? uris.length) - shown.length);
  if (shown.length === 0) return null;
  return (
    <View style={styles.row}>
      {shown.map((uri, i) => (
        <View key={`${uri}-${i}`} style={[styles.thumb, { width: size, height: size * 1.25 }]}>
          <ProductImage uri={uri} iconSize={size * 0.45} />
        </View>
      ))}
      {more > 0 && (
        <View style={[styles.thumb, styles.more, { width: size, height: size * 1.25 }]}>
          <Text style={styles.moreText}>+{more}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  thumb: {
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  more: { alignItems: 'center', justifyContent: 'center' },
  moreText: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 20, color: colors.inkSecondary, writingDirection: 'ltr' },
});
