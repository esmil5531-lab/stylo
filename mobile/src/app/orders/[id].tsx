import { useSession } from '@/lib/session';
import { SignInPrompt } from '@/components/SignInPrompt';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { errorMessage } from '@/api/client';
import { useCancelOrder, useOrder } from '@/api/hooks';
import { Button } from '@/components/Button';
import type { OrderDetail } from '@/api/types';
import { QueryState } from '@/components/QueryState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { ar } from '@/i18n/ar';
import { formatDate, formatLibyanPhone, formatPrice } from '@/lib/format';
import { colors, fonts, radius, spacing } from '@/theme';


export default function OrderScreen() {
  const { signedIn } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const order = useOrder(id);
  return (
    <View style={styles.screen}>
      <ScreenHeader title={order.data ? ar.orders.number(order.data.orderNumber) : ''} />
      {!signedIn ? (
        <SignInPrompt />
      ) : (
      <QueryState query={order} minHeight={400}>
        {(o) => <OrderBody order={o} />}
      </QueryState>
      )}
    </View>
  );
}

/** The four steps the customer follows (pending = none reached yet). */
const STEPS = ['confirmed', 'processing', 'shipped', 'delivered'] as const;

function headline(order: OrderDetail): string {
  const h = ar.orders.headline;
  switch (order.status) {
    case 'pending':
      return h.pending;
    case 'confirmed':
    case 'processing':
      return order.driverAssigned ? h.driverComing : h.preparing;
    case 'shipped':
      return h.onTheWay;
    case 'delivered':
      return h.delivered;
    default:
      return h.cancelled;
  }
}

/**
 * Order tracking, kept short: one sentence for where the order is, four dots, then — only once the
 * driver has picked it up from the store — the driver (name, direct phone, «اتصال بالمندوب») and the
 * delivery code on one quiet line. Both disappear after delivery or cancellation (the API sends
 * them only while the order is on its way).
 */
function OrderBody({ order }: { order: OrderDetail }) {
  const cancelled = order.status === 'cancelled';
  const reachedIndex = STEPS.indexOf(order.status as (typeof STEPS)[number]);
  const a = order.shippingAddress;

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={[styles.card, styles.hero, cancelled && styles.heroCancelled]}>
        <Text style={[styles.headline, cancelled && styles.headlineCancelled]}>{headline(order)}</Text>
        <Text style={styles.meta}>{ar.orders.fromStore(order.store.name)}</Text>
        {cancelled && order.cancelReason ? (
          <Text style={styles.reasonText}>{ar.orders.cancelReason(order.cancelReason)}</Text>
        ) : null}

        {!cancelled && (
          <View style={styles.steps} accessibilityRole="progressbar" accessibilityLabel={headline(order)}>
            {STEPS.map((s, i) => {
              const done = i <= reachedIndex;
              return (
                <View key={s} style={styles.stepCol}>
                  <View style={styles.stepTrack}>
                    {i > 0 && <View style={[styles.bar, i <= reachedIndex && styles.barDone]} />}
                    <View style={[styles.dot, done && styles.dotDone]} />
                    {i < STEPS.length - 1 && <View style={[styles.bar, i < reachedIndex && styles.barDone]} />}
                  </View>
                  <Text style={[styles.stepText, done && styles.stepTextDone]}>{ar.orders.steps[s]}</Text>
                </View>
              );
            })}
          </View>
        )}

        {order.driver && (
          <View style={styles.driverBox}>
            <View style={styles.driverRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.meta}>{ar.orders.driverTitle}</Text>
                <Text style={styles.driverName}>{order.driver.name}</Text>
                {order.driver.phone && <Text style={styles.driverPhone}>{formatLibyanPhone(order.driver.phone)}</Text>}
              </View>
            </View>
            {order.driver.phone && (
              <Button
                title={ar.orders.callDriver}
                icon={<Ionicons name="call-outline" size={18} color={colors.white} />}
                onPress={() => void Linking.openURL(`tel:${order.driver!.phone}`).catch(() => undefined)}
              />
            )}
          </View>
        )}

        {order.deliveryCode ? (
          <View
            style={styles.codeLine}
            accessibilityLabel={`${ar.orders.deliveryCodeTitle} ${order.deliveryCode}، ${ar.orders.deliveryCodeLine}`}
          >
            <Text style={styles.codeLabel}>{ar.orders.deliveryCodeTitle}</Text>
            <Text style={styles.code} selectable>
              {order.deliveryCode}
            </Text>
            <Text style={styles.codeHint}>{ar.orders.deliveryCodeLine}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.card}>
        {order.items.map((it) => (
          <View key={it.id} style={styles.row}>
            <Text style={styles.itemName} numberOfLines={1}>
              {it.name} {[it.colorName, it.size].filter(Boolean).length ? `(${[it.colorName, it.size].filter(Boolean).join(' · ')})` : ''} × {it.quantity}
            </Text>
            {order.status === 'delivered' && it.productId && (
              <Pressable
                onPress={() => router.push({ pathname: '/product/[id]', params: { id: it.productId! } })}
                accessibilityRole="button"
                hitSlop={6}
              >
                <Text style={styles.rate}>{ar.reviews.rateItem}</Text>
              </Pressable>
            )}
          </View>
        ))}
        <View style={styles.divider} />
        <Line label={ar.orders.totalWithDelivery(formatPrice(order.shippingFee, order.currency))} value={formatPrice(order.total, order.currency)} strong />
        {(order.returns ?? []).map((r) => (
          <View key={r.number} style={styles.returnBox}>
            <Text style={styles.returnTitle}>{ar.orders.returnTitle(r.number, formatPrice(r.refund, order.currency))}</Text>
            <Text style={styles.returnItems}>
              {r.items.map((i) => ar.orders.returnItem(i.name, i.quantity)).join('، ')} · {formatDate(r.at)}
            </Text>
          </View>
        ))}
        <View style={styles.divider} />
        <Text style={[styles.meta, styles.rtl]} numberOfLines={2}>
          {ar.orders.shipTo}: {[a.city, a.district, a.street, a.landmark].filter(Boolean).join('، ')}
        </Text>
      </View>

      {order.status === 'pending' && <CancelOrder id={order.id} />}
    </ScrollView>
  );
}

/** «قيد الانتظار» only: the store has not confirmed yet, the customer may still cancel. */
function CancelOrder({ id }: { id: string }) {
  const cancel = useCancelOrder();
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return <Button title={ar.orders.cancel} variant="outline" onPress={() => setConfirming(true)} />;
  }
  return (
    <View style={[styles.card, styles.confirm]}>
      <Text style={styles.value}>{ar.orders.cancelConfirm}</Text>
      <Text style={styles.meta}>{ar.orders.cancelHint}</Text>
      <View style={styles.actions}>
        <Button
          title={ar.orders.cancelYes}
          loading={cancel.isPending}
          onPress={() => cancel.mutate({ id }, { onSettled: () => setConfirming(false) })}
          style={{ flex: 1 }}
        />
        <Button title={ar.common.back} variant="outline" onPress={() => setConfirming(false)} style={{ flex: 1 }} />
      </View>
      {cancel.isError && <Text style={styles.error}>{errorMessage(cancel.error)}</Text>}
    </View>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.meta, strong && styles.strong]}>{label}</Text>
      <Text style={[styles.value, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.surface,
  },
  hero: { gap: spacing.sm, paddingVertical: spacing.lg },
  heroCancelled: { borderColor: colors.dangerSoft },
  headline: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 32, color: colors.ink, writingDirection: 'rtl' },
  headlineCancelled: { color: colors.danger },
  steps: { flexDirection: 'row', marginTop: spacing.sm },
  stepCol: { flex: 1, alignItems: 'center', gap: 6 },
  stepTrack: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  bar: { flex: 1, height: 2, backgroundColor: colors.border },
  barDone: { backgroundColor: colors.secondary },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface },
  dotDone: { borderColor: colors.secondary, backgroundColor: colors.secondary },
  stepText: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.inkMuted },
  stepTextDone: { fontFamily: fonts.semiBold, color: colors.ink },
  driverBox: {
    gap: spacing.sm,
    marginTop: spacing.sm,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  driverRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  driverName: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 26, color: colors.ink },
  driverPhone: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 24, color: colors.inkSecondary, writingDirection: 'ltr', alignSelf: 'flex-start' },
  codeLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  codeLabel: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 22, color: colors.inkMuted },
  code: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 26, letterSpacing: 3, color: colors.ink, writingDirection: 'ltr' },
  codeHint: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.inkMuted },
  returnBox: { gap: 2, padding: spacing.sm, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted, marginTop: spacing.xs },
  returnTitle: { fontFamily: fonts.semiBold, fontSize: 13, lineHeight: 20, color: colors.ink },
  returnItems: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.inkMuted, writingDirection: 'rtl' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  meta: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.inkMuted },
  rate: { fontFamily: fonts.semiBold, fontSize: 13, lineHeight: 20, color: colors.secondary },
  reasonText: { fontFamily: fonts.semiBold, fontSize: 14, lineHeight: 22, color: colors.danger },
  confirm: { borderColor: colors.primary },
  actions: { flexDirection: 'row', gap: spacing.sm },
  error: { fontFamily: fonts.semiBold, fontSize: 13, lineHeight: 20, color: colors.danger },
  value: { fontFamily: fonts.bold, fontSize: 14, color: colors.ink },
  strong: { fontFamily: fonts.extraBold, fontSize: 16, color: colors.ink },
  itemName: { flex: 1, fontFamily: fonts.regular, fontSize: 14, lineHeight: 22, color: colors.ink, writingDirection: 'rtl' },
  rtl: { writingDirection: 'rtl' },
  divider: { height: 1, backgroundColor: colors.border },
});
