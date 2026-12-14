import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";

import { errorMessage } from "@/api/client";
import { useLocatePin } from "@/api/hooks";
import type { Address, AddressInput, LatLng } from "@/api/types";
import { Button } from "@/components/Button";
import { ar } from "@/i18n/ar";
import { currentPosition, googleMapsUrl, inTripoli } from "@/lib/location";
import { colors, fonts, radius, spacing } from "@/theme";

import { PinMap } from "./PinMap";

const t = ar.addresses;

const toWestern = (s: string) =>
  s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

/** "0912345678" / "+218…" / Arabic digits → "+2189…" or null. */
export function libyanPhone(input: string): string | null {
  const local = toWestern(input)
    .replace(/[^\d+]/g, "")
    .replace(/^\+?218/, "")
    .replace(/^0/, "");
  return /^9[1-5]\d{7}$/.test(local) ? `+218${local}` : null;
}

/** "+218912345678" → "0912345678" for editing. */
const phoneToInput = (p: string | null | undefined) =>
  p ? p.replace(/^\+218/, "0") : "";

interface Props {
  /** Editing an existing address, or defaults for a new one (the customer's name and phone). */
  initial?: Partial<Address>;
  /** Show «اجعله العنوان الأساسي» (new addresses that are not the first). */
  showDefaultToggle?: boolean;
  submitting?: boolean;
  error?: string | null;
  onSubmit: (input: AddressInput) => void;
}

/**
 * «عنوان جديد» (owner request Dec 2026): the place is a pin on the map (Tripoli only) — tap / drag,
 * «تحديد موقعي الحالي» or a pasted Google Maps link — then a label, an optional landmark for the
 * driver and the recipient (prefilled from the account). The server names the neighbourhood.
 */
export function AddressForm({
  initial,
  showDefaultToggle,
  submitting,
  error,
  onSubmit,
}: Props) {
  const [f, setF] = useState({
    label: initial?.label ?? "",
    recipientName: initial?.recipientName ?? "",
    phone: phoneToInput(initial?.phone),
    landmark: initial?.landmark ?? "",
    isDefault: false,
  });
  const [pin, setPin] = useState<LatLng | null>(initial?.location ?? null);
  const [district, setDistrict] = useState<string | null>(
    initial?.location ? (initial.district ?? null) : null,
  );
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const locate = useLocatePin();
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) =>
    setF((s) => ({ ...s, [k]: v }));

  const movePin = (p: LatLng, named: string | null = null) => {
    setPin(p);
    setDistrict(named);
    setGpsError(null);
  };

  const pickFromGps = async () => {
    setLocating(true);
    setGpsError(null);
    const p = await currentPosition();
    setLocating(false);
    if (p && p !== "denied") movePin(p);
    else setGpsError(t.locationDenied);
  };

  const pickFromLink = () => {
    if (!link.trim()) return;
    locate.mutate(link.trim(), {
      onSuccess: (r) => {
        movePin(r.location, r.district);
        setLink("");
      },
    });
  };

  const phone = libyanPhone(f.phone);
  const outside = pin !== null && !inTripoli(pin);
  const errors = {
    pin: !pin ? t.chooseLocation : outside ? t.outsideArea : null,
    recipientName: f.recipientName.trim().length < 2 ? t.required : null,
    phone: !f.phone.trim() ? t.required : !phone ? t.phoneInvalid : null,
  };
  const show = (e: string | null) => (submitted ? e : null);

  const submit = () => {
    setSubmitted(true);
    if (Object.values(errors).some(Boolean) || !phone || !pin) return;
    onSubmit({
      label: f.label.trim() || null,
      recipientName: f.recipientName.trim(),
      phone,
      location: pin,
      landmark: f.landmark.trim() || null,
      ...(showDefaultToggle && f.isDefault ? { isDefault: true } : {}),
    });
  };

  return (
    <View style={styles.form}>
      <Label text={t.mapTitle} required />
      <Text style={styles.hint}>{t.areaNote}</Text>
      <PinMap value={pin} onChange={(p) => movePin(p)} />

      <Pressable
        style={({ pressed }) => [styles.gps, pressed && { opacity: 0.8 }]}
        onPress={pickFromGps}
        disabled={locating}
        accessibilityRole="button"
      >
        {locating ? (
          <ActivityIndicator color={colors.primary} size="small" />
        ) : (
          <Ionicons name="locate" size={20} color={colors.primary} />
        )}
        <Text style={styles.gpsText}>
          {locating ? t.locating : t.myLocation}
        </Text>
      </Pressable>
      {gpsError && <Text style={styles.error}>{gpsError}</Text>}

      <Text style={styles.subLabel}>{t.pasteLabel}</Text>
      <View style={styles.linkRow}>
        <View style={styles.linkField}>
          <TextInput
            value={link}
            onChangeText={setLink}
            placeholder={t.pastePlaceholder}
            placeholderTextColor={colors.inkMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            onSubmitEditing={pickFromLink}
            style={[styles.input, styles.linkInput]}
            accessibilityLabel={t.pasteLabel}
          />
        </View>
        <Pressable
          style={({ pressed }) => [
            styles.linkButton,
            pressed && { opacity: 0.85 },
          ]}
          onPress={pickFromLink}
          disabled={locate.isPending}
          accessibilityRole="button"
        >
          {locate.isPending ? (
            <ActivityIndicator color={colors.white} size="small" />
          ) : (
            <Text style={styles.linkButtonText}>{t.useLink}</Text>
          )}
        </Pressable>
      </View>
      {locate.error && (
        <Text style={styles.error}>{errorMessage(locate.error)}</Text>
      )}

      {pin && !outside && (
        <View style={styles.pinOk}>
          <Ionicons name="checkmark-circle" size={18} color={colors.success} />
          <Text style={styles.pinOkText}>
            {district ? t.pinArea(district) : t.pinSet}
          </Text>
          <Pressable
            onPress={() =>
              void Linking.openURL(googleMapsUrl(pin)).catch(() => undefined)
            }
            hitSlop={8}
          >
            <Text style={styles.mapsLink}>{t.openInMaps}</Text>
          </Pressable>
        </View>
      )}
      {outside ? (
        <Text style={styles.warning}>{t.outsideArea}</Text>
      ) : (
        show(errors.pin) && <Text style={styles.error}>{errors.pin}</Text>
      )}

      <Label text={t.labelField} />
      <View style={styles.chips}>
        {t.labelPresets.map((p) => (
          <Chip
            key={p}
            text={p}
            selected={f.label === p}
            onPress={() => set("label", f.label === p ? "" : p)}
          />
        ))}
      </View>

      <Field
        label={t.landmark}
        value={f.landmark}
        onChangeText={(v) => set("landmark", v)}
        placeholder={t.landmarkPlaceholder}
        hint={t.landmarkHint}
        maxLength={120}
      />
      <Field
        label={t.recipientName}
        required
        value={f.recipientName}
        onChangeText={(v) => set("recipientName", v)}
        autoComplete="name"
        error={show(errors.recipientName)}
      />

      <Label text={t.phone} required />
      {/* LTR inside: "+218 | 091 234 5678" */}
      <View style={[styles.phoneBox, show(errors.phone) && styles.inputError]}>
        <Text style={styles.prefix}>+218</Text>
        <TextInput
          value={f.phone}
          onChangeText={(v) => set("phone", toWestern(v))}
          placeholder="091 234 5678"
          placeholderTextColor={colors.inkMuted}
          keyboardType="phone-pad"
          autoComplete="tel"
          style={styles.phoneInput}
          accessibilityLabel={t.phone}
        />
      </View>
      {show(errors.phone) && <Text style={styles.error}>{errors.phone}</Text>}

      {showDefaultToggle && (
        <Pressable
          style={styles.toggle}
          onPress={() => set("isDefault", !f.isDefault)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: f.isDefault }}
        >
          <Ionicons
            name={f.isDefault ? "checkbox" : "square-outline"}
            size={22}
            color={colors.primary}
          />
          <Text style={styles.toggleText}>{t.setDefault}</Text>
        </Pressable>
      )}

      {error && <Text style={styles.errorBox}>{error}</Text>}
      <Button
        title={t.save}
        loading={submitting}
        onPress={submit}
        style={{ marginTop: spacing.sm }}
      />
    </View>
  );
}

function Label({ text, required }: { text: string; required?: boolean }) {
  return (
    <Text style={styles.label}>
      {text}
      {required && <Text style={styles.star}> *</Text>}
    </Text>
  );
}

function Field({
  label,
  required,
  error,
  hint,
  ...input
}: TextInputProps & {
  label: string;
  required?: boolean;
  error?: string | null;
  hint?: string;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Label text={label} required={required} />
      <TextInput
        {...input}
        placeholderTextColor={colors.inkMuted}
        style={[styles.input, error && styles.inputError]}
        accessibilityLabel={label}
      />
      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

function Chip({
  text,
  selected,
  onPress,
}: {
  text: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, selected && styles.chipOn]}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
    >
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>
        {text}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  label: {
    fontFamily: fonts.bold,
    fontSize: 14,
    lineHeight: 22,
    color: colors.ink,
    marginTop: spacing.xs,
  },
  star: { color: colors.danger },
  hint: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    color: colors.inkMuted,
  },
  error: {
    fontFamily: fonts.semiBold,
    fontSize: 12,
    lineHeight: 18,
    color: colors.danger,
  },
  warning: {
    fontFamily: fonts.medium,
    fontSize: 13,
    lineHeight: 20,
    color: colors.warning,
    backgroundColor: colors.warningSoft,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  errorBox: {
    fontFamily: fonts.semiBold,
    fontSize: 13,
    lineHeight: 20,
    color: colors.danger,
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  input: {
    height: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    fontFamily: fonts.regular,
    fontSize: 15,
    color: colors.ink,
    writingDirection: "rtl",
  },
  inputError: { borderColor: colors.danger },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: colors.surface,
  },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: {
    fontFamily: fonts.semiBold,
    fontSize: 13,
    lineHeight: 20,
    color: colors.inkSecondary,
  },
  chipTextOn: { color: colors.white },
  phoneBox: {
    flexDirection: "row",
    direction: "ltr",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: "hidden",
    height: 48,
  },
  prefix: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.inkSecondary,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 12,
    lineHeight: 48,
  },
  phoneInput: {
    flex: 1,
    paddingHorizontal: 12,
    fontFamily: fonts.semiBold,
    fontSize: 16,
    color: colors.ink,
    writingDirection: "ltr",
  },
  subLabel: {
    fontFamily: fonts.semiBold,
    fontSize: 13,
    lineHeight: 20,
    color: colors.inkSecondary,
    marginTop: spacing.xs,
  },
  gps: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    height: 48,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  gpsText: {
    fontFamily: fonts.bold,
    fontSize: 15,
    lineHeight: 22,
    color: colors.primary,
  },
  linkRow: { flexDirection: "row", gap: spacing.sm },
  linkField: { flex: 1, minWidth: 0 },
  linkInput: { width: "100%", writingDirection: "ltr" },
  linkButton: {
    height: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  linkButtonText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    lineHeight: 22,
    color: colors.white,
  },
  pinOk: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.secondarySoft,
  },
  pinOkText: {
    flex: 1,
    fontFamily: fonts.semiBold,
    fontSize: 13,
    lineHeight: 20,
    color: colors.ink,
  },
  mapsLink: {
    fontFamily: fonts.bold,
    fontSize: 13,
    lineHeight: 20,
    color: colors.secondary,
    textDecorationLine: "underline",
  },
  toggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  toggleText: {
    fontFamily: fonts.semiBold,
    fontSize: 14,
    lineHeight: 22,
    color: colors.ink,
  },
});
