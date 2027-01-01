import { Button, Host, NavigationStack, RNHostView, ScrollView, Toolbar, ToolbarItem } from '@expo/ui/swift-ui';
import {
  accessibilityIdentifier, accessibilityLabel, background, navigationBarTitleDisplayMode,
  navigationTitle, scrollEdgeEffectStyle, tint,
} from '@expo/ui/swift-ui/modifiers';
import { router } from 'expo-router';
import type { PropsWithChildren } from 'react';
import { Platform, Pressable, ScrollView as RNScrollView, StyleSheet, Text, View } from 'react-native';

import { AppColors as C } from '@/constants/theme';

/** Expo Router owns the sheet. SwiftUI owns its title, scroll edge and close button. */
export function SettingsSheet({ title, children }: PropsWithChildren<{ title: string }>) {
  const close = () => router.canGoBack() ? router.back() : router.replace('/');
  const label = `Close ${title}`;
  if (Platform.OS !== 'ios') {
    return (
      <View style={s.screen}>
        <View style={s.header}>
          <Text numberOfLines={1} style={s.title}>{title}</Text>
          <Pressable accessibilityLabel={label} accessibilityRole="button" hitSlop={10} onPress={close}>
            <Text style={s.done}>Done</Text>
          </Pressable>
        </View>
        <RNScrollView keyboardShouldPersistTaps="handled">{children}</RNScrollView>
      </View>
    );
  }
  return (
    <Host colorScheme="dark" style={s.screen}>
      <NavigationStack modifiers={[tint(C.text)]}>
        <Toolbar modifiers={[navigationTitle(title), navigationBarTitleDisplayMode('inline')]}>
          <ScrollView modifiers={[background(C.background), scrollEdgeEffectStyle('soft', 'top')]}>
            <RNHostView matchContents={{ vertical: true }}>
              <View collapsable={false}>{children}</View>
            </RNHostView>
          </ScrollView>
          <Toolbar.Content>
            <ToolbarItem placement="topBarTrailing">
              <Button
                role="close"
                label={parseInt(Platform.Version, 10) < 26 ? 'Done' : undefined}
                onPress={close}
                modifiers={[accessibilityLabel(label), accessibilityIdentifier('close-settings-sheet')]}
              />
            </ToolbarItem>
          </Toolbar.Content>
        </Toolbar>
      </NavigationStack>
    </Host>
  );
}

const s = StyleSheet.create({
  screen: { backgroundColor: C.background, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingTop: 20 },
  title: { color: C.text, flex: 1, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  done: { color: C.text, fontSize: 16, fontWeight: '600' },
});
