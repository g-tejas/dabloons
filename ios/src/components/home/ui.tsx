import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, type StyleProp, StyleSheet, Text, type TextStyle, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { AppColors } from '@/constants/theme';

const SPRING = { damping: 18, mass: 0.6, stiffness: 320 };

/** A card that gives under the finger: it shrinks a little while pressed and springs back. */
export function PressCard({
  onPress,
  style,
  children,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: {
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}) {
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      onPressIn={() => scale.set(withSpring(0.97, SPRING))}
      onPressOut={() => scale.set(withSpring(1, SPRING))}
      testID={testID}>
      <Animated.View style={[style, animated]}>{children}</Animated.View>
    </Pressable>
  );
}

/** A titled block of Home, with an optional link on the right. */
export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: { label: string; onPress: () => void; hint?: string };
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {action ? (
          <Pressable
            accessibilityHint={action.hint}
            accessibilityRole="button"
            hitSlop={10}
            onPress={action.onPress}
            style={({ pressed }) => [styles.action, pressed && { opacity: 0.5 }]}>
            <Text style={styles.actionText}>{action.label}</Text>
            <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={13} />
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/**
 * An amount set like a price tag: the figures at `style`'s size, the currency
 * and the cents smaller and dimmer beside them. Takes formatted text
 * (`S$1,421.30`, `S$••••`), so it follows the eye.
 */
export function Money({ text, style, minor }: { text: string; style: StyleProp<TextStyle>; minor: StyleProp<TextStyle> }) {
  const { sign, lead, whole, fraction, tail } = splitMoney(text);
  return (
    <Text adjustsFontSizeToFit numberOfLines={1} style={style}>
      {sign}
      {lead ? <Text style={minor}>{lead}</Text> : null}
      {whole}
      {fraction ? <Text style={minor}>{fraction}</Text> : null}
      {tail ? <Text style={minor}>{tail}</Text> : null}
    </Text>
  );
}

const DECIMAL = (1.5).toLocaleString().charAt(1);

/** `-S$1,421.30` → `-`, `S$`, `1,421`, `.30`, ``. */
export function splitMoney(text: string) {
  const match = /^(-?)([^\d•-]*)([\d•][^]*?[\d•]|[\d•])([^\d•]*)$/.exec(text);
  if (!match) return { sign: '', lead: '', whole: text, fraction: '', tail: '' };
  const [, sign, lead, figures, tail] = match;
  const cut = figures.lastIndexOf(DECIMAL);
  const decimals = cut >= 0 && /^\d{1,2}$/.test(figures.slice(cut + 1));
  return {
    sign,
    lead,
    whole: decimals ? figures.slice(0, cut) : figures,
    fraction: decimals ? figures.slice(cut) : '',
    tail,
  };
}

/** "Today", "Yesterday", "Tuesday", else "9 Dec". */
export function relativeDay(date: string, now: string) {
  const days = Math.round((Date.parse(`${now}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const value = new Date(`${date}T12:00:00`);
  if (days > 1 && days < 7) return value.toLocaleDateString(undefined, { weekday: 'long' });
  return value.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export const card: ViewStyle = {
  backgroundColor: AppColors.surface,
  borderColor: AppColors.border,
  borderCurve: 'continuous',
  borderRadius: 22,
  borderWidth: StyleSheet.hairlineWidth,
};

const styles = StyleSheet.create({
  section: { gap: 14 },
  header: { alignItems: 'baseline', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  title: { color: AppColors.text, fontSize: 20, fontWeight: '700', letterSpacing: -0.4 },
  action: { alignItems: 'center', flexDirection: 'row', gap: 3 },
  actionText: { color: AppColors.textTertiary, fontSize: 14, fontWeight: '600' },
});
