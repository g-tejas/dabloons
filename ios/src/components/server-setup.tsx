import Ionicons from '@expo/vector-icons/Ionicons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Linking from 'expo-linking';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppColors, Numerals } from '@/constants/theme';
import { checkServer, normalizeServerUrl, pairServer, parsePairLink } from '@/lib/server';
import { simulatorArgument } from '../../modules/widget-preview';

/**
 * First launch (no server yet), or the server no longer knows this
 * device (`unpairedUrl`): pair with a server. A `dabloons://pair` link opened
 * from the Camera app lands here too.
 */
export function ServerSetup({ unpairedUrl }: { unpairedUrl?: string }) {
  const link = Linking.useURL() ?? simulatorArgument('DabloonsLink');
  const fromLink = link ? parsePairLink(link) : null;
  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior="padding" style={styles.setup}>
        <Image accessible={false} source={require('../../assets/images/penny.png')} style={styles.icon} />
        <Text style={styles.title}>{unpairedUrl ? 'Pair again' : 'Connect to your server'}</Text>
        <Text style={styles.body}>
          {unpairedUrl
            ? `${unpairedUrl.replace(/^https?:\/\//, '')} no longer knows this phone. Run \`dabloons pair\` on the server and scan the code.`
            : 'Penny reads your ledger from a dabloons server you run. Run `dabloons pair` on it, then scan the QR code it shows.'}
        </Text>
        <PairServer initialUrl={fromLink?.url ?? unpairedUrl} initialCode={fromLink?.code} key={link ?? ''} />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/**
 * Pairing: scan the QR code from `dabloons pair` (it holds the server's URL and
 * a one-time code), or type both. On success it becomes the app's server.
 * With both `initialUrl` and `initialCode` (a pairing link), it pairs at once.
 */
export function PairServer({ initialUrl, initialCode }: { initialUrl?: string; initialCode?: string }) {
  const [urlText, setUrlText] = useState(initialUrl ?? '');
  const [code, setCode] = useState(initialCode ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const url = normalizeServerUrl(urlText);
  const started = useRef(false);
  // Also set within one frame (the scanner reports a code many times a second).
  const inflight = useRef(false);

  async function pair(target: string | null = url, pairingCode = code) {
    if (!target || !pairingCode.trim() || inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setError(null);
    try {
      const check = await checkServer(target);
      if (!check.ok) throw new Error(`${target.replace(/^https?:\/\//, '')}: ${check.error}`);
      await pairServer(target, pairingCode);
      // Saved: the app switches to it (this screen goes away).
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Pairing failed');
      setBusy(false);
      inflight.current = false;
    }
  }

  // A pairing link: pair straight away.
  useEffect(() => {
    if (started.current || !initialUrl || !initialCode) return;
    started.current = true;
    void pair(normalizeServerUrl(initialUrl), initialCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function scanned(data: string) {
    const link = parsePairLink(data);
    if (!link) return; // some other QR code: keep looking
    setScanning(false);
    setUrlText(link.url);
    setCode(link.code);
    void pair(link.url, link.code);
  }

  return (
    <View style={styles.form}>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => setScanning(true)}
        style={({ pressed }) => [styles.scan, busy && styles.disabled, pressed && styles.pressed]}>
        <Ionicons color={AppColors.accentText} name="qr-code-outline" size={20} />
        <Text style={styles.buttonText}>Scan QR code</Text>
      </Pressable>

      <Text style={styles.or}>or enter them</Text>
      <TextInput
        autoCapitalize="none"
        autoCorrect={false}
        inputMode="url"
        keyboardAppearance="dark"
        onChangeText={(value) => {
          setUrlText(value);
          setError(null);
        }}
        placeholder="https://server.example.ts.net:8444"
        placeholderTextColor={AppColors.textTertiary}
        style={styles.input}
        textContentType="URL"
        value={urlText}
      />
      <View style={styles.row}>
        <TextInput
          autoCapitalize="characters"
          autoCorrect={false}
          keyboardAppearance="dark"
          onChangeText={(value) => {
            setCode(value);
            setError(null);
          }}
          onSubmitEditing={() => void pair()}
          placeholder="Code (K7Q4-9XM2)"
          placeholderTextColor={AppColors.textTertiary}
          returnKeyType="go"
          style={[styles.input, styles.code]}
          value={code}
        />
        <Pressable
          accessibilityRole="button"
          disabled={!url || !code.trim() || busy}
          onPress={() => void pair()}
          style={({ pressed }) => [styles.button, (!url || !code.trim() || busy) && styles.disabled, pressed && styles.pressed]}>
          {busy ? <ActivityIndicator color={AppColors.accentText} /> : <Text style={styles.buttonText}>Pair</Text>}
        </Pressable>
      </View>
      {urlText && !url ? <Text style={styles.hint}>That is not a web address.</Text> : null}
      {error ? (
        <View style={styles.failed}>
          <Ionicons color={AppColors.danger} name="alert-circle-outline" size={17} />
          <Text style={styles.failedText}>{error}</Text>
        </View>
      ) : null}

      <QrScanner onClose={() => setScanning(false)} onScanned={scanned} visible={scanning} />
    </View>
  );
}

function QrScanner({ visible, onClose, onScanned }: { visible: boolean; onClose: () => void; onScanned: (data: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  useEffect(() => {
    if (visible && permission && !permission.granted && permission.canAskAgain) void requestPermission();
  }, [visible, permission, requestPermission]);

  return (
    <Modal animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet" visible={visible}>
      <View style={styles.scanner}>
        <View style={styles.scannerHeader}>
          <Text style={styles.scannerTitle}>Scan the pairing code</Text>
          <Pressable accessibilityRole="button" hitSlop={10} onPress={onClose}>
            <Text style={styles.done}>Cancel</Text>
          </Pressable>
        </View>
        {permission?.granted ? (
          <CameraView
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            facing="back"
            onBarcodeScanned={({ data }) => onScanned(data)}
            style={styles.camera}
          />
        ) : (
          <View style={styles.noCamera}>
            <Text style={styles.body}>
              {permission && !permission.canAskAgain
                ? 'Camera access is off for Penny. Turn it on in Settings, or enter the URL and code by hand.'
                : 'Penny needs the camera to scan the code.'}
            </Text>
          </View>
        )}
        <Text style={styles.scannerHint}>Run `dabloons pair` on the server and point the camera at the QR code.</Text>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  setup: { flex: 1, gap: 14, justifyContent: 'center', paddingBottom: 60, paddingHorizontal: 24 },
  icon: { width: 60, height: 60, borderRadius: 15, borderCurve: 'continuous' },
  title: { color: AppColors.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  body: { color: AppColors.textSecondary, fontSize: 15, lineHeight: 22, marginBottom: 8 },
  form: { gap: 10 },
  row: { flexDirection: 'row', gap: 10 },
  scan: {
    alignItems: 'center',
    backgroundColor: AppColors.accent,
    borderRadius: 14,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    paddingVertical: 14,
  },
  or: { color: AppColors.textTertiary, fontSize: 13, marginTop: 6, textAlign: 'center' },
  input: {
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    color: AppColors.text,
    fontSize: 15,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  code: { flex: 1, ...Numerals, letterSpacing: 1 },
  button: { alignItems: 'center', backgroundColor: AppColors.accent, borderRadius: 14, justifyContent: 'center', minWidth: 88, paddingHorizontal: 16 },
  buttonText: { color: AppColors.accentText, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
  hint: { color: AppColors.textTertiary, fontSize: 13 },
  failed: { alignItems: 'flex-start', flexDirection: 'row', gap: 6 },
  failedText: { color: AppColors.danger, flex: 1, fontSize: 13, fontWeight: '600', lineHeight: 18 },
  scanner: { backgroundColor: AppColors.background, flex: 1, gap: 16, padding: 20 },
  scannerHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  scannerTitle: { color: AppColors.text, fontSize: 20, fontWeight: '700' },
  done: { color: AppColors.text, fontSize: 16, fontWeight: '600' },
  camera: { aspectRatio: 1, borderRadius: 20, overflow: 'hidden', width: '100%' },
  noCamera: { alignItems: 'center', aspectRatio: 1, backgroundColor: AppColors.surface, borderRadius: 20, justifyContent: 'center', padding: 24 },
  scannerHint: { color: AppColors.textTertiary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
});
