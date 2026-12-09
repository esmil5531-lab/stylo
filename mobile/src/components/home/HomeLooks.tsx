import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Home, Look } from '@/api/types';
import { LookStrip } from '@/components/LookStrip';
import { SectionHeader } from '@/components/SectionHeader';
import { ar } from '@/i18n/ar';
import { colors, fonts, spacing } from '@/theme';

const AUDIENCES = ['women', 'men', 'kids'] as const;
type HomeAudience = (typeof AUDIENCES)[number];

/**
 * Home «كمّل اللوك»: tabs نساء · رجال · أطفال (only those with looks), each showing that audience's
 * looks only — never a men's piece in a women's look. Falls back to the single featured look when
 * the server is older.
 */
export function HomeLooks({ home }: { home: Home }) {
  const groups = home.looks;
  const available = groups ? AUDIENCES.filter((a) => groups[a].length > 0) : [];
  const [tab, setTab] = useState<HomeAudience | null>(null);
  const current = tab && available.includes(tab) ? tab : available[0];

  const looks: Look[] = groups && current ? groups[current] : home.featuredLook ? [home.featuredLook] : [];
  if (looks.length === 0) return null;

  return (
    <View style={{ gap: spacing.sm }}>
      <SectionHeader title={ar.home.completeTheLook} />
      {available.length > 1 && (
        <View style={styles.tabs} accessibilityRole="tablist">
          {available.map((a) => {
            const on = a === current;
            return (
              <Pressable
                key={a}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => setTab(a)}
                style={[styles.tab, on && styles.tabOn]}
              >
                <Text style={[styles.tabText, on && styles.tabTextOn]}>{ar.look.audienceTabs[a]}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      <View style={{ gap: spacing.lg }}>
        {looks.map((l) => (
          <LookStrip key={l.id} look={l} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    gap: spacing.lg,
    marginHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tab: { paddingVertical: 6, borderBottomWidth: 2, borderBottomColor: 'transparent', marginBottom: -1 },
  tabOn: { borderBottomColor: colors.primary },
  tabText: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 22, color: colors.inkMuted },
  tabTextOn: { fontFamily: fonts.semiBold, color: colors.ink },
});
