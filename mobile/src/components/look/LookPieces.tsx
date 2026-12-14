import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { errorMessage } from '@/api/client';
import { useAddPiecesToCart } from '@/api/hooks';
import type { LookPiece, PieceOption } from '@/api/types';
import { Button } from '@/components/Button';
import { storeConflictOf, useStoreConflictGuard } from '@/components/cart/StoreConflictDialog';
import { DeliveryBadge } from '@/components/DeliveryBadge';
import { ProductImage } from '@/components/ProductImage';
import { ar } from '@/i18n/ar';
import { formatPrice } from '@/lib/format';
import { colors, fonts, radius, spacing } from '@/theme';

/**
 * «كمّل اللوك» pieces as a checklist: every piece can be added on its own («أضف») or together
 * (all ticked pieces, each with its size). Every piece is from ONE store, so it is one cart and one
 * «توصيل مباشر»; a cart from another store opens the usual two-choice dialog.
 *
 * `anchor` = the product on screen (product page): listed first as «هذه القطعة», with the size
 * picked above, so «أضف اللوك كاملاً» really adds the whole outfit.
 */
export function LookPieces({
  pieces,
  anchor,
  storeName,
  whole,
}: {
  pieces: LookPiece[];
  anchor?: { piece: LookPiece; variantId?: string };
  storeName: string;
  /** The button says «أضف اللوك كاملاً» while every piece is ticked. */
  whole?: boolean;
}) {
  const all = anchor ? [anchor.piece, ...pieces] : pieces;
  const [ticked, setTicked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(all.map((p) => [p.id, p.options.length > 0])),
  );
  const [picked, setPicked] = useState<Record<string, string | undefined>>(() => {
    const init: Record<string, string | undefined> = {};
    for (const p of all) if (p.options.length === 1) init[p.id] = p.options[0]!.variantId;
    if (anchor?.variantId) init[anchor.piece.id] = anchor.variantId;
    return init;
  });
  // The size chosen on the product page follows into the anchor row.
  const anchorVariant = anchor?.variantId;
  const [lastAnchorVariant, setLastAnchorVariant] = useState(anchorVariant);
  if (anchor && anchorVariant !== lastAnchorVariant) {
    setLastAnchorVariant(anchorVariant);
    setPicked((m) => ({ ...m, [anchor.piece.id]: anchorVariant }));
  }
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [inCart, setInCart] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null); // product id, or 'all'
  const add = useAddPiecesToCart();
  const guard = useStoreConflictGuard();

  const priceOf = (p: LookPiece) => p.options.find((o) => o.variantId === picked[p.id])?.price ?? p.price;
  const chosen = all.filter((p) => ticked[p.id]);
  const total = chosen.reduce((s, p) => s + priceOf(p), 0);
  const currency = all[0]?.currency ?? 'LYD';
  const everything = chosen.length === all.filter((p) => p.options.length > 0).length;

  const send = (list: LookPiece[], key: string) => {
    const lacking = list.filter((p) => !picked[p.id]);
    if (lacking.length) {
      setMissing(new Set(lacking.map((p) => p.id)));
      return;
    }
    setMissing(new Set());
    const items = list.map((p) => ({ productId: p.id, variantId: picked[p.id] }));
    const done = () => {
      setInCart((s) => new Set([...s, ...list.map((p) => p.id)]));
      setBusy(null);
    };
    setBusy(key);
    add.mutate(
      { items },
      {
        onSuccess: done,
        onError: (e) => {
          const handled = guard.handle(e, {
            onReplace: () => add.mutate({ items, replaceCart: true }, { onSuccess: done, onSettled: () => setBusy(null) }),
            onKeep: () => {
              add.reset();
              setBusy(null);
            },
          });
          if (!handled) setBusy(null);
        },
      },
    );
  };

  return (
    <View style={styles.wrap}>
      {all.map((p) => {
        const isAnchor = anchor?.piece.id === p.id;
        const soldOut = p.options.length === 0;
        const on = !!ticked[p.id];
        return (
          <View key={p.id} style={[styles.row, !on && styles.rowOff]}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: soldOut }}
              accessibilityLabel={ar.look.include(p.name)}
              disabled={soldOut}
              onPress={() => setTicked((t) => ({ ...t, [p.id]: !t[p.id] }))}
              hitSlop={8}
              style={styles.check}
            >
              <Ionicons
                name={on ? 'checkbox' : 'square-outline'}
                size={22}
                color={soldOut ? colors.inkFaint : on ? colors.primary : colors.inkMuted}
              />
            </Pressable>
            <Pressable
              style={styles.thumb}
              disabled={isAnchor}
              onPress={() => router.push({ pathname: '/product/[id]', params: { id: p.id } })}
            >
              <ProductImage
                uri={p.imageUrl}
                colorHex={p.colorHex}
                category={p.category}
                icon={p.categoryIcon}
                name={p.name}
                iconSize={26}
              />
            </Pressable>
            <View style={styles.body}>
              {isAnchor && <Text style={styles.anchor}>{ar.look.thisPiece}</Text>}
              <Text style={styles.name} numberOfLines={2}>
                {p.name}
              </Text>
              <Text style={styles.price}>{formatPrice(priceOf(p), p.currency)}</Text>
              {soldOut ? (
                <Text style={styles.soldOut}>{ar.product.outOfStock}</Text>
              ) : isAnchor && picked[p.id] ? (
                <Text style={styles.pickedAbove}>
                  {ar.look.pickedAbove}:{' '}
                  <Text style={styles.pickedValue}>
                    {optionLabel(p.options.find((o) => o.variantId === picked[p.id]) ?? p.options[0]!, p.options)}
                  </Text>
                </Text>
              ) : p.options.length > 1 ? (
                <OptionPicker
                  options={p.options}
                  value={picked[p.id]}
                  onChange={(variantId) => {
                    setPicked((m) => ({ ...m, [p.id]: variantId }));
                    if (variantId)
                      setMissing((s) => {
                        const n = new Set(s);
                        n.delete(p.id);
                        return n;
                      });
                  }}
                />
              ) : null}
              {missing.has(p.id) && <Text style={styles.missing}>{ar.look.chooseSize}</Text>}
            </View>
            {!soldOut &&
              (inCart.has(p.id) ? (
                <Text style={styles.inCart}>✓ {ar.look.inCart}</Text>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${ar.look.addOne} ${p.name}`}
                  style={styles.addOne}
                  disabled={busy !== null}
                  onPress={() => send([p], p.id)}
                >
                  <Text style={styles.addOneText}>{busy === p.id ? '…' : ar.look.addOne}</Text>
                </Pressable>
              ))}
          </View>
        );
      })}

      <View style={styles.footer}>
        <View style={styles.oneStore}>
          <DeliveryBadge compact />
          <Text style={styles.oneStoreText}>{ar.look.oneStore(storeName)}</Text>
        </View>
        {missing.size > 0 && <Text style={styles.missing}>{ar.look.needSizes}</Text>}
        {add.isError && !storeConflictOf(add.error) && <Text style={styles.error}>{errorMessage(add.error)}</Text>}
        {add.isSuccess && busy === null && inCart.size > 0 && (
          <View style={styles.doneRow}>
            <Text style={styles.done}>✓ {ar.look.added}</Text>
            <Pressable onPress={() => router.navigate('/cart')}>
              <Text style={styles.link}>{ar.product.viewCart}</Text>
            </Pressable>
          </View>
        )}
        <Button
          title={
            chosen.length === 0
              ? ar.look.pickOne
              : whole && everything
                ? ar.look.addWhole(formatPrice(total, currency))
                : ar.look.addSelected(chosen.length, formatPrice(total, currency))
          }
          disabled={chosen.length === 0 || (busy !== null && busy !== 'all')}
          loading={busy === 'all'}
          onPress={() => send(chosen, 'all')}
        />
      </View>
      {guard.dialog}
    </View>
  );
}

function optionLabel(o: PieceOption, many: PieceOption[]): string {
  const sizes = new Set(many.map((x) => x.size)).size > 1;
  const colorsVary = new Set(many.map((x) => x.colorName)).size > 1;
  return [sizes ? o.size : null, colorsVary || !o.size ? o.colorName : null].filter(Boolean).join(' · ') || '—';
}

const unique = <T,>(xs: T[]) => [...new Set(xs)];

/**
 * Compact size & colour choice inside a look card: one row of colour swatches, then only the
 * sizes in stock in that colour — never every size × colour combination at once.
 * `options` = the piece's variants in stock.
 */
function OptionPicker({
  options,
  value,
  onChange,
}: {
  options: PieceOption[];
  value: string | undefined;
  onChange: (variantId: string | undefined) => void;
}) {
  const current = options.find((o) => o.variantId === value);
  const colorList = unique(options.map((o) => o.colorName).filter((c): c is string => !!c));
  const [colorPick, setColorPick] = useState<string | null>(current?.colorName ?? colorList[0] ?? null);
  const color = current?.colorName ?? colorPick;
  const byColor = colorList.length > 1 ? options.filter((o) => o.colorName === color) : options;
  const sized = byColor.some((o) => o.size);

  const pickColor = (c: string) => {
    setColorPick(c);
    const inColor = options.filter((o) => o.colorName === c);
    // Keep the size when it exists in the new colour; a single choice is picked for the customer.
    const keep = inColor.find((o) => current?.size && o.size === current.size) ?? (inColor.length === 1 ? inColor[0] : undefined);
    onChange(keep?.variantId);
  };

  return (
    <View style={styles.picker}>
      {colorList.length > 1 && (
        <View style={styles.pickRow}>
          <Text style={styles.pickLabel} numberOfLines={1}>
            {ar.product.color}: <Text style={styles.pickValue}>{color}</Text>
          </Text>
          <View style={styles.swatches}>
            {colorList.map((c) => {
              const active = c === color;
              const hex = options.find((o) => o.colorName === c)?.colorHex ?? colors.inkFaint;
              return (
                <Pressable
                  key={c}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={c}
                  hitSlop={4}
                  onPress={() => pickColor(c)}
                  style={[styles.swatchRing, active && styles.swatchRingOn]}
                >
                  <View style={[styles.swatch, { backgroundColor: hex }]} />
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
      {sized && (byColor.length > 1 || colorList.length > 1) && (
        <View style={styles.chips}>
          {byColor.map((o) => {
            const active = o.variantId === value;
            return (
              <Pressable
                key={o.variantId}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${ar.product.size} ${o.size ?? ''}`}
                onPress={() => onChange(o.variantId)}
                style={[styles.chip, active && styles.chipOn]}
              >
                <Text style={[styles.chipText, active && styles.chipTextOn]}>{o.size ?? o.colorName ?? '—'}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {!sized && colorList.length <= 1 && (
        <View style={styles.chips}>
          {options.map((o) => (
            <Pressable
              key={o.variantId}
              accessibilityRole="radio"
              accessibilityState={{ selected: o.variantId === value }}
              onPress={() => onChange(o.variantId)}
              style={[styles.chip, o.variantId === value && styles.chipOn]}
            >
              <Text style={[styles.chipText, o.variantId === value && styles.chipTextOn]}>{optionLabel(o, options)}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginHorizontal: spacing.md, gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowOff: { opacity: 0.6 },
  check: { paddingTop: 22 },
  thumb: { width: 68, height: 68, borderRadius: radius.sm, overflow: 'hidden' },
  body: { flex: 1, gap: 2 },
  anchor: { fontFamily: fonts.semiBold, fontSize: 11, lineHeight: 16, color: colors.secondary },
  name: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 20, color: colors.ink },
  price: { fontFamily: fonts.bold, fontSize: 13, lineHeight: 20, color: colors.ink },
  soldOut: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 18, color: colors.inkMuted },
  picker: { gap: 6, marginTop: 4 },
  pickRow: { gap: 4 },
  pickLabel: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 18, color: colors.inkMuted },
  pickValue: { fontFamily: fonts.semiBold, color: colors.ink },
  pickedAbove: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 18, color: colors.inkMuted, marginTop: 2 },
  pickedValue: { fontFamily: fonts.semiBold, color: colors.ink, writingDirection: 'rtl' },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  swatchRing: { width: 26, height: 26, borderRadius: 13, padding: 2, borderWidth: 1.5, borderColor: 'transparent' },
  swatchRingOn: { borderColor: colors.primary },
  swatch: { flex: 1, borderRadius: 11, borderWidth: 1, borderColor: colors.border },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minWidth: 36,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  chipOn: { borderColor: colors.primary, backgroundColor: colors.primary },
  chipText: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 18, color: colors.ink, writingDirection: 'rtl' },
  chipTextOn: { color: colors.white },
  missing: { fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 18, color: colors.danger },
  addOne: {
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  addOneText: { fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 18, color: colors.primary },
  inCart: { alignSelf: 'center', fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 18, color: colors.success },
  footer: { gap: spacing.sm, marginTop: spacing.xs },
  oneStore: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  oneStoreText: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.inkMuted },
  error: { fontFamily: fonts.semiBold, fontSize: 13, color: colors.danger, textAlign: 'center' },
  doneRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  done: { fontFamily: fonts.semiBold, fontSize: 13, lineHeight: 20, color: colors.success },
  link: { fontFamily: fonts.semiBold, fontSize: 13, lineHeight: 20, color: colors.primary, textDecorationLine: 'underline' },
});
