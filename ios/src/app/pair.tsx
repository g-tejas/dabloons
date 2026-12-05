import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PairServer } from '@/components/server-setup';
import { AppColors } from '@/constants/theme';

/**
 * `dabloons://pair?url=…&code=…` (the QR code from `dabloons pair`, scanned with
 * the Camera app) while the app already has a server: pair with this one too.
 * Pairing makes it the active server.
 */
export default function PairScreen() {
  const { url, code } = useLocalSearchParams<{ url?: string; code?: string }>();
  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title}>Pair a server</Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <Text style={styles.done}>Cancel</Text>
        </Pressable>
      </View>
      <PairServer initialCode={code} initialUrl={url} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1, gap: 20, padding: 20 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingTop: 4 },
  title: { color: AppColors.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  done: { color: AppColors.text, fontSize: 16, fontWeight: '600' },
});
