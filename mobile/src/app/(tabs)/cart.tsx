import { useSession } from '@/lib/session';
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { errorMessage, siteLink } from '@/api/client';
import { useCart, useCheckout, useMe, useSetCartQuantity, useShareCart } from '@/api/hooks';
import type { Cart, CheckoutResult } from '@/api/types';
import { PieceThumbs } from '@/components/order/PieceThumbs';
import { Button } from '@/components/Button';
import { CartGroupCard } from '@/components/cart/CartGroupCard';
import { addressLine } from '@/components/address/AddressCard';
import { DirectDeliveryCard } from '@/components/DirectDeliveryCard';
import { EmptyState, QueryState } from '@/components/QueryState';
import { ar } from '@/i18n/ar';
import { track } from '@/lib/analytics';
import { deliveryModeLabel, formatPrice } from '@/lib/format';
import { colors, fonts, radius, spacing } from '@/theme';


export default function CartScreen() {
  const { signedIn, hasSession } = useSession();
  const cart = useCart();
  const share = useShareCart();
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ result: CheckoutResult; photos: (string | null)[] } | null>(null);

  const onShare = () =>
    share.mutate(undefined, {
      onSuccess: async ({ token }) => {
        // An https link on the website's domain: it opens the site for anyone (no app needed) and
        // the app directly where it is installed (app links / universal links, app.config.ts).
        const link = siteLink(`/shared-cart/${token}`);
        setShareLink(link);
        if (Platform.OS !== 'web') {
          await Share.share({ message: ar.cart.shareMessage(link) }).catch(() => undefined);
        }
      },
    });

  const hasItems = (cart.data?.itemsCount ?? 0) > 0;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>{ar.cart.title}</Text>
        {hasItems && !placed && (
          <Pressable onPress={onShare} style={styles.shareBtn} disabled={share.isPending} hitSlop={6}>
            <Ionicons name="share-social-outline" size={18} color={colors.primary} />
            <Text style={styles.shareText}>{ar.cart.share}</Text>
          </Pressable>
        )}
      </View>

      {placed ? (
        <OrderPlaced result={placed.result} photos={placed.photos} onDone={() => setPlaced(null)} />
      ) : (
        <QueryState query={cart} minHeight={300}>
          {(data) =>
            !hasSession || data.itemsCount === 0 ? (
              <EmptyState
                icon="bag-handle-outline"
                title={ar.cart.empty}
                hint={ar.cart.emptyHint}
                action={
                  <Button title={ar.cart.startShopping} onPress={() => router.navigate('/')} style={styles.cta} />
                }
              />
            ) : (
              <CartContent
                cart={data}
                signedIn={signedIn}
                shareLink={shareLink}
                shareError={share.isError ? errorMessage(share.error) : null}
                onPlaced={(r, photos) => {
                  setShareLink(null);
                  setPlaced({ result: r, photos });
                }}
              />
            )
          }
        </QueryState>
      )}
    </SafeAreaView>
  );
}

function CartContent({
  cart,
  signedIn,
  shareLink,
  shareError,
  onPlaced,
}: {
  cart: Cart;
  /** Guests see their cart; «إتمام الطلب» first asks for the phone (code once per device). */
  signedIn: boolean;
  shareLink: string | null;
  shareError: string | null;
  /** With the photos of the pieces just ordered, shown on the confirmation. */
  onPlaced: (r: CheckoutResult, photos: (string | null)[]) => void;
}) {
  const setQty = useSetCartQuantity();
  const checkout = useCheckout();
  // The default address prices delivery in this quote (city → same-city or intercity).
  const me = useMe();
  const address = me.data?.defaultAddress ?? null;

  const signIn = () => router.push({ pathname: '/login', params: { next: '/cart' } });

  // Non-empty carts always have a store, the delivery and the total.
  if (!cart.store || !cart.delivery || cart.total === null) return null;
  const option = cart.delivery;
  const total = cart.total;

  return (
    <>
      <ScrollView contentContainerStyle={styles.content}>
        {shareLink && (
          <View style={styles.notice}>
            <Text style={styles.noticeTitle}>{ar.cart.shareReady}</Text>
            <Text selectable style={styles.link}>
              {shareLink}
            </Text>
          </View>
        )}
        {shareError && <Text style={styles.error}>{shareError}</Text>}

        <CartGroupCard
          store={cart.store}
          items={cart.items}
          subtotal={cart.subtotal}
          currency={cart.currency}
          onQuantity={(variantId, quantity) => setQty.mutate({ variantId, quantity })}
          busy={setQty.isPending}
        />
        {setQty.isError && <Text style={styles.error}>{errorMessage(setQty.error)}</Text>}

        <Text style={styles.section}>{ar.cart.deliverTo}</Text>
        {!signedIn ? (
          <Pressable
            style={[styles.addressCard, styles.addressMissing]}
            onPress={signIn}
            accessibilityRole="button"
          >
            <Ionicons name="phone-portrait-outline" size={22} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.addressTitle}>{ar.cart.guestTitle}</Text>
              <Text style={styles.addressLine}>{ar.cart.guestHint}</Text>
            </View>
          </Pressable>
        ) : address ? (
          <Pressable
            style={styles.addressCard}
            onPress={() => router.push('/addresses?select=1' as Href)}
            accessibilityRole="button"
            accessibilityLabel={`${ar.cart.deliverTo}: ${addressLine(address)}. ${ar.cart.change}`}
          >
            <Ionicons name="location" size={20} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.addressTitle}>{address.label ?? address.recipientName}</Text>
              <Text style={styles.addressLine} numberOfLines={2}>
                {addressLine(address)}
                {address.landmark ? ` · ${address.landmark}` : ''}
              </Text>
            </View>
            <Text style={styles.change}>{ar.cart.change}</Text>
          </Pressable>
        ) : (
          me.data && (
            <Pressable
              style={[styles.addressCard, styles.addressMissing]}
              onPress={() => router.push('/addresses/new?select=1' as Href)}
              accessibilityRole="button"
            >
              <Ionicons name="add-circle" size={22} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.addressTitle}>{ar.cart.addAddress}</Text>
                <Text style={styles.addressLine}>{ar.cart.addAddressHint}</Text>
              </View>
            </Pressable>
          )
        )}

        {cart.coverage && (
          <View style={styles.coverage} accessibilityRole="alert">
            <Ionicons name="location-outline" size={20} color={colors.warning} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.coverageTitle}>{ar.cart.coverageTitle}</Text>
              <Text style={styles.coverageText}>{cart.coverage.message}</Text>
            </View>
          </View>
        )}

        {/* One direct delivery (no fast / regular choice); hidden for an address it cannot reach. */}
        {!cart.coverage && (
          <>
            <Text style={styles.section}>{ar.delivery.title}</Text>
            <DirectDeliveryCard fee={option.fee} currency={cart.currency} option={option} />
          </>
        )}

        <View style={styles.summary}>
          <Row label={ar.cart.subtotal} value={formatPrice(cart.subtotal, cart.currency)} />
          {!cart.coverage && (
            <>
              <Row
                label={ar.delivery.fee}
                value={option.fee === 0 ? ar.delivery.free : formatPrice(option.fee, cart.currency)}
              />
              <View style={styles.divider} />
              <Row label={ar.cart.total} value={formatPrice(total, cart.currency)} strong />
            </>
          )}
        </View>
      </ScrollView>

      <View style={styles.footer}>
        {cart.coverage ? (
          <Text style={styles.error}>{ar.cart.coverageBlocked}</Text>
        ) : (
          cart.hasIssues && <Text style={styles.error}>{ar.cart.fixIssues}</Text>
        )}
        {me.data && !address && <Text style={styles.error}>{ar.cart.addAddress}</Text>}
        {checkout.isError && <Text style={styles.error}>{errorMessage(checkout.error)}</Text>}
        <Button
          title={cart.coverage ? ar.cart.checkout : `${ar.cart.checkout} · ${formatPrice(total, cart.currency)}`}
          loading={checkout.isPending}
          disabled={cart.hasIssues || !!cart.coverage || (signedIn && !address)}
          onPress={() => {
            track({ kind: 'checkout_start' });
            if (!signedIn) return signIn();
            if (address) {
              // The total she saw: the server refuses if a price changed meanwhile (price_changed).
              checkout.mutate(
                { addressId: address.id, expectedTotal: total },
                { onSuccess: (r) => onPlaced(r, cart.items.map((i) => i.imageUrl)) },
              );
            }
          }}
        />
      </View>
    </>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, strong && styles.strong]}>{label}</Text>
      <Text style={[styles.rowValue, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

function OrderPlaced({
  result,
  photos,
  onDone,
}: {
  result: CheckoutResult;
  photos: (string | null)[];
  onDone: () => void;
}) {
  return (
    <ScrollView contentContainerStyle={[styles.content, styles.placed]}>
      <View style={styles.placedIcon}>
        <Ionicons name="checkmark" size={40} color={colors.white} />
      </View>
      <Text style={styles.placedTitle}>{ar.cart.orderPlaced}</Text>
      <Text style={styles.placedHint}>{ar.cart.orderPlacedHint(result.orderNumber, result.store.name)}</Text>
      <PieceThumbs uris={photos} count={photos.length} size={64} />
      <View style={styles.placedCard}>
        <Row
          label={deliveryModeLabel(result.deliveryMode)}
          value={formatPrice(result.deliveryFee, result.currency)}
        />
        <Row label={ar.cart.total} value={formatPrice(result.total, result.currency)} strong />
      </View>
      <Button
        title={ar.cart.viewOrder}
        onPress={() => {
          onDone();
          router.push({ pathname: '/orders/[id]', params: { id: result.id } });
        }}
        style={styles.cta}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  title: { fontFamily: fonts.extraBold, fontSize: 22, color: colors.ink },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
  },
  shareText: { fontFamily: fonts.semiBold, fontSize: 13, color: colors.primary },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  section: { fontFamily: fonts.extraBold, fontSize: 17, color: colors.ink, marginTop: spacing.xs },
  notice: { backgroundColor: colors.successSoft, borderRadius: radius.md, padding: 12, gap: 4 },
  coverage: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'flex-start',
    backgroundColor: colors.warningSoft,
    borderRadius: radius.md,
    padding: 12,
  },
  coverageTitle: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 22, color: colors.warning },
  coverageText: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 21, color: colors.ink },
  noticeTitle: { fontFamily: fonts.bold, fontSize: 13, color: colors.success },
  link: { fontFamily: fonts.regular, fontSize: 12, color: colors.ink, writingDirection: 'ltr' },
  error: { fontFamily: fonts.semiBold, fontSize: 13, color: colors.danger, textAlign: 'center' },
  summary: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowLabel: { fontFamily: fonts.regular, fontSize: 14, color: colors.inkMuted, flexShrink: 1 },
  rowValue: { fontFamily: fonts.bold, fontSize: 14, color: colors.ink },
  strong: { fontFamily: fonts.extraBold, fontSize: 16, color: colors.ink },
  divider: { height: 1, backgroundColor: colors.border },
  addressCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  addressMissing: { borderStyle: 'dashed', borderColor: colors.primary, backgroundColor: colors.primarySoft },
  addressTitle: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 22, color: colors.ink },
  addressLine: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.inkMuted },
  change: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 22, color: colors.primary },
  footer: {
    padding: spacing.md,
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  cta: { alignSelf: 'stretch', marginTop: spacing.md },
  placed: { alignItems: 'center', paddingTop: spacing.xl },
  placedIcon: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: colors.success,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placedTitle: { fontFamily: fonts.extraBold, fontSize: 20, color: colors.ink },
  placedHint: { fontFamily: fonts.regular, fontSize: 14, color: colors.inkMuted },
  placedCard: {
    alignSelf: 'stretch',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
});
