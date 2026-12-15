import { mediaUrl } from '@/api/client';
import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { darken, lighten } from '@/lib/color';
import { colors, fonts } from '@/theme';

/** Cinzel capitals are ~0.8em wide; keep the word inside the circle. */
function wordSize(text: string, size: number): number {
  return Math.min(size * 0.22, (size * 0.72) / (text.length * 0.9));
}

/** The largest square inside the circle (√½ ≈ 0.707), so a square or wide logo is never cut by the edge. */
const INNER = 0.7;

/** Below this size a full wordmark is unreadable, so show its first letter as a monogram. */
const MONOGRAM_BELOW = 52;

/**
 * Round store badge: the uploaded logo shown whole on white (never cropped or stretched; a broken
 * link falls back to the name), else the serif wordmark (LUNA, NOVA…).
 */
export function StoreAvatar({
  logoUrl,
  logoText,
  brandColor,
  size = 64,
}: {
  logoUrl?: string | null;
  logoText: string;
  brandColor?: string | null;
  size?: number;
}) {
  const tone = brandColor ?? colors.primary;
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const resolved = logoUrl ? mediaUrl(logoUrl) : null;
  const uri = resolved && resolved !== failedUri ? resolved : null;
  return (
    <View
      style={[
        styles.circle,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: uri ? colors.white : lighten(tone, 0.82) },
      ]}
    >
      {uri ? (
        // «شعار المتجر»: always whole — fitted inside the circle's inner square on white, never cropped.
        <Image
          source={{ uri }}
          style={{ width: size * INNER, height: size * INNER }}
          contentFit="contain"
          onError={() => setFailedUri(uri)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Text
          style={[
            styles.word,
            {
              fontSize: size < MONOGRAM_BELOW ? size * 0.42 : wordSize(logoText, size),
              color: darken(tone, 0.35),
            },
          ]}
          numberOfLines={1}
        >
          {size < MONOGRAM_BELOW ? logoText.charAt(0) : logoText}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.05)',
    paddingHorizontal: 2,
  },
  word: { fontFamily: fonts.brand, letterSpacing: 1, writingDirection: 'ltr', color: colors.ink },
});
