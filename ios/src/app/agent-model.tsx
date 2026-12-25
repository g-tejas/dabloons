import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppColors as C } from '@/constants/theme';
import { dabloonsApi, type AgentModel } from '@/lib/api';
import { useDabloons } from '@/state/dabloons';

export default function AgentModelScreen() {
  const { provider } = useLocalSearchParams<{ provider: string }>();
  const { connectors, configureConnector } = useDabloons();
  const account = connectors.find((c) => c.name === 'agent')?.providers?.find((p) => p.id === provider);
  const selected = account?.model?.id;
  const [models, setModels] = useState<AgentModel[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    dabloonsApi.agentModels(provider, controller.signal).then((list) => {
      if (!controller.signal.aborted) setModels(list);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [provider, retry]);

  const choices = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/);
    const rank = (model: AgentModel) => {
      if (model.id === selected) return 0;
      if (model.isDefault) return 1;
      // Put general-purpose GPT models before specialist variants and aliases.
      if (provider === 'chatgpt' && (!/^gpt-\d/.test(model.id) || /-(healthcare|cyber)$/.test(model.id))) return 3;
      return 2;
    };
    return (models ?? []).filter(({ id, name }) => {
      const label = `${name} ${id}`.toLowerCase();
      return terms.every((term) => label.includes(term));
    }).sort((a, b) => rank(a) - rank(b) || (provider === 'chatgpt'
      ? b.name.localeCompare(a.name, 'en', { numeric: true }) : a.name.localeCompare(b.name)));
  }, [models, provider, query, selected]);

  async function choose(id: string) {
    if (saving) return;
    if (id === selected) return router.back();
    setSaving(id);
    try {
      await configureConnector('agent', { provider, model: id });
      void Haptics.selectionAsync();
      router.back();
    } catch (cause) {
      setSaving(null);
      Alert.alert('Could not change model', cause instanceof Error ? cause.message : 'Please try again.');
    }
  }

  return (
    <>
      <Stack.Screen options={{ headerTitleAlign: 'center', headerShadowVisible: false, headerTintColor: C.text,
        headerStyle: { backgroundColor: C.background }, gestureEnabled: !saving }} />
      <Stack.Title>{account ? `${account.label} model` : 'Model'}</Stack.Title>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close model picker" disabled={!!saving} onPress={() => router.back()} />
      </Stack.Toolbar>
      <Stack.SearchBar placeholder="Search models" autoCapitalize="none" placement="stacked" hideWhenScrolling={false}
        obscureBackground={false} onChangeText={(event) => setQuery(event.nativeEvent.text)} onCancelButtonPress={() => setQuery('')} />
      <FlatList style={s.screen} contentContainerStyle={s.list} data={choices} keyExtractor={(item) => item.id}
        contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag" ListEmptyComponent={error ? (
          <Pressable accessibilityRole="button" onPress={() => { setError(false); setRetry((n) => n + 1); }} style={s.empty}>
            <Text style={s.detail}>Couldn’t load models. Tap to retry.</Text>
          </Pressable>
        ) : models ? <Text style={[s.detail, s.empty]}>No matching models</Text> : <ActivityIndicator style={s.empty} />}
        renderItem={({ item, index }) => {
          const checked = item.id === selected;
          return (
            <Pressable accessibilityRole="radio" accessibilityState={{ checked, busy: saving === item.id }}
              disabled={!!saving} onPress={() => void choose(item.id)} testID={`model-${item.id}`}
              style={({ pressed }) => [s.row, index === 0 && s.first, index === choices.length - 1 && s.last, pressed && s.pressed]}>
              <View style={[s.body, index > 0 && s.divider]}>
                <View style={s.name}>
                  <Text style={s.label}>{item.name}</Text>
                  {provider === 'openrouter' ? <Text style={s.detail}>{item.id}</Text> : null}
                </View>
                {item.isDefault ? <Text style={s.detail}>Default</Text> : null}
                {saving === item.id ? <ActivityIndicator color={C.accent} /> : checked ? (
                  <Ionicons name="checkmark" size={21} color={C.positive} />
                ) : null}
              </View>
            </Pressable>
          );
        }} />
    </>
  );
}

const s = StyleSheet.create({
  screen: { backgroundColor: C.background },
  list: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 40 },
  row: { backgroundColor: C.surface, paddingLeft: 16, borderCurve: 'continuous' },
  first: { borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  last: { borderBottomLeftRadius: 18, borderBottomRightRadius: 18 },
  body: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingVertical: 12, paddingRight: 16 },
  divider: { borderTopColor: C.border, borderTopWidth: StyleSheet.hairlineWidth },
  pressed: { backgroundColor: C.surfaceSelected },
  name: { flex: 1, gap: 3 },
  label: { color: C.text, fontSize: 17 },
  detail: { color: C.textSecondary, fontSize: 13 },
  empty: { marginTop: 30, textAlign: 'center', alignItems: 'center' },
});
