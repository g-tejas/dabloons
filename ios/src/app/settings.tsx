import Ionicons from '@expo/vector-icons/Ionicons';
import * as Application from 'expo-application';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { PairServer } from '@/components/server-setup';
import { AppColors } from '@/constants/theme';
import { statusText } from '@/lib/connectors';
import { checkServer, removeServer, selectServer, serverToken, type ServerCheck, useServers } from '@/lib/server';
import { useDabloons } from '@/state/dabloons';

/**
 * Settings: the paired servers and which one is active, the active server's
 * sources (Fastmail, IBKR, ...), and pairing another server. Switching reloads
 * the app on that server (its own cached ledger and chat).
 */
export default function SettingsScreen() {
  const { servers, active } = useServers();
  const { lastUpdated, connectors } = useDabloons();
  const [checks, setChecks] = useState<Record<string, ServerCheck | undefined>>({});
  const [pairing, setPairing] = useState(false);

  useEffect(() => {
    for (const { url } of servers) {
      void checkServer(url).then((check) => setChecks((previous) => ({ ...previous, [url]: check })));
    }
  }, [servers]);

  function switchTo(url: string) {
    if (url === active) return;
    if (!serverToken(url)) {
      setPairing(true);
      return;
    }
    void Haptics.selectionAsync();
    selectServer(url);
  }

  function remove(url: string) {
    Alert.alert('Remove server?', `${url}\n\nThis phone stays paired on the server until you run \`dabloons revoke\` there.`, [
      { style: 'cancel', text: 'Cancel' },
      { onPress: () => removeServer(url), style: 'destructive', text: 'Remove' },
    ]);
  }

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title}>Settings</Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => router.back()}>
          <Text style={styles.done}>Done</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.section}>SERVER</Text>
        <View style={styles.card}>
          {servers.map(({ url, name }, index) => {
            const check = checks[url];
            const paired = Boolean(serverToken(url));
            const host = url.replace(/^https?:\/\//, '');
            const status = !paired
              ? 'Not paired · tap to pair'
              : !check
                ? 'Checking…'
                : check.ok
                  ? ['Online', check.push ? null : 'no push', url === active && lastUpdated ? `synced ${time(lastUpdated)}` : null].filter(Boolean).join(' · ')
                  : check.error;
            return (
              <Pressable
                accessibilityLabel={`${name || host}${url === active ? ', active' : ''}`}
                accessibilityRole="button"
                key={url}
                onPress={() => switchTo(url)}
                style={({ pressed }) => [styles.row, index > 0 && styles.divider, pressed && styles.pressed]}>
                <Ionicons
                  color={url === active ? AppColors.text : AppColors.textTertiary}
                  name={url === active ? 'checkmark-circle' : 'ellipse-outline'}
                  size={22}
                />
                <View style={styles.rowText}>
                  <Text numberOfLines={1} style={styles.rowTitle}>
                    {name || host}
                  </Text>
                  {name ? (
                    <Text numberOfLines={1} style={styles.rowDetail}>
                      {host}
                    </Text>
                  ) : null}
                  <Text numberOfLines={1} style={[styles.status, (!paired || (check && !check.ok)) && styles.statusBad]}>
                    {status}
                  </Text>
                </View>
                {paired && !check ? <ActivityIndicator color={AppColors.textTertiary} size="small" /> : null}
                <Pressable accessibilityLabel={`Remove ${host}`} accessibilityRole="button" hitSlop={10} onPress={() => remove(url)}>
                  <Ionicons color={AppColors.textTertiary} name="trash-outline" size={19} />
                </Pressable>
              </Pressable>
            );
          })}
        </View>

        {connectors.length ? (
          <>
            <Text style={styles.section}>CONNECTORS</Text>
            <View style={styles.card}>
              {connectors.map((connector, index) => {
                const healthy = connector.enabled && connector.ok;
                return (
                  <Pressable
                    accessibilityRole="button"
                    key={connector.name}
                    onPress={() => router.push({ pathname: '/connector', params: { name: connector.name } })}
                    style={({ pressed }) => [styles.row, index > 0 && styles.divider, pressed && styles.pressed]}>
                    <Ionicons
                      color={healthy ? AppColors.positive : connector.enabled ? AppColors.danger : AppColors.textTertiary}
                      name={healthy ? 'checkmark-circle-outline' : connector.enabled ? 'alert-circle-outline' : 'pause-circle-outline'}
                      size={22}
                    />
                    <View style={styles.rowText}>
                      <Text style={styles.rowTitle}>{connector.label}</Text>
                      <Text numberOfLines={2} style={[styles.rowDetail, connector.enabled && !connector.ok && styles.statusBad]}>
                        {statusText(connector)}
                      </Text>
                    </View>
                    <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={18} />
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.footnote}>Ask the agent in the chat to add a connector for another source; it shows up here.</Text>
          </>
        ) : null}

        <Text style={styles.section}>PAIR A SERVER</Text>
        {pairing ? (
          <PairServer />
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setPairing(true)} style={({ pressed }) => [styles.card, styles.row, pressed && styles.pressed]}>
            <Ionicons color={AppColors.text} name="add-circle-outline" size={22} />
            <Text style={styles.rowTitle}>Pair a server</Text>
          </Pressable>
        )}
        <Text style={styles.footnote}>
          Run `dabloons pair` on the server for a QR code and one-time code. Each server keeps its own ledger and chat.
        </Text>

        <Text style={styles.version}>
          dabloons {Application.nativeApplicationVersion ?? ''} ({Application.nativeBuildVersion ?? ''})
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function time(date: Date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 20 },
  title: { color: AppColors.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  done: { color: AppColors.text, fontSize: 16, fontWeight: '600' },
  content: { gap: 10, padding: 20, paddingBottom: 60 },
  section: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700', letterSpacing: 1, marginTop: 14 },
  card: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
  divider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  pressed: { opacity: 0.6 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  rowDetail: { color: AppColors.textTertiary, fontSize: 12 },
  status: { color: AppColors.positive, fontSize: 12, fontWeight: '600' },
  statusBad: { color: AppColors.danger },
  footnote: { color: AppColors.textTertiary, fontSize: 13, lineHeight: 18 },
  version: { color: AppColors.textTertiary, fontSize: 12, marginTop: 24, textAlign: 'center' },
});
