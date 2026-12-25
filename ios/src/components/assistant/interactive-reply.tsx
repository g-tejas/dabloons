import { uuid } from 'expo-modules-core';
import { useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { AppColors } from '@/constants/theme';
import { MAX_REPLY, uiPage } from './ui-page';

export type SendReply = (text: string) => string | undefined;

/** Only the app-owned outer page can forward a tap. A card sends at most once. */
export function InteractiveReply({ html, onReply }: { html: string; onReply: SendReply }) {
  const [bridge] = useState(() => uuid.v4());
  const source = useMemo(() => ({ html: uiPage(html, bridge), baseUrl: 'about:blank' }), [html, bridge]);
  const [height, setHeight] = useState(144);
  const [failed, setFailed] = useState(false);
  const sent = useRef(false);

  const onMessage = ({ nativeEvent: { data } }: WebViewMessageEvent) => {
    if (sent.current || typeof data !== 'string' || data.length > MAX_REPLY * 6 + 128) return;
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message?.bridge !== bridge) return;
    if (Number.isFinite(message.height)) {
      setHeight(Math.min(560, Math.max(64, Math.ceil(message.height) + 2)));
    } else if (typeof message.reply === 'string') {
      const text = message.reply.trim();
      if (!text || text.length > MAX_REPLY || /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u.test(text)) {
        setFailed(true);
        return;
      }
      sent.current = true;
      if (onReply(text)) Keyboard.dismiss();
      else sent.current = false;
    } else if (message.error === true) setFailed(true);
  };

  if (failed) return <Text style={styles.hint}>Couldn’t display this control. Reply in the chat instead.</Text>;
  return (
    <View style={[styles.card, { height }]} testID="interactive-reply">
      <WebView
        allowsLinkPreview={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        bounces={false}
        incognito
        javaScriptCanOpenWindowsAutomatically={false}
        mediaCapturePermissionGrantType="deny"
        onError={() => setFailed(true)}
        onContentProcessDidTerminate={() => setFailed(true)}
        onMessage={onMessage}
        onOpenWindow={() => {}}
        onShouldStartLoadWithRequest={({ url }) => url === 'about:blank' || url === 'about:srcdoc'}
        originWhitelist={['*']}
        scrollEnabled={false}
        source={source}
        style={styles.web}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, overflow: 'hidden' },
  web: { flex: 1, backgroundColor: AppColors.surface },
  hint: { color: AppColors.textSecondary, fontSize: 14, lineHeight: 20 },
});
