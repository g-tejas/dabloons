import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { StatusBar } from 'expo-status-bar';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { ServerSetup } from '@/components/server-setup';
import { usePushNotifications } from '@/lib/notifications';
import { serverToken, useServers } from '@/lib/server';
import { DabloonsProvider } from '@/state/dabloons';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const baseTheme = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      background: palette.background,
      border: palette.border,
      card: palette.background,
      primary: palette.accent,
      text: palette.text,
    },
  };

  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);

  usePushNotifications();
  const { active } = useServers();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style="light" />
        {active && serverToken(active) ? (
          // Keyed on the server: switching starts over with that server's ledger and chat.
          <DabloonsProvider key={active}>
            <Stack>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="settings" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="pair" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="connector" options={{ headerShown: false, presentation: 'modal' }} />
            </Stack>
          </DabloonsProvider>
        ) : (
          <ServerSetup unpairedUrl={active ?? undefined} />
        )}
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
