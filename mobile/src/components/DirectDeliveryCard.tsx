import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import type { DeliveryOption } from '@/api/types';
import { ar } from '@/i18n/ar';
import { formatDate, formatPrice } from '@/lib/format';
import { colors, fonts, radius, spacing } from '@/theme';

/**
 * «توصيل مباشر» — the one delivery of every order (no fast/regular choice), with its fee.
 * With a cap or a delivery offer (migration 0037): the store's fee struck through, the offer's
 * name and end date, and «أضف منتجات بـ X لتحصل على …» when a better offer is close.
 */
export function DirectDeliveryCard({
  fee,
  currency,
  option,
}: {
  fee: number;
  currency: string;
  option?: Pick<DeliveryOption, 'baseFee' | 'capped' | 'offer' | 'nextOffer'>;
}) {
  const base = option?.baseFee;
  const lowered = base !== undefined && base > fee;
  const next = option?.nextOffer;
  return (
    <View style={styles.card} accessible accessibilityLabel={`${ar.delivery.direct}، ${ar.delivery.fee} ${fee === 0 ? ar.delivery.free : formatPrice(fee, currency)}`}>
      <View style={styles.icon}>
        <MaterialCommunityIcons name="truck-outline" size={20} color={colors.white} />
      </View>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{ar.delivery.direct}</Text>
          <View style={styles.prices}>
            {lowered && <Text style={styles.was}>{formatPrice(base, currency)}</Text>}
            <Text style={[styles.fee, lowered && styles.feeDeal]}>
              {fee === 0 ? ar.delivery.free : formatPrice(fee, currency)}
            </Text>
          </View>
        </View>
        {lowered && (
          <Text style={styles.deal}>
            {option?.offer
              ? ar.delivery.offerUntil(option.offer.title, formatDate(option.offer.endsAt))
              : ar.delivery.capped}
          </Text>
        )}
        <Text style={styles.hint}>{ar.delivery.directHint}</Text>
        {next && (
          <Text style={styles.next}>
            {ar.delivery.nextOffer(
              formatPrice(next.remaining, currency),
              next.fee === 0 ? ar.delivery.freeDelivery : ar.delivery.dealFee(formatPrice(next.fee, currency)),
            )}
          </Text>
        )}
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
  prices: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  was: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 20,
    color: colors.inkMuted,
    textDecorationLine: 'line-through',
  },
  feeDeal: { color: colors.secondary },
  deal: { fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 19, color: colors.secondary },
  next: {
    fontFamily: fonts.semiBold,
    fontSize: 12,
    lineHeight: 19,
    color: colors.ink,
    marginTop: 2,
  },
  hint: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 19, color: colors.inkMuted },
});
