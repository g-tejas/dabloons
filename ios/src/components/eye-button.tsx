import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Image, Pressable, type StyleProp, StyleSheet, type ViewStyle } from 'react-native';

import { AppColors } from '@/constants/theme';
import { setAmountsHidden, setPeeking, useAmountsHidden, useEyeClosed } from '@/lib/privacy';

/**
 * The eye (`lib/privacy.ts`): tap to hide or show amounts, hold while they
 * are hidden to peek. `round` is the circular button beside a back button;
 * otherwise a bare icon, as Home's gear.
 */
export function EyeButton({ round, style }: { round?: boolean; style?: StyleProp<ViewStyle> }) {
  const closed = useEyeClosed();
  const hidden = useAmountsHidden();
  const color = round ? AppColors.text : AppColors.textTertiary;
  const size = round ? 19 : 21;
  return (
    <Pressable
      accessibilityHint={closed ? 'Touch and hold to peek' : undefined}
      accessibilityLabel={closed ? 'Show amounts' : 'Hide amounts'}
      accessibilityRole="button"
      delayLongPress={250}
      hitSlop={12}
      onLongPress={() => {
        if (!closed) return;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        setPeeking(true);
      }}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
        setAmountsHidden(!closed);
      }}
      onPressOut={() => setPeeking(false)}
      style={({ pressed }) => [styles.button, round && styles.round, pressed && styles.pressed, style]}
      testID="eye">
      {hidden ? (
        <Image accessible={false} source={require('../../assets/images/wink.png')} style={{ width: size, height: size, tintColor: color }} />
      ) : <Ionicons color={color} name="eye-outline" size={size} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', justifyContent: 'center' },
  round: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderColor: AppColors.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  pressed: { opacity: 0.6 },
});
