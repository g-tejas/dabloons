import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PairServer } from '@/components/server-setup';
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
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title}>Switch server</Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <Text style={styles.done}>Cancel</Text>
        </Pressable>
      </View>
      <Text style={styles.body}>Pairing with this server replaces {current ? current.replace(/^https?:\/\//, '') : 'the current one'}.</Text>
      <PairServer initialCode={code} initialUrl={url} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1, gap: 20, padding: 20 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingTop: 4 },
  title: { color: AppColors.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  body: { color: AppColors.textSecondary, fontSize: 15, lineHeight: 22 },
  done: { color: AppColors.text, fontSize: 16, fontWeight: '600' },
});
