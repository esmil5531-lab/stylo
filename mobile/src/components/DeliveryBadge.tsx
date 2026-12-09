import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import { ar } from '@/i18n/ar';
import { colors, fonts, radius } from '@/theme';

/** Teal «توصيل مباشر» pill with a truck: the product can be delivered to the customer's city. */
export function DeliveryBadge({ compact }: { compact?: boolean }) {
  return (
    <View style={styles.badge}>
      <Text style={[styles.text, compact && styles.compact]} numberOfLines={1}>
        {ar.delivery.direct}
      </Text>
      <MaterialCommunityIcons name="truck-outline" size={compact ? 13 : 15} color={colors.secondary} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.sm,
    alignSelf: 'flex-start',
    backgroundColor: colors.secondarySoft,
  },
  text: { fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 18, color: colors.secondary },
  compact: { fontSize: 11, lineHeight: 16 },
});
