# Penny

Penny is the iOS-first client for the dabloons server, built with Expo SDK 58,
Expo Router and native SwiftUI primitives from Expo UI. The workspace and scheme
are `Penny`; `com.gtejas.dabloons`, the URL scheme `dabloons`, widget kinds and
Shortcuts identifiers stay stable across the rename.

The interface uses native navigation stacks, native tabs, grouped lists, forms,
date pickers, search, toolbars, SF Symbols, semantic colors, and Dynamic Type.
On iOS 26 and newer it also enables Apple Liquid Glass for navigation and primary actions;
older iOS versions receive the standard native SwiftUI appearance.

## Run locally

Start the API from the repository root with a development copy of your ledger:

```bash
./dabloons serve --ledger /tmp/ledger-copy --home /tmp/dabloons-home --url http://127.0.0.1:8000
```

For a physical device, use the Mac's reachable address instead of `127.0.0.1`.

This app includes a custom UIKit compact tab bar, so it runs in an Expo
development build rather than Expo Go. SDK 58 requires a new native build, not
just a Metro reload. From a fresh checkout (without the old generated
`ios/ios/` project), let Expo generate the Penny target and iOS scene lifecycle:

```bash
cd ios
npm ci
npm run ios
```

For later sessions, start Metro without rebuilding native code:

```bash
npx expo start --dev-client
```

No server address is built in. On first launch the app asks to pair with a server: run `dabloons pair` on it and scan the QR code (or type its URL, e.g. `http://192.168.1.20:8000`, and the one-time code). The device token goes in the Keychain. The app talks to one server (a server can have many phones); Settings (the gear on Home) shows it, unpairs it, and lists its connectors (the AI agent's key, Fastmail, IBKR, ...) with fields for their credentials. Opening another server's pairing link replaces it.

The five native tabs cover Home, Transactions, Review, AI and Accounts.
On iOS 26 and newer the floating bar uses UIKit's Liquid Glass and
compacts while scrolling without hiding any icons. New entries
always remain staged until individually approved.
