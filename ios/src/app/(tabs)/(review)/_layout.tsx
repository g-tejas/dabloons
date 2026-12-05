import { Stack } from 'expo-router';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

export default function ReviewLayout() {
  const scheme = useColorScheme() ?? 'light';
  const theme = Colors[scheme];
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: theme.background },
        headerLargeTitleStyle: { color: theme.text },
        headerShadowVisible: false,
        headerTitleStyle: { color: theme.text },
        headerTintColor: theme.accent,
      }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: 'Review' }} />
      <Stack.Screen name="queue" options={{ headerShown: false, title: 'Review' }} />
    </Stack>
  );
}
