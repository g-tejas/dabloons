import { Stack } from 'expo-router';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

export default function AssistantLayout() {
  const scheme = useColorScheme();
  const theme = Colors[scheme];

  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: theme.background },
        headerShown: false,
      }}>
      <Stack.Screen name="index" />
    </Stack>
  );
}
