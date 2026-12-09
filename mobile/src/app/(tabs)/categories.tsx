import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useCategories } from '@/api/hooks';
import type { Category } from '@/api/types';
import { SearchBar } from '@/components/home/SearchBar';
import { ProductImage } from '@/components/ProductImage';
import { QueryState } from '@/components/QueryState';
import { ar } from '@/i18n/ar';
import { colors, fonts, radius, spacing } from '@/theme';

// Fallback tile tints in the STYLO palette when a category has neither a photo nor a colour.
const TONES = ['#0B1F2E', '#355E5A', '#8A7A5C', '#4A5560', '#7C8A8F', '#A79F8E', '#5F6870'];

/** Main categories shown under «الجمال والعناية» (with their sub-categories as shortcuts). */
const BEAUTY = ['makeup', 'skincare', 'haircare', 'care'];

function openCategory(c: Pick<Category, 'slug' | 'name'>) {
  router.push({ pathname: '/products', params: { category: c.slug, title: c.name } });
}

function CategoryCard({ c, index }: { c: Category; index: number }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${c.name}، ${ar.categories.products(c.productCount)}`}
      onPress={() => openCategory(c)}
    >
      <ProductImage
        uri={c.imageUrl}
        category={c.slug}
        icon={c.icon}
        colorHex={c.color ?? TONES[index % TONES.length]}
        iconSize={44}
      />
      <View style={styles.band}>
        <Text style={styles.cardName} numberOfLines={1}>
          {c.name}
        </Text>
        <Text style={styles.cardCount}>{ar.categories.products(c.productCount)}</Text>
      </View>
    </Pressable>
  );
}

function Section({ title, items, offset = 0 }: { title: string; items: Category[]; offset?: number }) {
  if (items.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.grid}>
        {items.map((c, i) => (
          <CategoryCard key={c.id} c={c} index={i + offset} />
        ))}
      </View>
    </View>
  );
}

function BeautyShortcuts({ items }: { items: Category[] }) {
  const rows = items.filter((c) => c.children.length > 0);
  if (rows.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{ar.categories.beautyShortcuts}</Text>
      {rows.map((c) => (
        <View key={c.id} style={styles.shortcutRow}>
          <Text style={styles.shortcutTitle}>{c.name}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {c.children.map((s) => (
              <Pressable
                key={s.id}
                style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`${s.name}، ${ar.categories.products(s.productCount)}`}
                onPress={() => openCategory(s)}
              >
                <Text style={styles.chipText}>{s.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ))}
    </View>
  );
}

export default function CategoriesScreen() {
  const categories = useCategories();
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Text style={styles.title}>{ar.categories.title}</Text>
      <ScrollView contentContainerStyle={styles.content}>
        <SearchBar />
        <QueryState query={categories}>
          {(items) => {
            const beauty = items.filter((c) => BEAUTY.includes(c.slug));
            const fashion = items.filter((c) => !BEAUTY.includes(c.slug));
            return (
              <>
                <Section title={ar.categories.fashion} items={fashion} />
                <Section title={ar.categories.beauty} items={beauty} offset={fashion.length} />
                <BeautyShortcuts items={beauty} />
              </>
            );
          }}
        </QueryState>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  title: {
    fontFamily: fonts.extraBold,
    fontSize: 22,
    lineHeight: 32,
    color: colors.ink,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  content: { gap: spacing.lg, paddingBottom: spacing.xl },
  section: { gap: spacing.sm, paddingHorizontal: spacing.md },
  sectionTitle: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 26, color: colors.ink },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: {
    width: '48%',
    flexGrow: 1,
    aspectRatio: 4 / 5,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
  },
  pressed: { opacity: 0.85 },
  band: {
    position: 'absolute',
    start: 0,
    end: 0,
    bottom: 0,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    backgroundColor: colors.overlay,
  },
  cardName: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 24, color: colors.white },
  cardCount: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 18, color: colors.white },
  shortcutRow: { gap: 6 },
  shortcutTitle: { fontFamily: fonts.semiBold, fontSize: 14, lineHeight: 22, color: colors.inkSecondary },
  chips: { gap: spacing.xs, paddingVertical: 2 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipText: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 20, color: colors.ink },
});
