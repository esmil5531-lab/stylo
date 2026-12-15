import { router, useLocalSearchParams } from 'expo-router';
import { Fragment } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useLook } from '@/api/hooks';
import { LookPieces } from '@/components/look/LookPieces';
import { ProductImage } from '@/components/ProductImage';
import { QueryState } from '@/components/QueryState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { StoreAvatar } from '@/components/StoreAvatar';
import { ar } from '@/i18n/ar';
import { formatPrice } from '@/lib/format';
import { colors, fonts, radius, spacing } from '@/theme';

/**
 * "كمّل اللوك": a store's whole outfit (one audience: نسائي / رجالي / أطفال), its total, and every
 * piece with its size — add one, the ones ticked, or the whole look to the one-store cart.
 */
export default function LookScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const look = useLook(id);
  const insets = useSafeAreaInsets();

  return (
    <View style={styles.screen}>
      <ScreenHeader title={ar.look.title} />
      <QueryState query={look} minHeight={400}>
        {(l) => {
          const currency = l.items[0]?.currency ?? 'LYD';
          return (
            <ScrollView contentContainerStyle={{ gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}>
              <View style={styles.hero}>
                <Pressable
                  style={styles.storeRow}
                  onPress={() => router.push({ pathname: '/store/[slug]', params: { slug: l.store.slug } })}
                >
                  <StoreAvatar logoUrl={l.store.logoUrl} logoText={l.store.logoText} brandColor={l.store.brandColor} size={32} />
                  <Text style={styles.storeName}>{l.store.name}</Text>
                  <View style={styles.audience}>
                    <Text style={styles.audienceText}>{ar.look.audience[l.audience]}</Text>
                  </View>
                </Pressable>
                <Text style={styles.title}>{l.title}</Text>
                {l.subtitle && <Text style={styles.subtitle}>{l.subtitle}</Text>}
                <View style={styles.strip}>
                  {l.items.map((p, i) => (
                    <Fragment key={p.id}>
                      {i > 0 && <Text style={styles.plus}>+</Text>}
                      <View style={styles.tile}>
                        <ProductImage
                          uri={p.imageUrl}
                          colorHex={p.colorHex}
                          category={p.category}
                          icon={p.categoryIcon}
                          name={p.name}
                          iconSize={30}
                        />
                      </View>
                    </Fragment>
                  ))}
                </View>
                <Text style={styles.totalOnNavy}>
                  {ar.look.total} · {ar.common.pieces(l.items.length)} · {formatPrice(l.totalPrice, currency)}
                </Text>
              </View>
              {/* Each piece with its size: add one, the ones ticked, or the whole look (one store cart). */}
              <LookPieces key={l.id} pieces={l.items} storeName={l.store.name} whole />
            </ScrollView>
          );
        }}
      </QueryState>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  hero: {
    marginHorizontal: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    gap: spacing.sm,
  },
  storeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  storeName: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 22, color: colors.silver },
  title: { fontFamily: fonts.semiBold, fontSize: 20, lineHeight: 30, color: colors.white },
  subtitle: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.silver },
  strip: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.xs },
  tile: {
    flex: 1,
    aspectRatio: 1,
    maxWidth: 80,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.white,
  },
  plus: { fontFamily: fonts.bold, fontSize: 18, color: colors.silver, marginHorizontal: 4 },
  audience: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.sm, backgroundColor: colors.white },
  audienceText: { fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 18, color: colors.primary },
  totalOnNavy: { fontFamily: fonts.semiBold, fontSize: 13, lineHeight: 20, color: colors.white },
});
