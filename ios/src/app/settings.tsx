import Ionicons from '@expo/vector-icons/Ionicons';
import * as Application from 'expo-application';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { SettingsSheet } from '@/components/settings-sheet';
import { AppColors } from '@/constants/theme';
import { statusText } from '@/lib/connectors';
import { checkServer, type ServerCheck, unpairServer, useServer } from '@/lib/server';
import { useSettings } from '@/lib/settings';
import { useDabloons } from '@/state/dabloons';

/**
 * Settings: the server this app is paired with and its connectors (the AI
 * agent, Fastmail, IBKR, ...). One app, one server; to use another, unpair
 * and pair with that one.
 */
export default function SettingsScreen() {
  const server = useServer();
  const { lastUpdated, connectors, refreshConnector, online } = useDabloons();
  const [check, setCheck] = useState<ServerCheck | null>(null);

  useEffect(() => {
    if (server) void checkServer(server.url).then(setCheck);
  }, [server]);

  function unpair() {
    if (!server) return;
    Alert.alert('Unpair this server?', `${server.url}\n\nThe app forgets it and asks to pair again. The server keeps this phone listed until you run \`dabloons revoke\` there.`, [
      { style: 'cancel', text: 'Cancel' },
      {
        onPress: () => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          unpairServer();
        },
        style: 'destructive',
        text: 'Unpair',
      },
    ]);
  }

  const current = useSettings();
  const grouped = current.groups.investments.length + current.groups.retirement.length;
  const host = server?.url.replace(/^https?:\/\//, '') ?? '';
  const status = !check
    ? 'Checking…'
    : check.ok
      ? ['Online', check.push ? null : 'no push', lastUpdated ? `synced ${time(lastUpdated)}` : null].filter(Boolean).join(' · ')
      : check.error;

  return (
    <SettingsSheet title="Settings">
      <View style={styles.content}>
        <Text style={styles.section}>SERVER</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <Ionicons color={check && !check.ok ? AppColors.danger : AppColors.text} name="server-outline" size={22} />
            <View style={styles.rowText}>
              <Text numberOfLines={1} style={styles.rowTitle}>
                {server?.name || host}
              </Text>
              {server?.name ? (
                <Text numberOfLines={1} style={styles.rowDetail}>
                  {host}
                </Text>
              ) : null}
              <Text numberOfLines={1} style={[styles.status, check && !check.ok && styles.statusBad]}>
                {status}
              </Text>
            </View>
            {!check ? <ActivityIndicator color={AppColors.textTertiary} size="small" /> : null}
          </View>
          <Pressable accessibilityRole="button" onPress={unpair} style={({ pressed }) => [styles.row, styles.divider, pressed && styles.pressed]}>
            <Text style={styles.unpair}>Unpair</Text>
          </Pressable>
        </View>

        {connectors.length ? (
          <>
            <Text style={styles.section}>CONNECTORS</Text>
            <View style={styles.card}>
              {connectors.map((connector, index) => {
                const healthy = connector.enabled && connector.ok;
                const busy = connector.refresh === 'busy';
                return (
                  <View key={connector.name} style={index > 0 && styles.divider}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => router.push({ pathname: '/connector', params: { name: connector.name } })}
                      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                      <Ionicons
                        color={healthy ? AppColors.positive : connector.enabled ? AppColors.danger : AppColors.textTertiary}
                        name={healthy ? 'checkmark-circle-outline' : connector.enabled ? 'alert-circle-outline' : 'pause-circle-outline'}
                        size={22}
                      />
                      <View style={[styles.rowText, connector.refresh && styles.withRefresh]}>
                        <Text style={styles.rowTitle}>{connector.label}</Text>
                        <Text numberOfLines={2} style={[styles.rowDetail, connector.enabled && !connector.ok && styles.statusBad]}>
                          {statusText(connector)}
                        </Text>
                      </View>
                      <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={18} />
                    </Pressable>
                    {connector.refresh ? (
                      <Pressable
                        accessibilityLabel={`Refresh ${connector.label}`}
                        accessibilityRole="button"
                        accessibilityState={{ busy, disabled: busy || !online }}
                        disabled={busy || !online}
                        onPress={() => void refreshConnector(connector.name).catch(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error))}
                        style={({ pressed }) => [styles.refresh, (pressed || !online) && styles.pressed]}
                        testID={`refresh-${connector.name}`}>
                        {busy ? <ActivityIndicator color={AppColors.textSecondary} size="small" /> : (
                          <Ionicons color={AppColors.textSecondary} name="refresh" size={19} />
                        )}
                      </Pressable>
                    ) : null}
                  </View>
                );
              })}
            </View>
            <Text style={styles.footnote}>Ask the agent in the chat to add a connector for another source; it shows up here.</Text>
          </>
        ) : null}

        <Text style={styles.section}>LEDGER</Text>
        <View style={styles.card}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/preferences')}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
            <Ionicons color={AppColors.textSecondary} name="options-outline" size={20} />
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Preferences</Text>
              <Text numberOfLines={1} style={styles.rowDetail}>
                {[current.currency, `${grouped} grouped account${grouped === 1 ? '' : 's'}`, `${Object.keys(current.names).length} names`].join(' · ')}
              </Text>
            </View>
            <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={18} />
          </Pressable>
        </View>

        <Text style={styles.version}>
          Penny {Application.nativeApplicationVersion ?? ''} ({Application.nativeBuildVersion ?? ''})
        </Text>
      </View>
    </SettingsSheet>
  );
}

function time(date: Date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

const styles = StyleSheet.create({
  content: { gap: 10, paddingHorizontal: 20, paddingBottom: 60 },
  section: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700', letterSpacing: 1, marginTop: 14 },
  card: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
  divider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  pressed: { opacity: 0.6 },
  rowText: { flex: 1, gap: 2 },
  withRefresh: { marginRight: 48 },
  refresh: { position: 'absolute', right: 38, top: 0, bottom: 0, width: 44, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  rowDetail: { color: AppColors.textTertiary, fontSize: 12 },
  status: { color: AppColors.positive, fontSize: 12, fontWeight: '600' },
  statusBad: { color: AppColors.danger },
  unpair: { color: AppColors.danger, fontSize: 15, fontWeight: '600' },
  footnote: { color: AppColors.textTertiary, fontSize: 13, lineHeight: 18 },
  version: { color: AppColors.textTertiary, fontSize: 12, marginTop: 24, textAlign: 'center' },
});
