import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Image, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { OpenRouterSpend } from '@/components/openrouter-spend';
import { AppColors as C } from '@/constants/theme';
import type { ConnectorStatus } from '@/lib/protocol';
import { serverUrl } from '@/lib/server';
import { useDabloons } from '@/state/dabloons';

// Official marks from chatgpt.com, claude.com/icon.png and openrouter.ai/brand.
const logos: Record<string, number> = {
  chatgpt: require('../../assets/images/providers/chatgpt.png'),
  anthropic: require('../../assets/images/providers/claude.png'),
  openrouter: require('../../assets/images/providers/openrouter.png'),
};

type Providers = NonNullable<ConnectorStatus['providers']>;

export function AgentSettings({ providers }: { providers: Providers }) {
  const { configureConnector } = useDabloons();
  const [pending, setPending] = useState<string | null>(null);
  const [addingKey, setAddingKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ provider: string; value: string } | null>(null);
  const [revision, setRevision] = useState(0);
  // A first-time selection stays local until a key has been saved.
  const selected = addingKey ?? providers.find((p) => p.selected)?.id;
  const account = providers.find((p) => p.id === selected);
  const key = draft && draft.provider === selected ? draft.value : '';
  const keyName = selected === 'anthropic' ? 'Anthropic' : 'OpenRouter';

  async function select(provider: Providers[number]) {
    Keyboard.dismiss();
    setDraft(null);
    if (!provider.ready) return setAddingKey(provider.id);
    setAddingKey(null);
    if (provider.selected) return;
    setPending(provider.id);
    try {
      await configureConnector('agent', { provider: provider.id });
    } catch (error) {
      Alert.alert('Could not switch provider', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setPending(null);
    }
  }

  async function saveKey(value: string) {
    if (pending || !account || account.id === 'chatgpt') return;
    Keyboard.dismiss();
    setPending('key');
    try {
      await configureConnector('agent', { [`${account.id}ApiKey`]: value });
      setDraft(null);
      setRevision((n) => n + 1);
      if (addingKey && value && !account.selected) await configureConnector('agent', { provider: account.id });
      setAddingKey(null);
    } catch (error) {
      Alert.alert(`Could not update ${account.label}`, error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setPending(null);
    }
  }

  const removeKey = () => Alert.alert(`Remove ${keyName} key?`, `This removes the saved key from this server.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => void saveKey('') },
  ]);

  return (
    <>
      <Stack.Screen options={{ headerShown: true, headerTitleAlign: 'center', headerShadowVisible: false,
        headerStyle: { backgroundColor: C.background }, headerTintColor: C.text }} />
      <Stack.Title>AI agent</Stack.Title>
      {Platform.OS === 'ios' ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close AI agent settings" onPress={() => router.back()} />
        </Stack.Toolbar>
      ) : null}
      <ScrollView automaticallyAdjustKeyboardInsets contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive" style={s.screen} contentContainerStyle={s.content}>
        <Text style={s.caption}>Provider</Text>
        <View accessibilityRole="radiogroup" style={s.group}>
          {providers.map((provider, index) => {
            const { id, label, ready } = provider;
            const subscription = id === 'chatgpt';
            const disabled = !ready && subscription;
            const detail = subscription ? (ready ? 'Subscription' : 'Sign in on the server')
              : !ready ? `${id === 'anthropic' ? 'Anthropic' : 'OpenRouter'} API key required` : 'Pay as you go';
            return (
              <Pressable key={id} accessibilityRole="radio" accessibilityLabel={`${label}, ${detail}`}
                accessibilityState={{ checked: selected === id, disabled, busy: pending === id }}
                disabled={disabled || !!pending || selected === id} onPress={() => void select(provider)}
                style={({ pressed }) => [s.provider, pressed && s.pressed, disabled && s.disabled]}>
                <Image source={logos[id]} style={s.logo} accessible={false} />
                <View style={[s.row, s.providerBody, index > 0 && s.divider]}>
                  <View style={s.providerText}>
                    <Text style={s.label}>{label}</Text>
                    <Text style={s.detail}>{detail}</Text>
                  </View>
                  {pending === id ? <ActivityIndicator color={C.accent} /> : selected === id ? (
                    <Ionicons name="checkmark" size={22} color={C.positive} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>

        {account?.model ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Model, ${account.model.name}`} testID="agent-model"
            disabled={!!pending} onPress={() => {
              Keyboard.dismiss();
              router.push({ pathname: '/agent-model', params: { provider: account.id } });
            }}
            style={({ pressed }) => [s.group, s.row, s.settingRow, pressed && s.pressed]}>
            <Text style={s.label}>Model</Text>
            <Text numberOfLines={1} style={s.model}>{account.model.name}</Text>
            <Ionicons name="chevron-forward" size={17} color={C.textTertiary} />
          </Pressable>
        ) : null}

        {account && account.id !== 'chatgpt' ? (
          <>
            <View style={[s.group, s.row, s.settingRow]}>
              <Text style={s.label}>API key</Text>
              <TextInput key={account.id} accessibilityLabel={`${keyName} API key`} style={s.input} autoCorrect={false} autoCapitalize="none"
                keyboardAppearance="dark" secureTextEntry textContentType="password" editable={!pending} returnKeyType="done"
                placeholder={account.ready ? '••••••••' : `Enter ${keyName} key`} placeholderTextColor={C.textSecondary}
                value={key} onChangeText={(value) => setDraft({ provider: account.id, value })} onSubmitEditing={() => { if (key.trim()) void saveKey(key.trim()); }} />
              {pending === 'key' ? <ActivityIndicator color={C.accent} /> : key.trim() ? (
                <Pressable accessibilityRole="button" hitSlop={10} onPress={() => void saveKey(key.trim())}>
                  <Text style={s.save}>{addingKey ? 'Save & use' : 'Save'}</Text>
                </Pressable>
              ) : account.ready ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${keyName} key`} hitSlop={10} onPress={removeKey}>
                  <Text style={s.remove}>Remove</Text>
                </Pressable>
              ) : null}
            </View>
            {serverUrl()?.startsWith('http://') && key ? <Text style={s.warning}>This server uses unencrypted HTTP.</Text> : null}
            {account.id === 'openrouter' && account.ready && !addingKey ? <OpenRouterSpend key={revision} /> : null}
          </>
        ) : null}
      </ScrollView>
    </>
  );
}

const s = StyleSheet.create({
  screen: { backgroundColor: C.background },
  content: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 60 },
  caption: { marginLeft: 16, marginBottom: 8, fontSize: 13, color: C.textSecondary },
  group: { backgroundColor: C.surface, borderRadius: 18, borderCurve: 'continuous', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  provider: { flexDirection: 'row', alignItems: 'center', paddingLeft: 15, gap: 12 },
  logo: { width: 32, height: 32 },
  providerBody: { flex: 1, paddingVertical: 12, paddingRight: 16 },
  providerText: { flex: 1, gap: 2 },
  label: { color: C.text, fontSize: 17 },
  detail: { color: C.textSecondary, fontSize: 13 },
  divider: { borderTopColor: C.border, borderTopWidth: StyleSheet.hairlineWidth },
  pressed: { backgroundColor: C.surfaceSelected },
  disabled: { opacity: 0.55 },
  settingRow: { minHeight: 50, paddingHorizontal: 16, marginTop: 16 },
  model: { flex: 1, textAlign: 'right', color: C.textSecondary, fontSize: 16 },
  input: { flex: 1, color: C.text, fontSize: 16, textAlign: 'right', minHeight: 46 },
  save: { color: C.positive, fontSize: 16, fontWeight: '600' },
  remove: { color: C.danger, fontSize: 15 },
  warning: { color: C.warning, fontSize: 13, marginTop: 8, marginHorizontal: 16 },
});
