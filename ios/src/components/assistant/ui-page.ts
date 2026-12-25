import { PAGE_STYLE, PALETTE } from './html-theme';

export const MAX_REPLY = 1000;
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'";
const HEAD = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width,initial-scale=1">`;

const CONTROLS = `
:root { color-scheme: dark; accent-color: var(--accent); }
body { display: flow-root; font-size: 16px; overflow-wrap: anywhere; padding: 16px; }
:where(form, fieldset, .stack) { display: grid; gap: 12px; }
:where(fieldset) { border: none; padding: 0; margin: 0; min-width: 0; }
:where(h1,h2,h3,p) { margin: 0; }
:where(h1,h2,h3,legend) { font-size: 17px; font-weight: 600; }
:where(small) { color: var(--text-2); font-size: 13px; }
:where(output) { color: var(--accent); font-variant-numeric: tabular-nums; font-weight: 600; }
:where(button,select,textarea,input) { max-width: 100%; font: inherit; color: inherit; }
:where(button,select,textarea,input:not([type=checkbox],[type=radio],[type=range])) {
  background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; min-height: 44px;
}
:where(input:not([type=checkbox],[type=radio]),select,textarea) { width: 100%; min-width: 0; }
:where(input[type=range]) { min-height: 36px; margin: 0; }
:where(input[type=radio],input[type=checkbox]) { width: 20px; height: 20px; flex-shrink: 0; margin: 0; }
:where(label:has(input[type=radio],input[type=checkbox]),.row) { display: flex; align-items: center; min-height: 44px; gap: 10px; }
:where(button) { font-weight: 600; touch-action: manipulation; }
:where(button.primary,button[type=submit],button[aria-pressed=true]) { color: var(--bg); background: var(--accent); border-color: transparent; }
:where(button:active) { opacity: .7; }
:where(button:disabled) { opacity: .45; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
input[type=file] { display: none !important; }
`;

/** The generated document has an opaque origin. Only the outer, app-owned document talks to React Native. */
export function uiPage(fragment: string, bridge: string) {
  const inner = `${HEAD}<style>${PAGE_STYLE}${CONTROLS}</style>
<script>
window.palette = ${JSON.stringify(PALETTE)};
// WebRTC does not follow connect-src. Forms need no peer connections or file pickers.
for (const key of ['RTCPeerConnection', 'webkitRTCPeerConnection']) Object.defineProperty(window, key, { value: undefined });
addEventListener('click', e => { if (e.target instanceof HTMLInputElement && e.target.type === 'file') e.preventDefault(); }, true);
// Let submit handlers run, never navigate or post a form (also blocked by form-action).
addEventListener('submit', e => e.preventDefault(), true);
// Establish the private channel before any generated code runs. No public postMessage reply handler.
(() => {
  const { port1, port2 } = new MessageChannel();
  const post = port1.postMessage.bind(port1);
  parent.postMessage('ready', '*', [port2]);
  const defer = window.setTimeout.bind(window);
  let tapped = false;
  addEventListener('click', event => {
    if (!event.isTrusted || !event.target.closest('button, [role="button"], input[type="submit"], input[type="button"]')) return;
    tapped = true;
    // A form submit runs in the same turn as the submit button's click.
    defer(() => { tapped = false; }, 0);
  }, true);
  window.dabloons = Object.freeze({ reply(text) {
    if (!tapped) return;
    tapped = false;
    if (typeof text === 'string' && text.trim() && text.length <= ${MAX_REPLY}) post({ reply: text.trim() });
    else post({ error: true });
  } });
  addEventListener('error', () => post({ error: true }));
  addEventListener('DOMContentLoaded', () => {
    const size = () => post({ height: Math.ceil(document.body.getBoundingClientRect().height) });
    new ResizeObserver(size).observe(document.body);
    size();
    defer(size, 300);
  });
})();
</script></head><body>${fragment}</body></html>`;
  // Never interpolate model output into the outer document as markup or script.
  const srcdoc = inner.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `${HEAD}<style>body { margin:0 } iframe { display:block; border:none; width:100%; height:100vh }</style></head>
<body><iframe title="Interactive reply" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer"></iframe>
<script>
const frame = document.querySelector('iframe');
addEventListener('message', function connect(event) {
  if (event.source !== frame.contentWindow || event.data !== 'ready' || !event.ports[0]) return;
  removeEventListener('message', connect);
  event.ports[0].onmessage = ({data}) => {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify({ ...data, bridge: ${JSON.stringify(bridge)} }));
  };
});
</script><template id="content">${srcdoc}</template>
<script>frame.srcdoc = document.querySelector('#content').content.textContent;</script></body></html>`;
}
