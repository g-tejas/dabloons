import { Stack } from 'expo-router';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

export default function TransactionsLayout() {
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
      <Stack.Screen name="index" options={{ headerLargeTitle: false, title: 'Transactions' }} />
    </Stack>
  );
}
