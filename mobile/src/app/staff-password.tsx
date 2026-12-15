import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { api, errorMessage } from '@/api/client';
import { Button } from '@/components/Button';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SignInPrompt } from '@/components/SignInPrompt';
import { ar } from '@/i18n/ar';
import { useSession } from '@/lib/session';
import { colors, fonts, radius, spacing } from '@/theme';

const t = ar.auth;

/**
 * «عيّن كلمة المرور» for staff, store teams and drivers: after their first code sign-in, or after
 * «نسيت كلمة المرور؟» (the server accepts it without the old password for 15 minutes after a code).
 * Every other session of the account is signed out by the server.
 */
export default function StaffPasswordScreen() {
  const { signedIn } = useSession();
  const qc = useQueryClient();
  const { next, reset } = useLocalSearchParams<{ next?: string; reset?: string }>();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const short = password.length < 8;
  const mismatch = confirm !== password;

  const save = async () => {
    setTouched(true);
    if (short || mismatch) return;
    setBusy(true);
    setError(null);
    try {
      await api.put('/auth/password', { password });
      await qc.invalidateQueries({ queryKey: ['me'] });
      router.replace((next && next.startsWith('/') && next !== '/login' ? next : '/') as Href);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title={reset === '1' ? t.resetTitle : t.setTitle} />
      {!signedIn ? (
        <SignInPrompt />
      ) : (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.sub}>{t.setSubtitle}</Text>
          <Text style={styles.label}>{t.newPassword}</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
            style={styles.input}
            autoFocus
            accessibilityLabel={t.newPassword}
          />
          {touched && short && <Text style={styles.error}>{t.passwordShort}</Text>}
          <Text style={styles.label}>{t.confirmPassword}</Text>
          <TextInput
            value={confirm}
            onChangeText={setConfirm}
            onSubmitEditing={() => void save()}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
            style={styles.input}
            accessibilityLabel={t.confirmPassword}
          />
          {touched && !short && mismatch && <Text style={styles.error}>{t.passwordMismatch}</Text>}
          <Button title={t.savePassword} loading={busy} onPress={() => void save()} />
          {error && <Text style={styles.errorBox}>{error}</Text>}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, gap: spacing.sm },
  sub: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 24, color: colors.inkSecondary },
  label: { fontFamily: fonts.bold, fontSize: 14, color: colors.ink, marginTop: spacing.xs },
  input: {
    height: 50,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.surface,
    writingDirection: 'ltr',
  },
  error: { fontFamily: fonts.semiBold, fontSize: 12, color: colors.danger },
  errorBox: {
    fontFamily: fonts.semiBold,
    fontSize: 14,
    color: colors.danger,
    backgroundColor: colors.dangerSoft,
    padding: 12,
    borderRadius: radius.md,
    textAlign: 'center',
  },
});
