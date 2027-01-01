import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { PairServer } from '@/components/server-setup';
import { SettingsSheet } from '@/components/settings-sheet';
import { AppColors } from '@/constants/theme';
import { serverUrl } from '@/lib/server';

/**
 * `dabloons://pair?url=…&code=…` (the QR code from `dabloons pair`, scanned with
 * the Camera app) while the app already has a server: pairing replaces it
 * (the app has one server).
 */
export default function PairScreen() {
  const { url, code } = useLocalSearchParams<{ url?: string; code?: string }>();
  const current = serverUrl();
  return (
    <SettingsSheet title="Switch server">
      <View style={styles.content}>
        <Text style={styles.body}>Pairing with this server replaces {current ? current.replace(/^https?:\/\//, '') : 'the current one'}.</Text>
        <PairServer initialCode={code} initialUrl={url} />
      </View>
    </SettingsSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 20, padding: 20 },
  body: { color: AppColors.textSecondary, fontSize: 15, lineHeight: 22 },
});
