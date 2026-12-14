import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ScrollViewInstance,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { ProductImage } from '@/components/ProductImage';
import { ar } from '@/i18n/ar';
import { directionalIcons } from '@/i18n/rtl';
import { colors, fonts, radius, spacing } from '@/theme';

type Photo = { url: string; alt: string | null; colorName?: string | null };

/**
 * Every product photo: swipe between them (phones), arrows on the website, a «2 / 4» counter,
 * dots and a thumbnail strip. Picking a colour shows the first photo tagged with that colour.
 * Without photos it keeps the tinted tile (`ProductImage` fallback).
 *
 * The scroller itself is laid out left-to-right (a horizontal ScrollView in RTL measures its offset
 * differently per platform/browser) with the photos in reverse, so it still reads right to left:
 * the first photo is on the right and a swipe to the right shows the next one.
 */
export function ProductGallery({
  photos,
  fallbackUrl,
  colorName,
  colorHex,
  category,
  icon,
  name,
}: {
  photos: Photo[];
  fallbackUrl: string | null;
  colorName?: string | null;
  colorHex?: string | null;
  category?: string | null;
  icon?: string | null;
  name: string;
}) {
  const list: Photo[] = photos.length > 0 ? photos : fallbackUrl ? [{ url: fallbackUrl, alt: null }] : [];
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const [ready, setReady] = useState(false);
  const scroller = useRef<ScrollViewInstance>(null);
  const last = list.length - 1;
  /** Photo i sits at page (last - i) of the left-to-right strip. */
  const xOf = (i: number, w = width) => (last - i) * w;

  const go = (i: number, animated = true) => {
    const n = Math.max(0, Math.min(last, i));
    setIndex(n);
    if (width > 0) scroller.current?.scrollTo({ x: xOf(n), animated });
  };

  // The colour picked on the page brings its photo forward (when the store tagged one): the index
  // is adjusted during render, the strip follows in an effect (scrolling is not React state).
  const [lastColor, setLastColor] = useState(colorName);
  /** A jump requested by a colour change (a new object each time, so the effect always runs). */
  const [jump, setJump] = useState<{ to: number } | null>(null);
  if (colorName !== lastColor) {
    setLastColor(colorName);
    const i = colorName ? list.findIndex((p) => p.colorName === colorName) : -1;
    if (i >= 0 && i !== index) {
      setIndex(i);
      setJump({ to: i });
    }
  }
  useEffect(() => {
    if (!jump || !width) return;
    scroller.current?.scrollTo({ x: (list.length - 1 - jump.to) * width, animated: true });
  }, [jump, width, list.length]);

  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w !== width) {
      setWidth(w);
      setReady(false);
    }
  };
  /** Once the strip has its full width (every photo laid out), put the current photo in view. */
  const onContentSizeChange = (contentWidth: number) => {
    if (!width || contentWidth < list.length * width - 1) return;
    scroller.current?.scrollTo({ x: xOf(index), animated: false });
    if (!ready) setReady(true);
  };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!width || !ready) return;
    const i = last - Math.round(e.nativeEvent.contentOffset.x / width);
    if (i !== index && i >= 0 && i < list.length) setIndex(i);
  };

  if (list.length <= 1) {
    return (
      <View style={styles.frame}>
        <ProductImage
          uri={list[0]?.url ?? null}
          colorHex={colorHex}
          category={category}
          icon={icon}
          name={name}
          iconSize={110}
        />
      </View>
    );
  }

  const web = Platform.OS === 'web';
  return (
    <View>
      <View style={styles.frame} onLayout={onLayout}>
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onScroll={onScroll}
          onContentSizeChange={onContentSizeChange}
          scrollEventThrottle={32}
          style={[styles.ltr, !ready && styles.hidden]}
          contentContainerStyle={styles.ltr}
          accessibilityLabel={ar.product.photo(index + 1, list.length)}
        >
          {[...list].reverse().map((p, r) => (
            <View key={`${p.url}-${last - r}`} style={{ width: width || 1, height: '100%' }}>
              <ProductImage uri={p.url} colorHex={colorHex} category={category} icon={icon} name={p.alt ?? name} iconSize={110} />
            </View>
          ))}
        </ScrollView>
        <View style={styles.counter} pointerEvents="none">
          <Text style={styles.counterText}>{ar.product.photoCount(index + 1, list.length)}</Text>
        </View>
        {web && index > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ar.product.prevPhoto}
            onPress={() => go(index - 1)}
            style={[styles.arrow, styles.arrowPrev]}
          >
            <Ionicons name={directionalIcons.prev} size={22} color={colors.ink} />
          </Pressable>
        )}
        {web && index < last && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ar.product.nextPhoto}
            onPress={() => go(index + 1)}
            style={[styles.arrow, styles.arrowNext]}
          >
            <Ionicons name={directionalIcons.next} size={22} color={colors.ink} />
          </Pressable>
        )}
        <View style={styles.dots} pointerEvents="none">
          {list.map((_, i) => (
            <View key={i} style={[styles.dot, i === index && styles.dotOn]} />
          ))}
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs}>
        {list.map((p, i) => (
          <Pressable
            key={`${p.url}-t${i}`}
            accessibilityRole="button"
            accessibilityLabel={ar.product.photo(i + 1, list.length)}
            accessibilityState={{ selected: i === index }}
            onPress={() => go(i)}
            style={[styles.thumb, i === index && styles.thumbOn]}
          >
            <ProductImage uri={p.url} colorHex={colorHex} category={category} icon={icon} name={name} iconSize={20} />
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { height: 360, marginHorizontal: spacing.md, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.surfaceMuted },
  // Physical left-to-right paging (see the note above): explicit LTR only on the scroller.
  ltr: { direction: 'ltr' },
  counter: {
    position: 'absolute',
    top: spacing.sm,
    start: spacing.sm,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(11,31,46,0.72)',
  },
  counterText: { fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 18, color: colors.white },
  arrow: {
    position: 'absolute',
    top: '50%',
    marginTop: -20,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderWidth: 1,
    borderColor: colors.border,
  },
  // RTL: «previous» on the start (right) side, «next» on the end (left) side.
  arrowPrev: { start: spacing.sm },
  arrowNext: { end: spacing.sm },
  hidden: { opacity: 0 },
  dots: { position: 'absolute', bottom: spacing.sm, alignSelf: 'center', flexDirection: 'row', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.65)', borderWidth: 1, borderColor: 'rgba(11,31,46,0.25)' },
  dotOn: { width: 18, backgroundColor: colors.white },
  thumbs: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  thumb: { width: 56, height: 56, borderRadius: radius.sm, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent', opacity: 0.7 },
  thumbOn: { borderColor: colors.primary, opacity: 1 },
});
