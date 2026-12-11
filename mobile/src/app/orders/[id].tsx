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
import { ProductImage } from '@/components/ProductImage';
import { RouteMap, type DriverPhase } from '@/components/order/RouteMap';
import { supportWhatsAppMessageUrl } from '@/lib/support';
import { ar } from '@/i18n/ar';
import { formatDate, formatLibyanPhone, formatPrice } from '@/lib/format';
import { colors, fonts, radius, spacing } from '@/theme';


export default function OrderScreen() {
  const { signedIn } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const order = useOrder(id);
  return (
    <View style={styles.screen}>
      <ScreenHeader title={ar.orders.trackTitle} />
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

function driverPhase(order: OrderDetail): DriverPhase {
  if (order.status === 'shipped') return 'onTheWay';
  if (order.status === 'delivered') return 'arrived';
  if ((order.status === 'confirmed' || order.status === 'processing') && order.driverAssigned) return 'atStore';
  return 'none';
}

/**
 * «متابعة الطلب» (owner decision Dec 2026), top to bottom: the invoice number, a simple drawn map
 * (store → address by district, the driver drawn by status — never GPS), one headline + four steps,
 * the driver while the order is on its way, the pieces with their photo, a short invoice (products +
 * delivery) and Stylo support. The delivery code is kept out of sight behind «عرض رمز التسليم».
 */
function OrderBody({ order }: { order: OrderDetail }) {
  const cancelled = order.status === 'cancelled';
  const reachedIndex = STEPS.indexOf(order.status as (typeof STEPS)[number]);
  const a = order.shippingAddress;
  const [showCode, setShowCode] = useState(false);
  const support = supportWhatsAppMessageUrl(ar.orders.supportMessage(order.orderNumber));

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.invoiceHead}>
        <View style={{ flex: 1 }}>
          <Text style={styles.meta}>{ar.orders.invoiceNo}</Text>
          <Text style={styles.invoiceNo} selectable>
            {`\u2066#${order.orderNumber}\u2069`}
          </Text>
        </View>
        <View style={styles.invoiceSide}>
          <Text style={styles.meta}>{ar.orders.fromStore(order.store.name)}</Text>
          <Text style={styles.meta}>{ar.orders.placedOn(formatDate(order.placedAt))}</Text>
        </View>
      </View>

      <View style={[styles.card, styles.hero, cancelled && styles.heroCancelled]}>
        {!cancelled && order.route && (
          <View style={styles.mapWrap}>
            <RouteMap route={order.route} phase={driverPhase(order)} />
            <Text style={styles.mapNote}>{ar.orders.map.note}</Text>
          </View>
        )}
        <Text style={[styles.headline, cancelled && styles.headlineCancelled]}>{headline(order)}</Text>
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
              <View style={styles.driverIcon}>
                <Ionicons name="car" size={18} color={colors.white} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.meta}>{ar.orders.driverTitle}</Text>
                <Text style={styles.driverName}>{order.driver.name}</Text>
              </View>
              {order.driver.phone && <Text style={styles.driverPhone}>{formatLibyanPhone(order.driver.phone)}</Text>}
            </View>
            {order.driver.phone && (
              <Button
                title={ar.orders.callDriver}
                icon={<Ionicons name="call-outline" size={18} color={colors.white} />}
                onPress={() => void Linking.openURL(`tel:${order.driver!.phone}`).catch(() => undefined)}
              />
            )}
            {order.deliveryCode ? (
              showCode ? (
                <Pressable onPress={() => setShowCode(false)} accessibilityRole="button" style={styles.codeRow}>
                  <Text style={styles.meta}>{ar.orders.deliveryCodeTitle}</Text>
                  <Text style={styles.code} selectable>
                    {order.deliveryCode}
                  </Text>
                  <Text style={styles.meta}>{ar.orders.deliveryCodeLine}</Text>
                </Pressable>
              ) : (
                <Pressable onPress={() => setShowCode(true)} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.link}>{ar.orders.showCode}</Text>
                </Pressable>
              )
            ) : null}
          </View>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{ar.orders.piecesTitle}</Text>
        {order.items.map((it) => {
          const meta = [
            it.size ? ar.orders.size(it.size) : null,
            it.colorName ? ar.orders.color(it.colorName) : null,
            ar.orders.qty(it.quantity),
          ].filter(Boolean) as string[];
          return (
            <View key={it.id} style={styles.piece}>
              <ProductImage uri={it.imageUrl ?? null} colorHex={it.colorHex} name={it.name} style={styles.pieceImage} iconSize={28} />
              <View style={styles.pieceInfo}>
                <Text style={styles.pieceName} numberOfLines={2}>
                  {it.name}
                </Text>
                <Text style={styles.meta}>{ar.orders.pieceMeta(meta)}</Text>
                <View style={styles.pieceFoot}>
                  <Text style={styles.value}>{formatPrice(it.lineTotal, order.currency)}</Text>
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
              </View>
            </View>
          );
        })}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{ar.orders.invoiceTitle}</Text>
        <Line label={ar.orders.productsPrice} value={formatPrice(order.subtotal, order.currency)} />
        <Line label={ar.orders.deliveryPrice} value={formatPrice(order.shippingFee, order.currency)} />
        {order.discount > 0 && <Line label={ar.orders.discount} value={`− ${formatPrice(order.discount, order.currency)}`} />}
        <View style={styles.divider} />
        <Line label={ar.orders.total} value={formatPrice(order.total, order.currency)} strong />
        <Text style={styles.meta}>{ar.orders.cod}</Text>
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

      <View style={[styles.card, styles.supportCard]}>
        <View style={styles.driverRow}>
          <Ionicons name="chatbubbles-outline" size={22} color={colors.secondary} />
          <Text style={styles.sectionTitle}>{ar.orders.supportTitle}</Text>
        </View>
        <Text style={styles.meta}>{support ? ar.orders.supportText : ar.orders.supportSoon}</Text>
        {support && (
          <Button
            title={ar.orders.supportButton}
            variant="outline"
            icon={<Ionicons name="logo-whatsapp" size={18} color={colors.primary} />}
            onPress={() => void Linking.openURL(support).catch(() => undefined)}
          />
        )}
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
  invoiceHead: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, paddingHorizontal: spacing.xs },
  invoiceNo: { fontFamily: fonts.bold, fontSize: 26, lineHeight: 36, color: colors.ink, letterSpacing: 1, writingDirection: 'rtl' },
  invoiceSide: { alignItems: 'flex-end', gap: 2 },
  hero: { gap: spacing.sm },
  heroCancelled: { borderColor: colors.dangerSoft },
  mapWrap: { gap: 4, marginBottom: spacing.xs },
  mapNote: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.inkMuted },
  headline: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 32, color: colors.ink, writingDirection: 'rtl' },
  headlineCancelled: { color: colors.danger },
  steps: { flexDirection: 'row', marginTop: spacing.xs },
  stepCol: { flex: 1, alignItems: 'center', gap: 6 },
  stepTrack: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  bar: { flex: 1, height: 2, backgroundColor: colors.border },
  barDone: { backgroundColor: colors.secondary },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface },
  dotDone: { borderColor: colors.secondary, backgroundColor: colors.secondary },
  stepText: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.inkMuted },
  stepTextDone: { fontFamily: fonts.semiBold, color: colors.ink },
  driverBox: { gap: spacing.sm, marginTop: spacing.sm, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  driverRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  driverIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  driverName: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 26, color: colors.ink },
  driverPhone: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 24, color: colors.inkSecondary, writingDirection: 'ltr' },
  codeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  code: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 24, letterSpacing: 3, color: colors.ink, writingDirection: 'ltr' },
  link: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 20, color: colors.inkMuted, textDecorationLine: 'underline' },
  sectionTitle: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 26, color: colors.ink },
  piece: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  pieceImage: { width: 84, height: 105, borderRadius: radius.sm },
  pieceInfo: { flex: 1, gap: 4 },
  pieceName: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 24, color: colors.ink, writingDirection: 'rtl' },
  pieceFoot: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 },
  supportCard: { backgroundColor: colors.secondarySoft, borderColor: colors.secondarySoft },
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
  rtl: { writingDirection: 'rtl' },
  divider: { height: 1, backgroundColor: colors.border },
});
