import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { AppColors } from '@/constants/theme';

const MIN_HEIGHT = 120;
const MAX_HEIGHT = 720;
/** The chart's height in the chat; full screen it takes the whole page (the body's padding aside). */
const INLINE_HEIGHT = '280px';
const FULL_HEIGHT = 'calc(100vh - 28px)';

/**
 * The app's design for agent-made HTML: CSS variables on the page, and the
 * same values as `palette` in JavaScript. The agent's prompt
 * (`server/src/agent.ts`) names them but not their values, so this is the
 * only place they are set.
 */
const PALETTE = {
  bg: AppColors.surface,
  surface: AppColors.surfaceElevated,
  text: AppColors.text,
  text2: AppColors.textSecondary,
  text3: AppColors.textTertiary,
  border: AppColors.border,
  accent: AppColors.accent,
  positive: AppColors.positive,
  warning: AppColors.warning,
  danger: AppColors.danger,
  series: ['#E6E0D6', '#D2A56E', '#8FB69B', '#B7A2C8', '#E58A7A', '#7FA6C4'],
  font: '-apple-system, system-ui, sans-serif',
};

/**
 * An HTML snippet from the agent (usually a chart), shown inline in the chat.
 * It is wrapped in a page that defines the app's colours and font and
 * reports its height, so the view fits the content. It cannot navigate
 * anywhere. The corner button opens it full screen, where the chart's
 * `--chart-height` grows to fill the sheet.
 */
export function HtmlChart({ html }: { html: string }) {
  const [height, setHeight] = useState(280);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const onMessage = (event: WebViewMessageEvent) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as { height?: number; error?: string };
      if (message.height) setHeight(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.ceil(message.height))));
      if (message.error) setError(message.error);
    } catch {
      // not ours
    }
  };

  return (
    <View>
      {/* Claims the touch, so holding the chart scrubs it rather than opening the message's share sheet. */}
      <View onStartShouldSetResponder={() => true} style={[styles.frame, { height }]}>
        <ChartPage chartHeight={INLINE_HEIGHT} html={html} onMessage={onMessage} />
        <Pressable
          accessibilityLabel="Open the chart full screen"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync();
            setExpanded(true);
          }}
          style={({ pressed }) => [styles.expand, pressed && styles.pressed]}
          testID="chart-expand">
          <Ionicons color={AppColors.textSecondary} name="expand-outline" size={14} />
        </Pressable>
      </View>
      {error ? <Text style={styles.error}>Chart error: {error}</Text> : null}
      {expanded ? (
        <Modal animationType="slide" onRequestClose={() => setExpanded(false)} presentationStyle="pageSheet" visible>
          <SafeAreaView edges={['bottom']} style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Pressable
                accessibilityLabel="Close the chart"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setExpanded(false)}
                style={({ pressed }) => [styles.close, pressed && styles.pressed]}
                testID="chart-close">
                <Ionicons color={AppColors.text} name="close" size={20} />
              </Pressable>
            </View>
            <View style={styles.sheetChart}>
              <ChartPage chartHeight={FULL_HEIGHT} html={html} />
            </View>
          </SafeAreaView>
        </Modal>
      ) : null}
    </View>
  );
}

function ChartPage({ html, chartHeight, onMessage }: { html: string; chartHeight: string; onMessage?: (event: WebViewMessageEvent) => void }) {
  const source = useMemo(() => ({ html: page(html, chartHeight), baseUrl: 'https://dabloons.local/' }), [html, chartHeight]);
  return (
    <WebView
      allowsLinkPreview={false}
      bounces={false}
      javaScriptEnabled
      onMessage={onMessage}
      onShouldStartLoadWithRequest={(request) => request.url === source.baseUrl || request.url.startsWith('about:')}
      originWhitelist={['*']}
      scrollEnabled={false}
      setSupportMultipleWindows={false}
      source={source}
      style={styles.web}
    />
  );
}

/** Shown in place of an html block that is still streaming in. */
export function HtmlChartPlaceholder() {
  return (
    <View style={[styles.frame, styles.placeholder]}>
      <Text style={styles.placeholderText}>Drawing chart…</Text>
    </View>
  );
}

function page(fragment: string, chartHeight: string) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<style>:root {
  --bg: ${PALETTE.bg}; --surface: ${PALETTE.surface};
  --text: ${PALETTE.text}; --text-2: ${PALETTE.text2}; --text-3: ${PALETTE.text3};
  --border: ${PALETTE.border}; --accent: ${PALETTE.accent};
  --positive: ${PALETTE.positive}; --warning: ${PALETTE.warning}; --danger: ${PALETTE.danger};
  ${PALETTE.series.map((color, i) => `--c${i + 1}: ${color};`).join(' ')}
  --font: ${PALETTE.font};
  --chart-height: ${chartHeight};
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font: 14px/1.4 var(--font); -webkit-text-size-adjust: 100%; }
body { padding: 14px; }
</style>
<script>
window.palette = ${JSON.stringify(PALETTE)};
(function () {
  function post(message) { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message)); }
  window.addEventListener('error', function (e) { post({ error: String(e.message || e) }); });
  function size() { post({ height: document.documentElement.scrollHeight }); }
  window.addEventListener('load', function () {
    size();
    if (window.ResizeObserver) new ResizeObserver(size).observe(document.body);
    setTimeout(size, 300); setTimeout(size, 1000);
  });
})();
</script></head><body>${fragment}</body></html>`;
}

const styles = StyleSheet.create({
  frame: {
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  web: { backgroundColor: 'transparent', flex: 1 },
  expand: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderRadius: 13,
    height: 26,
    justifyContent: 'center',
    opacity: 0.9,
    position: 'absolute',
    right: 8,
    top: 8,
    width: 26,
  },
  error: { color: AppColors.danger, fontSize: 12, marginTop: 6 },
  placeholder: { alignItems: 'center', height: 200, justifyContent: 'center' },
  placeholderText: { color: AppColors.textTertiary, fontSize: 13 },
  sheet: { backgroundColor: AppColors.surface, flex: 1 },
  sheetHeader: { alignItems: 'flex-end', paddingHorizontal: 14, paddingTop: 14 },
  close: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderRadius: 18,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  sheetChart: { flex: 1 },
  pressed: { opacity: 0.6 },
});
