import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useStore, useStoreReviews } from '@/api/hooks';
import { DeliveryBadge } from '@/components/DeliveryBadge';
import { ProductGrid } from '@/components/ProductGrid';
import { RatingSummary, ReviewItem } from '@/components/product/ReviewsSection';
import { QueryState } from '@/components/QueryState';
import { Rating } from '@/components/Rating';
import { ScreenHeader } from '@/components/ScreenHeader';
import { StoreAvatar } from '@/components/StoreAvatar';
import { ar } from '@/i18n/ar';
import { formatPrice } from '@/lib/format';
import { colors, fonts, radius, spacing } from '@/theme';

export default function StoreScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const store = useStore(slug);
  return (
    <View style={styles.screen}>
      <ScreenHeader title={store.data?.name ?? ''} />
      <QueryState query={store} minHeight={400}>
        {(s) => (
          <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl, gap: spacing.md }}>
            <View style={styles.hero}>
              <StoreAvatar logoUrl={s.logoUrl} logoText={s.logoText} brandColor={s.brandColor} size={84} />
              <Text style={styles.name}>{s.name}</Text>
              <Rating value={s.rating} count={s.ratingCount} size={14} variant="full" />
              <Text style={styles.meta}>
                {s.city} · {ar.store.prepTime(s.prepHours)}
              </Text>
              <Text style={styles.meta}>
                {ar.delivery.fee}: {formatPrice(s.deliveryFee)}
              </Text>
              {s.deliveryDeal && (
                <View style={styles.deal}>
                  <DeliveryBadge deal={s.deliveryDeal} />
                </View>
              )}
            </View>
            <Text style={styles.section}>{ar.store.products}</Text>
            <ProductGrid products={s.products} />
            <StoreReviewsSection slug={s.slug} />
          </ScrollView>
        )}
      </QueryState>
    </View>
  );
}

/** «تقييمات المتجر»: summary of every review of its products + the latest ones and their piece. */
function StoreReviewsSection({ slug }: { slug: string }) {
  const reviews = useStoreReviews(slug);
  const data = reviews.data;
  if (!data) return null;
  return (
    <View style={styles.reviews}>
      <Text style={styles.sectionTitle}>{ar.store.reviewsTitle}</Text>
      {data.summary.count > 0 ? (
        <>
          <Text style={styles.meta}>{ar.store.reviewsHint}</Text>
          <RatingSummary summary={data.summary} />
          {data.items.map((r) => (
            <ReviewItem key={r.id} review={r}>
              <Pressable onPress={() => router.push(`/product/${r.product.id}`)} accessibilityRole="link" hitSlop={4}>
                <Text style={styles.onProduct} numberOfLines={1}>
                  {ar.store.onProduct(r.product.name)}
                </Text>
              </Pressable>
            </ReviewItem>
          ))}
        </>
      ) : (
        <Text style={styles.meta}>{ar.store.reviewsNone}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  deal: { alignItems: 'center' },
  reviews: { paddingHorizontal: spacing.md, paddingTop: spacing.md, gap: spacing.md },
  sectionTitle: { fontFamily: fonts.semiBold, fontSize: 17, lineHeight: 26, color: colors.ink },
  onProduct: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 20, color: colors.secondary },
  screen: { flex: 1, backgroundColor: colors.background },
  hero: {
    alignItems: 'center',
    gap: 6,
    marginHorizontal: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.primarySoft,
  },
  name: { fontFamily: fonts.extraBold, fontSize: 20, color: colors.ink },
  meta: { fontFamily: fonts.regular, fontSize: 13, color: colors.inkMuted },
  section: { fontFamily: fonts.extraBold, fontSize: 17, color: colors.ink, paddingHorizontal: spacing.md },
});
