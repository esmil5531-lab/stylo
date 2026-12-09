import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import { ar } from '@/i18n/ar';
import { formatPrice } from '@/lib/format';
import { colors, fonts, radius, spacing } from '@/theme';

/** «توصيل مباشر» — the one delivery of every order (no fast/regular choice), with its fee. */
export function DirectDeliveryCard({ fee, currency }: { fee: number; currency: string }) {
  return (
    <View style={styles.card} accessible accessibilityLabel={`${ar.delivery.direct}، ${ar.delivery.fee} ${fee === 0 ? ar.delivery.free : formatPrice(fee, currency)}`}>
      <View style={styles.icon}>
        <MaterialCommunityIcons name="truck-outline" size={20} color={colors.white} />
      </View>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{ar.delivery.direct}</Text>
          <Text style={styles.fee}>{fee === 0 ? ar.delivery.free : formatPrice(fee, currency)}</Text>
        </View>
        <Text style={styles.hint}>{ar.delivery.directHint}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  icon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  title: { fontFamily: fonts.bold, fontSize: 15, lineHeight: 22, color: colors.ink },
  fee: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 22, color: colors.ink },
  hint: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 19, color: colors.inkMuted },
});
