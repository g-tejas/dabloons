# dabloons mobile

The iOS-first review client for dabloons, built with Expo SDK 57, Expo Router,
and native SwiftUI primitives from Expo UI.

The interface uses native navigation stacks, native tabs, grouped lists, forms,
date pickers, search, toolbars, SF Symbols, semantic colors, and Dynamic Type.
On iOS 26 it also enables Apple Liquid Glass for navigation and primary actions;
older iOS versions receive the standard native SwiftUI appearance.

## Run locally

Start the API from the repository root:

```bash
. .venv/bin/activate
uvicorn backend.app:app --reload --host 0.0.0.0
```

This app includes a custom UIKit compact tab bar, so it runs in an Expo
development build rather than Expo Go. Create and install the development
build once:

```bash
npm install
npm run ios
```

For later sessions, start Metro without rebuilding native code:

```bash
npx expo start --dev-client
```

No server address is built in. On first launch the app asks to pair with a server: run `dabloons pair` on it and scan the QR code (or type its URL, e.g. `http://192.168.1.20:8000`, and the one-time code). The device token goes in the Keychain. Settings (the gear on Home) lists paired servers, switches between them, pairs more, and lists the active server's connectors (the AI agent's key, Fastmail, IBKR, ...) with fields for their credentials; each server has its own cached ledger, and push goes to whichever server the app is connected to.

The four native tabs cover Home, immutable transactions, finance-copilot sessions,
and accounts. On iOS 26 the floating bar uses UIKit's Liquid Glass and
compacts while scrolling without hiding any icons. New entries
always remain staged until individually approved.
