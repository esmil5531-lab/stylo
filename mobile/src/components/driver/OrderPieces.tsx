import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { mediaUrl } from '@/api/client';
import type { DriverOrderItem } from '@/api/types';
import { ar } from '@/i18n/ar';
import { colors, fonts, radius, spacing } from '@/theme';

const t = ar.driver;

/**
 * «محتوى الطلب» in driver mode: every piece with the photo of the ordered colour (else the
 * product's main photo), shown whole (`contain`, never cropped), next to its name, size, colour
 * and quantity, so the driver can match the pieces at the store. Tapping the photo opens it at
 * full size.
 */
export function OrderPieces({ items }: { items: DriverOrderItem[] }) {
  const [zoom, setZoom] = useState<DriverOrderItem | null>(null);
  // Explicit size: percentages do not resolve inside a Modal on every platform.
  const win = useWindowDimensions();
  const full = { width: win.width - spacing.lg * 2, height: Math.round(win.height * 0.7) };
  const pieces = items.reduce((s, i) => s + i.quantity, 0);

  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>{t.itemsTitle(pieces)}</Text>
      {items.map((item, k) => {
        const src = mediaUrl(item.imageUrl);
        return (
          <View key={k} style={styles.piece}>
            <Pressable
              disabled={!src}
              onPress={() => setZoom(item)}
              accessibilityRole="imagebutton"
              accessibilityLabel={t.piecePhoto(item.name)}
              style={styles.photo}
            >
              {src ? (
                <Image source={{ uri: src }} style={StyleSheet.absoluteFill} contentFit="contain" transition={150} />
              ) : (
                <View style={styles.noPhoto}>
                  <Ionicons name="shirt-outline" size={28} color={colors.inkFaint} />
                  <Text style={styles.noPhotoText}>{t.noPhoto}</Text>
                </View>
              )}
              {src && (
                <View style={styles.zoomIcon}>
                  <Ionicons name="expand-outline" size={14} color={colors.ink} />
                </View>
              )}
            </Pressable>
            <View style={styles.details}>
              <Text style={styles.name}>{item.name}</Text>
              <Detail label={t.pieceSize} value={item.size ?? t.oneSize} />
              {item.color && <Detail label={t.pieceColor} value={item.color} />}
              <Detail label={t.pieceQty} value={String(item.quantity)} strong={item.quantity > 1} />
            </View>
          </View>
        );
      })}

      <Modal visible={!!zoom} transparent animationType="fade" onRequestClose={() => setZoom(null)}>
        <Pressable style={styles.backdrop} onPress={() => setZoom(null)} accessibilityLabel={t.closePhoto}>
          {zoom && (
            <>
              <Image
                source={{ uri: mediaUrl(zoom.imageFullUrl ?? zoom.imageUrl) ?? undefined }}
                style={full}
                contentFit="contain"
              />
              <Text style={styles.caption}>
                {[zoom.name, zoom.size ? `${t.pieceSize}: ${zoom.size}` : null, zoom.color, `${t.pieceQty}: ${zoom.quantity}`]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              <Text style={styles.close}>{t.closePhoto}</Text>
            </>
          )}
        </Pressable>
      </Modal>
    </View>
  );
}

function Detail({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Text style={styles.detail}>
      <Text style={styles.detailLabel}>{`${label}: `}</Text>
      <Text style={[styles.detailValue, strong && styles.detailStrong]}>{value}</Text>
    </Text>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  title: { fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 18, color: colors.inkMuted },
  piece: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  photo: {
    width: 104,
    height: 136,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  noPhoto: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  noPhotoText: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.inkMuted },
  zoomIcon: {
    position: 'absolute',
    bottom: 4,
    end: 4,
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    padding: 3,
  },
  details: { flex: 1, gap: 2 },
  name: { fontFamily: fonts.bold, fontSize: 15, lineHeight: 24, color: colors.ink, writingDirection: 'rtl' },
  detail: { fontSize: 14, lineHeight: 22, writingDirection: 'rtl' },
  detailLabel: { fontFamily: fonts.regular, color: colors.inkMuted },
  detailValue: { fontFamily: fonts.semiBold, color: colors.ink },
  detailStrong: { fontFamily: fonts.bold, color: colors.sale },
  backdrop: {
    flex: 1,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.md,
  },
  caption: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 24, color: colors.white, textAlign: 'center', writingDirection: 'rtl' },
  close: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.silver },
});
