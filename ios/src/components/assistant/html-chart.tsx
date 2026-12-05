import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { AppColors } from '@/constants/theme';

const MIN_HEIGHT = 120;
const MAX_HEIGHT = 720;

/**
 * An HTML snippet from the agent (usually a chart), shown inline in the chat.
 * It is wrapped in a page that defines the app's colours and font as CSS
 * variables (the agent's prompt lists them) and reports its height, so the
 * view fits the content. It cannot navigate anywhere.
 */
export function HtmlChart({ html }: { html: string }) {
  const [height, setHeight] = useState(280);
  const [error, setError] = useState<string | null>(null);
  const source = useMemo(() => ({ html: page(html), baseUrl: 'https://dabloons.local/' }), [html]);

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
      <View style={[styles.frame, { height }]}>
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
      </View>
      {error ? <Text style={styles.error}>Chart error: {error}</Text> : null}
    </View>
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

/** The app's design language for agent-made HTML (keep in sync with the agent prompt). */
export const CHART_THEME_CSS = `:root {
  --bg: ${AppColors.surface};
  --surface: ${AppColors.surfaceElevated};
  --text: ${AppColors.text};
  --text-2: ${AppColors.textSecondary};
  --text-3: ${AppColors.textTertiary};
  --border: ${AppColors.border};
  --accent: ${AppColors.accent};
  --positive: ${AppColors.positive};
  --warning: ${AppColors.warning};
  --danger: ${AppColors.danger};
  --c1: #E6E0D6; --c2: #D2A56E; --c3: #8FB69B; --c4: #B7A2C8; --c5: #E58A7A; --c6: #7FA6C4;
  --font: -apple-system, system-ui, sans-serif;
}`;

function page(fragment: string) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<style>${CHART_THEME_CSS}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font: 14px/1.4 var(--font); -webkit-text-size-adjust: 100%; }
body { padding: 14px; }
</style>
<script>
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
  error: { color: AppColors.danger, fontSize: 12, marginTop: 6 },
  placeholder: { alignItems: 'center', height: 200, justifyContent: 'center' },
  placeholderText: { color: AppColors.textTertiary, fontSize: 13 },
});
