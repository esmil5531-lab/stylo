import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useHome } from '@/api/hooks';
import { BRAND } from '@/constants/brand';
import { ar } from '@/i18n/ar';
import { colors, fonts, radius, spacing } from '@/theme';

const FABRIC = require('../../../assets/brand/navy-fabric-portrait.jpg');
const LOGO = require('../../../assets/brand/logo-reversed.png');
const t = ar.promo;
/** Seconds before the splash fades into the home screen on its own. */
const SECONDS = 4;

/**
 * Timed, skippable welcome on the navy fabric: logo, tagline and the first live home banner
 * (managed in the back office) as today's offer. Fades out after SECONDS or on «تخطي».
 */
export function PromoSplash({ onDone }: { onDone: () => void }) {
  const home = useHome();
  const banner = home.data?.banners[0];
  const [left, setLeft] = useState(SECONDS);
  const [opacity] = useState(() => new Animated.Value(0));
  const closing = useRef(false);

  const close = (then?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    Animated.timing(opacity, { toValue: 0, duration: 260, useNativeDriver: true }).start(() => {
      onDone();
      then?.();
    });
  };

  useEffect(() => {
    Animated.timing(opacity, { toValue: 1, duration: 260, useNativeDriver: true }).start();
    const timer = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(timer);
  }, [opacity]);

  useEffect(() => {
    if (left <= 0) close();
  });

  const shop = () => close(() => banner?.link && router.push(banner.link as Href));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.screen, { opacity }]} accessibilityViewIsModal>
      <Image source={FABRIC} style={StyleSheet.absoluteFill} contentFit="cover" />
      <SafeAreaView style={styles.safe}>
        <View style={styles.top}>
          <Pressable
            onPress={() => close()}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={t.skip}
            style={styles.skip}
          >
            <Text style={styles.skipText}>{t.skipIn(Math.max(left, 1))}</Text>
          </Pressable>
        </View>

        <View style={styles.center}>
          <Image
            source={LOGO}
            style={styles.logo}
            contentFit="contain"
            accessibilityLabel={`${BRAND.wordmark} — ${BRAND.descriptorEn}`}
          />
          <Text style={styles.tagline}>{BRAND.taglineAr}</Text>
          <View style={styles.rule} />
          <Text style={styles.offer}>{banner?.title ?? t.title}</Text>
          <Text style={styles.body}>{banner?.subtitle ?? t.body}</Text>
        </View>

        <View style={styles.bottom}>
          <Pressable
            onPress={shop}
            style={({ pressed }) => [styles.cta, pressed && { opacity: 0.9 }]}
            accessibilityRole="button"
          >
            <Text style={styles.ctaText}>{banner?.cta ?? t.cta}</Text>
          </Pressable>
          <Text style={styles.descriptor}>{BRAND.descriptorEn}</Text>
        </View>
      </SafeAreaView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.primary, zIndex: 100 },
  safe: { flex: 1, paddingHorizontal: spacing.lg },
  top: { height: 48, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
  skip: {
    borderWidth: 1,
    borderColor: 'rgba(201,201,201,0.5)',
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  skipText: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20, color: colors.white },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  logo: { width: 170, height: 195 },
  tagline: { fontFamily: fonts.medium, fontSize: 17, lineHeight: 28, color: colors.silver, textAlign: 'center' },
  rule: { width: 36, height: 1, backgroundColor: colors.silver, opacity: 0.7, marginVertical: spacing.xs },
  offer: { fontFamily: fonts.semiBold, fontSize: 24, lineHeight: 36, color: colors.white, textAlign: 'center' },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 26, color: colors.silver, textAlign: 'center', maxWidth: 320 },
  bottom: { gap: spacing.md, paddingBottom: spacing.lg, alignItems: 'stretch' },
  cta: {
    minHeight: 50,
    borderRadius: radius.sm,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: { fontFamily: fonts.semiBold, fontSize: 16, lineHeight: 24, color: colors.primary },
  descriptor: {
    fontFamily: fonts.medium,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 3,
    color: colors.silver,
    textAlign: 'center',
    writingDirection: 'ltr',
  },
});
