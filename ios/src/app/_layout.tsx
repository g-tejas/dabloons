import { DarkTheme, DefaultTheme, router, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { StatusBar } from 'expo-status-bar';

import { AlertToast } from '@/components/alert-toast';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { ServerSetup } from '@/components/server-setup';
import { ShareIntake } from '@/components/share-intake';
import { clearFilePreview } from '@/lib/file-preview';
import { usePushNotifications } from '@/lib/notifications';
import { serverToken, useServer } from '@/lib/server';
import { DabloonsProvider } from '@/state/dabloons';
import { simulatorArgument } from '../../modules/widget-preview';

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
    try { clearFilePreview(); } catch { /* A cache cleanup must not block launch. */ }
  }, []);

  usePushNotifications();
  const server = useServer();
  const paired = Boolean(server && serverToken());

  // A script driving the simulator opens a screen with `-DabloonsOpen <path>`.
  useEffect(() => {
    const path = simulatorArgument('DabloonsOpen');
    if (!paired || !path) return;
    const timer = setTimeout(() => router.push(path as never), 1000);
    return () => clearTimeout(timer);
  }, [paired]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style="light" />
        {server && serverToken() ? (
          // Keyed on the server: pairing another starts over with its ledger and chat.
          <DabloonsProvider key={server.url}>
            <Stack>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="settings" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="preferences" options={{ headerShown: false }} />
              <Stack.Screen name="subscriptions" options={{ headerShown: false }} />
              <Stack.Screen name="subscription" options={{ headerShown: false }} />
              <Stack.Screen name="investments" options={{ headerShown: false }} />
              <Stack.Screen name="pair" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="connector" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="agent-model" options={{ title: 'Model', presentation: 'modal' }} />
              <Stack.Screen name="instructions" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="widgets" options={{ headerShown: false }} />
            </Stack>
            <AlertToast />
            <ShareIntake />
          </DabloonsProvider>
        ) : (
          <ServerSetup unpairedUrl={server?.url} />
        )}
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
