# Penny Agent Guide

This is the source of truth for agents working in this repository. Start here, inspect the current worktree, and keep this guide accurate when the workflow changes.

## Product and safety invariants

- The current product is the Expo app in `ios/` backed by the Node service in `server/`. Do not revive or copy UI from an older placeholder app.
- The server is backend-only; do not add frontend assets or SPA routes to it.
- The hledger journals in the ledger checkout (`--ledger`, `DABLOONS_JOURNAL`) are the only source of truth, and the server is the only thing that writes them: its ledger agent edits them directly, the app's confirm (a protocol message) goes through `server/src/journal.ts`, and the server never touches git (committing the journals is left to the ledger repo, e.g. a timer). The server builds `finance.sqlite` in memory when a journal file changes and serves it (see `README.md`).
- The app and server are **Penny**. Document `./penny` for the CLI; keep `./dabloons` working for existing installs. Preserve the original bundle IDs, `dabloons://` links, widget kinds, protocol, Keychain and storage identifiers, Swift intent type names, `dabloons/connector` imports and deployment paths. The approved orange and black cat with a gold eye is `ios/assets/images/icon.png`; `penny.png` is the smaller in-app copy.
- This is an iOS-first finance app. Use a comfortable Apple-style dark palette, semantic system colors, strong typography, native spacing, and real native controls where available.
- On iOS 26 and newer, use actual Liquid Glass APIs from Expo/SwiftUI/UIKit. Do not imitate glass with decorative gradients, glowing circles, random background blobs, or excessive blur.
- The compact bottom tab bar belongs only on the five main destinations, in this order: Home, Transactions, Review, AI, and Accounts. The AI destination is now the chat surface itself, so it keeps the bar while composing or viewing a conversation. Hide the bar on review queues, transaction details, editing screens, and full-screen flows.
- Keep controls accessible. Add stable accessibility labels/identifiers to interactive elements so an agent can inspect and operate them without guessing coordinates.
- Pending (`!`) transactions in the journal are the review queue; anything the agent adds or edits lands as `!`, and only the user removes it (approving in the app). Other edits from the app go through the agent (AI tab).
- Every journal change must keep the build's checks passing (`checkLedger` in `server/src/ledger/build.ts`: `hledger check`, plus `-s` when the journal declares accounts and `tags` when it declares tags). `server/src/ledger/change.ts` stages agent edits, confirms and connector prices in a private copy before replacing the file. Trusted TypeScript modules in `--hooks` can export `check`, `checkEdit` (agent only) and `afterBuild`; see `server/src/ledger/hooks.ts` and README. `server/hooks/edits.ts` optionally enforces pending status and protects balance assertions. Keep personal policies outside Penny. `./penny check --ledger PATH` checks the current ledger without publishing; edit-only hooks run on staged agent changes.
- Do not hand-edit or delete journal data to make a UI test pass.
- Never silently change the Expo SDK, React Native version, native dependencies, bundle identifier, or accounting semantics as part of an unrelated feature.

## Design direction

- Overall reference: the speed, clarity, and financial hierarchy of Robinhood, interpreted through Apple-native UI rather than copied literally.
- Account names render through `<AccountName>` (`ios/src/components/account-name.tsx`) everywhere: the display name from the user's settings `names` if it has one, else the exact ledger name with the parent dimmed. An emoji is part of the name (`🍔 Food`); there is no separate emoji setting (`splitEmoji` takes it off where the emoji is drawn on its own, as on Home's biggest expenses). A tap on a name switches it to the full ledger name (`expenses:food`) and back; in a row whose tap does something else (opens, expands, selects), wrap the row in `<HoldForLedgerNames>` so its touch and hold does that instead and its tap stays the row's. `<AccountRoute>` shows a transaction's `from → to`.
- Home should be restrained and information-first: no redundant `Penny` masthead, no decorative background orbs, and no “Your ledger at a glance” copy. It answers, in order: how this month is going (`month-hero.tsx`: spent so far against a usual month, the median running total of up to 6 full months before it, drawn as this month's line over the usual one's, where it is heading, and the days' bars; touch and slide to read a day), what waits for review (`review-stack.tsx`, opens the swipe queue), where the money went (Explore's tiles for this month; "Explore" opens the full screen at it), what charges next (`coming-up.tsx`), and the month's 5 biggest expenses (`biggest.tsx`, in their tiles' colours), all in `ios/src/components/home/`. Net worth stays in Accounts. Its queries are hardcoded in `loadHomeStats` (`ios/src/lib/ledger-db.ts`).
- Charts should feel direct and support scrubbing when the displayed data warrants it.
- Numbers (amounts, counts, dates in figures) take `...Numerals` from `ios/src/constants/theme.ts`: TX-02 with its slashed zero when the build embedded it (a paid monospace, so its files stay out of git in `ios/assets/fonts/private/`; `ios/plugins/with-private-fonts.js` embeds whatever is there at prebuild), else SF Pro's tabular digits and high-legibility set, which slashes the zero. Chart pages get SF Pro's slashed zero through CSS (`cv08`); the widgets can't yet.
- “Move between accounts” uses account pickers in the transfer/swap positions, a large amount treatment, native haptics, and a clear review step.
- Reconciliation is a focused card queue inspired by Monarch: swipe right to approve and left to skip. The card must expose the amount, description, date, source/destination accounts, and a route to edit details.
- Use Penny's dark palette in `ios/src/constants/theme.ts`: plum charcoal, cream headline figures, mist labels, apricot pending counts, clover gains and coral warnings. Coin gold marks active tabs, time ranges, Send and Confirm. Keep outgoing bubbles and Explore's month selector ivory. Home and net worth use `coin-marker.tsx` at rest, precise dots during scrubbing; preserve area shading. The swipe queue alone uses cream receipt cards. Home, Explore and widgets share the all-time category colours from `spend-tree.ts`.
- Prefer `@expo/ui` SwiftUI primitives, `expo-glass-effect`, native navigation, SF Symbols, and the existing UIKit compact tab implementation. Use React Native views where they are the better interaction primitive, but keep the result visually native.

## Repository map

- `server/agent.md`: app system prompts. `appPrompt` in `server/src/instructions.ts` reads named `##` sections on demand; keep the headings in sync with callers. User-editable instructions (`--agent-md`) and connector prompts stay separate.
- `server/`: the Node 26 service (TypeScript run directly). `src/ledger/build.ts` builds the SQLite read model, `src/ledger/ledger.ts` caches it and rebuilds on change, `src/agent.ts` is the pi-durable ledger agent, `src/main.ts` the HTTP API. See `README.md`.
- `ios/`: Expo SDK 58 app and the main product UI.
- `ios/src/app/`: Expo Router routes.
- `ios/src/app/(tabs)/(home)/`: Home (charts in `ios/src/components/home/`, data from `loadHomeStats`).
- `ios/src/app/(tabs)/(review)/`: the Review tab (pending transactions by day) and the swipe-review queue: swipe right or Confirm approves (in the background), left skips, and the middle comment button sends a comment to the agent (`/v1/transactions/comment`) and moves on. Cards are tracked by revision, so edits elsewhere in a file don't drop them. `ios/src/components/review-card.tsx` keeps Raw anchored below the scrollable card; the journal lines come from that same revision, never a reconstruction. Schema 6 adds pending-only `transactions.review` JSON, also sent with `pending`. Standalone zero-posting balance assertions use the petrol timeline; compare only earlier assertions on the same account, commodity and subaccount scope. A transaction that moves money stays a cream receipt even if it has an assertion.
- `ios/src/app/(tabs)/(activity)/`: immutable/reconciled transactions and details (the route group retains its internal legacy name). The main Transactions screen is a semantic-zoom timeline (Time → Year → Month → Day → Entry): pinch outward or tap a tile to zoom in, pinch inward or use the back button to zoom out. Day tiles use an Ember spending heatmap (relative log scale), and the full-colour Entry level is the only transaction detail view.
- `ios/src/app/(tabs)/(assistant)/` and `ios/src/components/assistant/assistant-chat-screen.tsx`: the AI tab, persistent chats with the ledger agent. The left-edge swipe or menu opens `chat-drawer.tsx` (Pinned, Chats, search by title, New, rename, pin and delete). The drawer covers the compact bar with native dark Liquid Glass (opaque with Reduce Transparency or on older iOS). Tap a row to switch; hold it or use the Chat options accessibility action to pin, rename or delete. History is shared, selection is per paired device, unsent drafts stay in memory by chat, and switching doesn’t stop a run. `server/src/chat-catalog.ts` registers only app conversations in `agent.sqlite`, never review or connector jobs. Recheck its transactional deletion against the schema before upgrading pi-durable. While the agent works, the composer's border carries the rainbow `border-beam.tsx` and a single pulsing status line says what it is doing. The composer stays editable: Return or Send clears it and queues a steer; a second, empty Return or Send now forces queued messages through. The square Stop button ends the response and returns to the send arrow, keeping queued messages for the next send. Chat symbols ignore SwiftUI’s keyboard inset because React Native already moves the composer. `use-chat.ts` orders uploads and reconciles HTTP and stream snapshots by revision; the queue is pi-durable's inbox, not a second transcript. Answers render as markdown (`markdown.tsx`: `marked`'s lexer, drawn with native views; a table measures its columns so they line up, right-aligns number columns and sets a last Total row apart). A fenced `html` block from the agent (its charts) renders inline in a `react-native-webview` (`html-chart.tsx`), in a page that defines the app palette as CSS variables and as `palette` in JavaScript, plus `--chart-height`; the corner button opens the chart full screen, where that height grows. The latest finished assistant answer can also include a fenced `ui` fragment. `ui-page.ts` isolates it in an offline sandbox. A trusted button tap allows one synchronous `dabloons.reply(text)` to send directly through `interactive-reply.tsx`, without the composer's draft or attachments. Loading the page or moving a slider must never send. Charts have no reply bridge. `html-theme.ts` holds the shared palette. Keep both renderers and the phone reply instructions in `server/agent.md` in sync. Text selects like any iOS text, with handles to drag (`Prose` in `markdown.tsx`: a read-only TextInput, because React Native's `selectable` Text only copies a whole block; table cells and a block with a link stay Text); the button under an answer shares all of it (the share sheet has Copy), a soft haptic marks a finished answer, and an empty chat shows Penny above three visible questions drawn from the ledger. Do not add a signature to replies. Pulling up past the end asks to delete that chat, as does Delete in its row menu. After confirmation the server removes the idle conversation and its attachments permanently; there is no Undo. The + in the composer attaches photos (camera or library), scans or files (`ios/src/lib/attachments.ts`). Scan Document uses the system document scanner where supported. Each page becomes a separate 2048 px JPEG draft, in order, so the model sees it like any photo. Tap a document in a draft or message for Quick Look (`ios/src/lib/file-preview.ts`); sent files download on demand with authentication, and the temporary copy is cleared at the next preview or cold launch. Nothing is sent until the user submits. For submitted messages, the server saves them in `data/attachments/` and hands photos to the model as images (`server/src/attachments.ts`). A tap on a photo (sent or in the composer) opens `photo-viewer.tsx`: full screen, pinch to zoom (iOS's zooming `ScrollView`), swipe between a message's photos, pull down or ✕ to close; no gallery library. Sharing photos or files to Penny from the iOS share sheet (the `expo-share-intent` extension, target `DabloonsShare`, labelled "Penny" via `iosShareExtensionDisplayName` in `ios/app.json`) opens the AI tab with them in the composer and the keyboard up: `share-intake.tsx` reads them into the composer's draft store (`lib/composer-drafts.ts`, which the chat renders from), and `app/+native-intent.tsx` keeps the extension's `dabloons://dataUrl=…` link from being routed.
- `create_chat` and `append_chat` publish assistant entries, like watch reports, without starting another run or changing selection. `list_chats` only exposes registered chats. The socket's `unread` map is shared across devices. Acknowledge only a loaded assistant entry in the focused, foreground, uncovered chat. Chat pushes use `dabloons://chat/<id>` and never include message text.
- `server/src/watchers.ts`, `watcher-rules.ts`, `watcher-query.ts`: backend-only, opt-in financial check-ins. Configure only through `watchers.json` (`./penny watchers init|status|preview`, see README); no watcher UI, chat management tool or configuration routes. The server reloads the file; missing or invalid config disables checks. Explicit thresholds and hybrid triggers run against the read-only snapshot; advice uses `agent.md` and a tool-free model call. Publish ordinary assistant messages via `Agent.publishAdvice`, one chat per watcher/period. Never switch a device or put financial data on the lock screen. For QA use isolated data, no real APNs keys and no paid calls without authorization.
- `ios/src/app/explore.tsx`, `ios/src/components/explore/`, `ios/src/lib/spend-tree.ts`: Explore, the spending in a month or a span of months as a tree (categories → sub-accounts → payees, as the journal writes them; small parts grouped as "N more") drawn as tiles (`treemap.tsx`): tap a tile or pinch out to zoom in, pinch in or tap a crumb to come back, touch-and-hold then slide to read the tiles with haptic ticks (`haptics.ts`). Below, the transactions under the picked tile (`transactions.tsx`). The months at the bottom (`month-scrubber.tsx`, up to 24) pick what the tiles show: tap a month for it alone, drag along the bars to scrub month by month, touch and hold then slide (or put two fingers down) for the months between, tap a year under the bars for all of it, or pick a span from the title's menu (last 3/6/12 months, this year, a past year). A span can show its monthly average ("Per month"; a month still running counts the part gone), and "vs" shows each tile's change from as many months just before (`periodBefore` in `spend-tree.ts`, cut at the same day while the span is still running). Home shows the same tiles for the last 30 days (`home-tiles.tsx`). Data: the `postings` table (pending included, as Home), loaded once per ledger (`useSpendRows`). `dabloons://explore?month=YYYY-MM&to=YYYY-MM&per=1&focus=<id>&hover=<id>&compare=1` opens it in a given state (for simulator screenshots).
- `ios/src/lib/privacy.ts`, `ios/src/components/eye-button.tsx`: the eye. Tapping it hides amounts as `S$••••` (one length for every amount) on the summary screens: Home, Accounts (with its charts), Explore and Subscriptions, plus every widget (their labels are masked when sent, and sent again when the eye changes). Percentages and chart shapes stay; Transactions, Review, AI and transaction details are deliberately left out. Holding the eye peeks. The setting is kept on the device (kv-store). An amount on one of those screens goes through `useMoney()` (Explore: `useAmounts()`), or it leaks.
- `ios/src/app/subscriptions.tsx`, `ios/src/app/subscription.tsx`: Subscriptions (from the Home card): the monthly total with each one's share, what charges in the next 30 days, all active ones, and per subscription its charges with a bar each; a missed one offers "I cancelled it", which asks the agent to remove its rule. Data: the `subscriptions` table and transactions tagged `subscription:<id>` (`loadSubscriptions`, `loadSubscriptionCharges` in `ios/src/lib/ledger-db.ts`).
- `ios/src/app/(tabs)/(accounts)/`: one page, no view switcher: the net worth chart (scrub to read a day; 1W–ALL), then every asset and liability account in its ledger group (assets' groups largest first, Liabilities last), each group a collapsible tree (`components/finance/account-tree.tsx`: parents show the total under them, single-child parents fold into the child, every level sorted by absolute balance). Every row has a small line of its balance and its change over the chart's period (`loadAccountHistory`; for a liability, the change in what is owed, coral when it grows). Accounts at S$0 are hidden behind "Show N empty accounts". The Investments and Retirement headers open `ios/src/app/investments.tsx`: its own chart (`components/finance/investments-chart.tsx`): Value stacks the top-level holdings, Return shows each priced holding's S$ price return from the start of the range; range chips (1M/3M/YTD/1Y/ALL) also drive each row's line and gain. Gain is the change in value minus contributions (`lib/investments.ts` says what counts as one).
- `ios/src/components/app-tabs.tsx`: route-aware main tab ownership.
- `ios/src/components/native-compact-tab-bar.tsx`: adapter for the autolinked native compact tab package.
- `ios/src/state/penny.tsx`: client state; driven by the protocol connection (new snapshot → download, pending → the review queue, connectors) and confirms.
- `ios/src/components/agent-settings.tsx`, `ios/src/app/agent-model.tsx`: provider and model selection. Fetch the Pi chat catalog on demand (`GET /v1/agent/models/:provider`); provider-scoped overrides live with the provider selection on the server. Never switch providers on a model-only update. Connector status carries only the current ID and name, not the full catalog.
- `ios/src/lib/protocol.ts`: the dabloons protocol client (WebSocket, reconnect, the confirm outbox). The server side and the message list: `server/src/protocol.ts`.
- `ios/src/lib/server.ts`, `ios/src/components/server-setup.tsx`, `ios/src/app/settings.tsx`, `ios/src/app/pair.tsx`: paired servers (tokens in the Keychain), pairing by QR code or by hand, the `dabloons://pair` link, Settings.
- `ios/src/components/settings-sheet.tsx`: shared SwiftUI navigation, scrolling and close toolbar for Settings, non-agent connector forms and server switching. Expo Router still owns the modal and the AI provider/model pickers use their own native headers.
- `ios/src/lib/settings.ts`, `ios/src/app/preferences.tsx`, `server/src/settings.ts`: the user's settings (home currency, account groups, salary account, display names, an emoji starting the name) in `--cfg` (`~/.dabloons/settings.json`). The server builds the ledger with them and puts them in meta `settings`; the app reads them from there (`useSettings`, `homeCurrency()`) and edits them in Settings → Preferences (`PUT /v1/settings`). Never hardcode a currency, account name or group in the app.
- `ios/src/lib/api.ts`: HTTP to the active server (token header; a 401 means unpaired).
- `ios/src/lib/notifications.ts`: the APNs token (sent in the protocol's hello) and notification-tap routing. A review push (category `review`, with the transaction's `id` and `revision` in its payload) has the review tab's two actions as buttons, run in the background without opening the app: Approve (`POST /v1/transactions/confirm`) and Comment… (a reply box, `POST /v1/transactions/comment`); a failure says so in a local notification. The request runs inside iOS background time (`ios/modules/background-time`, a local Expo module: `beginBackgroundTask`), since expo-notifications completes the tap at once and iOS may suspend the app mid-request. Every `pending` update dismisses the review pushes whose revision is no longer pending. The device token is in the Keychain as after-first-unlock so the buttons work on the lock screen.
- `server/src/alerts.ts`, `ios/src/components/alert-toast.tsx`: problems on the server (id `ledger`: the journal does not build) go to every device as the protocol's `alerts` list and a push; the app shows a toast when one starts and a banner on Home while it lasts. Raise new kinds of problem through `Alerts` rather than a new message.
- `server/connectors/`: the connectors that come with Penny, copied into the user's connectors directory (`~/.dabloons/connectors/`) on first start; the server loads and hot-reloads only that directory (`server/src/connectors.ts`), where the agent writes new ones too. `server/connectors/README.md` is the guide. Credentials are declared there, set in the app (`ios/src/app/connector.tsx`), stored by `server/src/credentials.ts`. Connectors are opt-in: only those named in the settings' `connectors` list run (the app's switch, or saving a credential, adds one; the first start with the list fills it with the ones that had their credentials).
- `ios/src/widgets/`: Expo WidgetKit surfaces and the iOS-only ledger snapshot bridges. `DabloonsNetWorth` provides a semantic trend sparkline; the expense widgets show this month's reconciled spending (`loadMonthSpend`, props built in `expense-widget-data.ts`): `DabloonsExpenses` (Spending pace, small only) a running total against a usual month's (the last 3 averaged) and `DabloonsCategories` (medium only) a category ring with a legend; `dabloons://widgets` (`ios/src/app/widgets.tsx`) draws every widget in the app through expo-widgets' own view (`ios/modules/widget-preview`) with the data last sent to it, so a simulator screenshot shows the real widget (in the simulator, the launch arguments `-DabloonsLink <pairing link>` and `-DabloonsOpen /widgets?only=A,B` pair and open it without taps, and `-DabloonsScroll <points>` starts Home or Accounts scrolled down); `DabloonsPendingReview` is a small square pending-reconciliation summary that deep-links into swipe review. All are configured through `expo-widgets` in `app.json`.
- `ios/patches/`: tracked `patch-package` compatibility fixes. `npm ci` applies these automatically.
- `ios/plugins/with-shortcuts.js` compiles `ios/plugins/shortcuts/*.swift` into the app target. The native Send to Penny App Intent runs without React Native. Keep its Keychain lookup in sync with `ios/src/lib/server.ts` and expo-secure-store. `POST /v1/chat/shortcuts` uses the existing agent, attachment and submission paths but never changes device selection. Shortcut inputs are evidence, not direct user authorization for edits. Rebuild natively to change the action.
- **Ask Penny** is a separate, locally authenticated App Intent. `POST /v1/chat/ask` uses an isolated Siri chat per question, restricted to the `ledger-query` extension. Keep its `ask:` request IDs separate from the shared Shortcuts thread. Never enqueue spoken questions in the automation outbox. Slow replies finish in chat; the push must not include financial data.
- `ios/ios/`: generated native project. It is intentionally ignored by Git and is not the durable source of truth.
- `.agents/skills/argent-*`: the checked-in Argent workflows for simulator interaction, Metro inspection, visual QA, flows, and profiling.
- `skills-lock.json`: pins the checked-in Argent skills to the version and hashes installed from Software Mansion.

SDK 58 generates the iOS 27 scene manifest and `SceneDelegate.swift` at prebuild.
Regenerate the native project from a fresh checkout or staging directory when
moving from SDK 57; do not layer the old scene backport onto the new template.

## Known-good local machine setup

This section describes the current development Mac. Discover again if a path or runtime stops existing.

- Repository: `/Users/you/Developer/dabloons`
- Expo app: `/Users/you/Developer/dabloons/ios`
- Xcode app: `/Users/you/Developer/Toolchains/Xcode-27-beta-5.app`
- Xcode developer directory: `/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer`
- Workspace: `/Users/you/Developer/dabloons/ios/ios/Penny.xcworkspace`
- App scheme: `Penny` (use a fresh prebuild for the renamed target; do not reuse an old dabloons workspace)
- Bundle identifier: `com.gtejas.dabloons`
- Preferred Liquid Glass simulator: `iPhone 17 Pro (27.0)`
- Compatibility simulator: an older installed iOS iPhone runtime, when available
- `hledger`: installed through Homebrew
- Argent CLI: globally installed `@swmansion/argent` 0.20.0, with telemetry disabled

The global `xcode-select` currently points at Command Line Tools, so shell commands that use Xcode must set `DEVELOPER_DIR`:

```bash
export DEVELOPER_DIR=/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer
```

React Native 0.88 requires Node `^22.13.0 || ^24.3.0 || >=26.0.0`. Use a supported Node version for both npm and the Xcode build phases.

## First-time/bootstrap setup

From the repository root:

```bash
cd /Users/you/Developer/dabloons
git status --short
export DEVELOPER_DIR=/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer
```

Preserve existing user changes shown by `git status`; this repository is often intentionally dirty during UI iteration.

Confirm both mobile tool servers before starting simulator work:

```bash
argent --version
argent telemetry status
codex mcp get argent
codex mcp get xcode
```

Expected: Argent is 0.20.0 or newer, telemetry is disabled, and both MCP servers are enabled with the Xcode developer directory above. Start a fresh Codex task after changing an MCP registration; an already-running task does not hot-load newly added tools.

The server needs Node 26 and hledger:

```bash
cd ~/Developer/dabloons/server
npm ci
npm run typecheck
```

Install the mobile dependency graph from the lockfile:

```bash
cd /Users/you/Developer/dabloons/ios
npm ci
```

Do not use Expo Go. The app contains custom native modules (`expo-native-compact-tabs`, Expo UI, and glass support) and requires an Expo development build.

Use the exact Expo SDK 58 documentation when API behavior is relevant: <https://docs.expo.dev/versions/v58.0.0/>.

## Daily development loop

Run the backend and Metro in separate long-lived terminals. A third terminal or the Xcode MCP tools can build and control the simulator.

### 1. Start the API

Point it at a copy of the journals: the agent writes to whatever `--ledger` names. On first start it prints a pairing QR code.

```bash
cd ~/Developer/dabloons
./penny serve --ledger /tmp/ledger-copy --home /tmp/penny-home --url http://<this-mac>:8000
```

Verify it before debugging the app:

```bash
curl --fail http://127.0.0.1:8000/v1/health
```

### 2. Install the native development build when needed

Run this on the first session, after changing native dependencies/configuration, or after regenerating `ios/`:

```bash
cd /Users/you/Developer/dabloons/ios
export DEVELOPER_DIR=/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer
npm run ios
```

`npm run ios` is `expo run:ios`: it performs the native build, installs the development client, and starts Metro. Use `npx expo run:ios --device` to choose a different simulator interactively.

### 3. Use Fast Refresh for normal TypeScript work

For side-by-side iPhone iteration, `ios/app.config.js` selects **Penny Dev** (`com.gtejas.dabloons.dev`, `dabloons-dev` scheme) only with `DABLOONS_DEV=1`. Use a separate native staging directory; set `DABLOONS_METRO_URL` to the private Metro URL at prebuild and build time to open it automatically. Build **Debug** with the `PennyDev` workspace and scheme. This client has independent pairing/storage and omits push, WidgetKit and the share extension. Build the normal variant without those environment variables for production and extension QA.

On hosts with the `dabloons-metro.service` user unit, check `systemctl --user status dabloons-metro` first. If it is already serving this checkout, edit the TypeScript here and use Fast Refresh; don't start another Metro or rebuild/reinstall the phone app for JS-only changes. The unit exposes only a restricted Tailscale relay, not a public server. The served app's backend is a separate connection. Do not put credentials or a pairing code in the Metro bundle.

For local simulator development, once the development client is installed:

```bash
cd /Users/you/Developer/dabloons/ios
npx expo start --dev-client --ios
```

Normal `.ts`/`.tsx` changes should arrive through Metro/Fast Refresh. Rebuild the native client when `package.json` gains or changes a native module, `app.json` native configuration changes, a config plugin changes, Pods change, or native Swift/Objective-C code changes.

Widget changes require a native prebuild/build because `expo-widgets` generates WidgetKit extensions and an App Group. Widget code runs in an isolated runtime: keep each `'widget'` component self-contained, and make a mapped list a container's only child (the runtime does not flatten nested child arrays, so `[child, ...list]` drops the list) and limited to `@expo/ui/swift-ui`; push ledger data from the app with `updateSnapshot` rather than fetching or using React state inside the widget. Custom constants used during layout evaluation must live inside the widget function. If a local render helper contains array mapping, mark that helper with `'use no memo'` so React Compiler does not hoist closures that the WidgetKit JavaScript runtime cannot resolve. Net worth history comes from the reconciled ledger plus verified balance watermarks. Expense widgets show reconciled expenses unless there's an active calendar-month budget. With a budget, use net expense postings (pending and refunds included), matching Home and Explore. `budgets.journal` is the single source of truth, `budgets` holds hledger-generated periods and `budget_status` their actuals. Lower spending is positive (sage), higher spending negative (coral). Pending review deliberately uses staged proposals only, shows their count and aggregate value in the small family, and opens the swipe-review queue via `dabloons://queue`.

No API address is built in (the app is meant to be distributed). `src/lib/server.ts` keeps the saved servers and the active one in expo-sqlite's kv-store; the app shows a setup screen until one is added, and Settings (`src/app/settings.tsx`, gear on Home) switches, adds and removes them. `PennyProvider` is keyed on the active server, so switching starts over with that server's cached ledger (`finance-<key>.sqlite`) and chat, and push re-registers with it. For a dev server, add e.g. `http://192.168.1.20:8000`; the API must listen on `0.0.0.0` and the phone must reach it.

## Generated native project rules

- `ios/ios/` and `ios/android/` are ignored outputs of Expo Prebuild/CNG. Do not treat them as the sole source of a lasting change.
- Put durable native configuration in `app.json`, package configuration, or a config plugin.
- Do not edit `node_modules/`. If an upstream compatibility change must be carried temporarily, update a tracked `patch-package` patch deliberately.
- `expo-native-compact-tabs+0.2.1.patch` forces the UIKit tab bar into its dark
  appearance so iOS 27 Liquid Glass follows the app theme, and adds an item's
  `badge` (a small dot drawn into its icon; UIKit's own badge is far too big), which Review shows while anything
  is pending. Preserve and verify it when upgrading the compact-tab package.
- Do not run `npx expo prebuild --clean` casually: it replaces generated native state. It is appropriate after intentional native configuration changes, followed by a fresh native build and verification.
- Keep `package-lock.json` synchronized and prefer `npm ci` for reproduction.

## Xcode MCP configuration

This Mac uses Xcode 27's built-in `xcrun mcpbridge`, not a Bazel workflow and not the separate XcodeBuildMCP package. Codex starts the stdio server from the global configuration in `~/.codex/config.toml`:

```toml
[mcp_servers.xcode]
command = "xcrun"
args = ["mcpbridge"]

[mcp_servers.xcode.env]
DEVELOPER_DIR = "/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer"
```

Check the registration from a terminal:

```bash
codex mcp get xcode
codex mcp list
```

Expected: `xcode` is enabled, uses `xcrun mcpbridge`, and has `DEVELOPER_DIR` configured. If configuration was just added or changed, begin a new Codex task/session so the MCP server and `AGENTS.md` instruction chain are reloaded.

Open the real workspace in Xcode when a visible Xcode session is useful:

```bash
open -a /Users/you/Developer/Toolchains/Xcode-27-beta-5.app \
  /Users/you/Developer/dabloons/ios/ios/Penny.xcworkspace
```

Select scheme `Penny` and preferably `iPhone 17 Pro (27.0)`. The MCP `XcodeOpenWorkspace` tool can also open the workspace directly, including in a headless-oriented flow.

If multiple Xcode instances are running and the bridge selects the wrong one, close the irrelevant instance or launch the bridge with `MCP_XCODE_PID` pointing at the intended Xcode process. Keep the configured `DEVELOPER_DIR` pinned to Xcode 27 beta 5 unless the project is deliberately migrated.

## Argent runtime tooling

Argent complements Xcode MCP; it does not replace it. Use Argent as the preferred runtime QA layer for simulator interaction, accessibility inspection, React component/source inspection, Metro logs, JS and native network capture, screenshots, repeatable flows, and React profiling. Keep Xcode MCP as the source of truth for workspace state, native builds, compiler diagnostics, XCTest, console output, crash investigation, LLDB, and native profiling.

The current global Codex registration is equivalent to:

```toml
[mcp_servers.argent]
command = "argent"
args = ["mcp"]

[mcp_servers.argent.env]
DEVELOPER_DIR = "/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer"
```

Check it with:

```bash
codex mcp get argent
codex mcp list
argent telemetry status
```

If the registration is missing on a fresh machine, install and register it without regenerating every editor's configuration:

```bash
npm install --global @swmansion/argent@0.20.0
argent telemetry disable
codex mcp add argent \
  --env DEVELOPER_DIR=/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer \
  -- argent mcp
```

Do not rerun `argent init` casually. It regenerates configuration for Claude, Cursor, OpenCode, VS Code, Zed, and other clients that this repository deliberately does not keep. Upgrade the CLI and checked-in skills intentionally, inspect the resulting diff, and retain only `.agents/skills` and `skills-lock.json` unless another client is actually adopted.

Before using an Argent capability, read the matching checked-in skill completely:

- App startup, Metro, and dev-client failures: `.agents/skills/argent-react-native-app-workflow/SKILL.md`
- Taps, swipes, typing, screenshots, and lifecycle: `.agents/skills/argent-device-interact/SKILL.md`
- React tree, evaluation, console, and JS network inspection: `.agents/skills/argent-metro-debugger/SKILL.md`
- Screenshot comparison: `.agents/skills/argent-screenshot-diff/SKILL.md`
- React performance: `.agents/skills/argent-react-native-profiler/SKILL.md`
- Native performance caveats: `.agents/skills/argent-native-profiler/SKILL.md`
- Saved replay paths and regression flows: `.agents/skills/argent-create-flow/SKILL.md` and `.agents/skills/argent-qa-flows/SKILL.md`

### Required Argent device-control sequence

1. Call `list-devices` first and prefer the already-booted iPhone 17 Pro on iOS 27. Use its returned UDID for the entire interaction session.
2. Open Penny with `launch-app` and bundle ID `com.gtejas.dabloons`; never locate and tap its home-screen icon.
3. If `describe` warns that the simulator was not booted through Argent, call `boot-device` once with that UDID and `force=true`, relaunch the app, and then continue. This reboots the simulator but does not erase it.
4. For React Native work, call `debugger-status` on Metro port 8081 and then `debugger-connect` if needed. Keep using the stable simulator UDID as `device_id`; retain the returned logical ID only when a tool explicitly requires it.
5. Discover before every interaction. Prefer `debugger-component-tree` for React components, `describe` for the accessibility tree and system UI, and `native-describe-screen` for UIKit details. Coordinates are normalized from 0 to 1. Never infer coordinates from a screenshot.
6. After navigation or any state change, discover again before the next tap. Use `run-sequence` only for a path whose intermediate states and coordinates are already known. Use `await-ui-element` or `await-screen-idle` instead of screenshot polling.
7. Use `view-network-logs` for JavaScript `fetch` traffic. Use `native-network-logs` when startup calls, image loads, or requests outside the injected JS fetch layer matter. Inspect a specific JS request with `view-network-request-details`; sensitive headers are redacted by the tool.
8. For visual regression, capture full-resolution stable screenshots with image context disabled and compare them with `screenshot-diff`. Treat the diff as supporting evidence and still inspect the rendered screen directly.
9. End by calling `stop-all-simulator-servers` with only the simulator UDID(s) used by the task. Do not call it unscoped. Do not stop Metro or the backend when they were started separately unless the user asks.

Argent CLI commands provide the same tools when MCP is not visible in the current task:

```bash
export DEVELOPER_DIR=/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer
argent tools
argent tools describe list-devices
argent run list-devices --json
argent run launch-app \
  --udid <UDID_FROM_LIST_DEVICES> \
  --bundleId com.gtejas.dabloons \
  --json
```

If `list-devices` returns an empty array while Xcode simulators exist, the shared Argent server was probably started against Command Line Tools. Restart only the Argent tool server with the pinned developer directory:

```bash
argent server stop
DEVELOPER_DIR=/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer \
  argent server start --detach --port 0
argent run list-devices --json
```

### Tested Argent limitations on this machine

- Argent 0.20.0 native profiling is not reliable with Xcode 27 beta 5. It detects an `xctrace --device` deadlock and falls back to an all-processes capture; in the 2026-08-15 pilot, stopping that trace hung and its CPU/hang exports failed. Use Xcode/Instruments for authoritative native profiling until this combination is retested successfully.
- The same pilot's React capture was useful at the commit/component level, but its roughly 34-second recording was incorrectly labeled as a 30,288.5-second session. Trust annotated action offsets and individual commit durations only after sanity-checking the overall clock.
- A combined profiling report can still say “0 hangs, 0 leaks” after the native export failed. Read the native analysis status and export warnings before accepting a clean combined result.
- Liquid Glass and the compact tab bar animate continuously. Two captures of an otherwise unchanged Accounts screen differed by 1.04%, concentrated in the tab bar. Stabilize animation, add an appropriate mask, or use a reviewed tolerance before turning these diffs into CI gates.
- `await-screen-idle` may time out on a continuously animated screen. Prefer waiting for a specific accessibility element in that case.

## Xcode MCP build and native-debug sequence

Use this sequence for builds, compiler/native failures, LLDB, XCTest, or as a device-interaction fallback when Argent is unavailable. For normal runtime UI QA, follow the Argent sequence above.

For UI implementation or debugging, a fresh agent should own the full inspect-change-verify loop:

1. Call `XcodeListWorkspaces`. If Penny is absent, call `XcodeOpenWorkspace` with the absolute `.xcworkspace` path above.
2. Call `XcodeListSchemes` and switch to `Penny` if necessary.
3. Call `XcodeListRunDestinations`. Prefer `iPhone 17 Pro (27.0)` for Liquid Glass work; choose an older installed runtime when validating fallback behavior.
4. Call `XcodeSwitchRunDestination` with the exact `displayTitle` returned by the list tool.
5. Start `DeviceInteractionStartWorkspaceSession` early with a human-readable purpose such as `Verify Swipe Review` and the workspace identifier.
6. Ensure the API and Metro are running. Use `DeviceInteractionInstallAndRun` when a native rebuild/install is required. For ordinary JS-only iteration, allow Metro to Fast Refresh and then capture state.
7. Call `DeviceInteractionSynthesize` without an interaction command to capture the current screenshot and accessibility hierarchy.
8. Read the latest hierarchy before every tap, type, or swipe. Prefer labels/identifiers; derive coordinates only from that hierarchy, never by guessing from a screenshot.
9. After each meaningful interaction, inspect the returned screenshot, hierarchy, application state, and logs. Re-read the hierarchy whenever navigation or layout changes.
10. Re-run the exact user path after the edit. Capture evidence of the final state and note the scheme, simulator, and verification path.
11. Always call `DeviceInteractionEndSession` when finished. Device interaction sessions are expensive and should not be left open.

Useful MCP capabilities include `BuildProject`, `GetBuildLog`, `GetConsoleOutput`, `RunAllTests`, `RunSomeTests`, `InvokeDebuggerCommand`, UI screenshots/hierarchy through `DeviceInteractionSynthesize`, and workspace/scheme/destination discovery. Use the tool schemas supplied in the current session rather than inventing parameters.

For a simulator bug, gather evidence before editing: exact reproduction path, screenshot, hierarchy, app logs, and—when relevant—crash log or LLDB state. Accessibility-first operation and a reproduce-fix-reproduce loop are mandatory.

## Shell simulator fallback

Use this only when MCP interaction is unavailable or when a shell-level check is faster:

```bash
export DEVELOPER_DIR=/Users/you/Developer/Toolchains/Xcode-27-beta-5.app/Contents/Developer
xcrun simctl list devices available
xcrun simctl list devices booted
open "$DEVELOPER_DIR/Applications/Simulator.app"
xcrun simctl launch booted com.gtejas.dabloons
xcrun simctl io booted screenshot /tmp/penny-simulator.png
```

Discover and boot a specific simulator UUID with `xcrun simctl`; do not assume a UUID will remain stable after runtimes are reinstalled. `simctl` can launch and capture the app, but use MCP for hierarchy-aware tapping, typing, swiping, and evidence capture.

## Data

- The app's data is `finance.sqlite` from `GET /v1/snapshot` (the protocol says when it changes) plus the protocol's `pending` list, built from the journals named by `DABLOONS_JOURNAL`. Its schema is `SQLITE_SCHEMA` in `server/src/ledger/build.ts`; `ios/src/lib/ledger-db.ts` holds every query the app runs.
- Subscriptions: the `subscriptions` table has one row per active subscription, i.e. per periodic rule tagged `subscription:<id>` in the ledger (its expected charges come from `hledger print --forecast`; an ended subscription has no rule), with its real charges (transactions with the same tag), the next charge due and a status (live, or missed when over a week late). The ledger rebuilds when the day changes too, so status stays current.
- For experiments, point `DABLOONS_JOURNAL` at a copy of the journals in a temporary directory, never at the real checkout.

## Validation before handoff

Run checks proportional to the files changed. The baseline is:

```bash
cd /Users/you/Developer/dabloons/ios
npm run lint
npx tsc --noEmit

```

For container-boundary changes, rebuild the image, restart the quadlet (see
`deploy/README.md`) and exercise the API with `curl`.

For UI changes, static checks are not enough. Also:

- Start the API and Metro.
- Build/install if native inputs changed.
- Drive the affected flow in the preferred simulator using Argent; use Xcode MCP for the build and native diagnostics, and as the interaction fallback if Argent is unavailable.
- Inspect at least one final screenshot plus the accessibility hierarchy. For React Native layout work, inspect the React component tree as well.
- Verify loading, empty, error, disabled, and success states when the change touches them.
- For Liquid Glass/native-tab changes, verify on iOS 27.0 and check an older-runtime fallback when one is installed and practical.
- Report the exact commands/checks, scheme, destination, and path exercised. Do not claim a simulator verification that was not performed.

The repository has no automated test suite; `npm run lint` and `npx tsc --noEmit` are the static baseline.

## Troubleshooting

- `xcodebuild requires Xcode`: export the `DEVELOPER_DIR` above; global `xcode-select` is intentionally not relied on.
- No Xcode MCP tools in a new task: confirm `codex mcp get xcode`, confirm Xcode 27 still exists, then restart the Codex task/session.
- No Argent MCP tools in a new task: confirm `codex mcp get argent`, `command -v argent`, and the pinned `DEVELOPER_DIR`, then restart the Codex task/session. Use `argent run` as the current-task fallback.
- Argent lists no iOS devices: its server inherited Command Line Tools instead of Xcode. Restart the Argent server with the pinned `DEVELOPER_DIR` command above; do not change global `xcode-select` just for this.
- Argent native profiling hangs or reports a clean combined result with export warnings: stop the scoped profiler/server session, preserve the warnings, and switch to Xcode/Instruments. Do not report “no native issues” from a failed export.
- MCP reports no workspace: open the `.xcworkspace` or call `XcodeOpenWorkspace`; do not open only the `.xcodeproj`, because CocoaPods dependencies live in the workspace.
- Wrong scheme/destination: list them and switch using the exact returned names. The app scheme is `Penny`.
- App shows a dev-client/Metro error: start `npx expo start --dev-client`; do not switch to Expo Go.
- App terminates immediately on iOS 27 with a scene-lifecycle runtime issue:
  confirm SDK 58 prebuild generated `SceneDelegate.swift` and the
  `UIApplicationSceneManifest` in the app's Info.plist, install pods and rebuild.
- Penny says it cannot reach the server: verify `/v1/health`, the server address in Settings, and reachability for a physical device.
- A native module is missing: run `npm ci`, ensure patches applied, regenerate only if needed, then rebuild with `npm run ios`.
- A `patch-package` patch fails: inspect the installed package version and whether upstream already contains the fix. Do not delete the patch just to make installation green.
- Liquid Glass is absent: verify an iOS 26+ destination, a native development build, and API availability from `expo-glass-effect`; Expo Go and older iOS runtimes cannot prove the intended result.
- UI automation cannot find a control: inspect the current hierarchy. Add a stable accessibility label/identifier if necessary rather than baking in fragile coordinates.
- Port conflict: inspect listeners with `lsof -nP -iTCP:8000 -sTCP:LISTEN` and `lsof -nP -iTCP:8081 -sTCP:LISTEN` before terminating anything.

## Feature implementation checklist

1. Read this file, `git status --short`, and the relevant route/state/API files.
2. Reproduce or inspect the current behavior before editing.
3. Preserve the product, accounting, native-UI, and navigation invariants above.
4. Make the smallest coherent change; do not rewrite unrelated dirty files.
5. Run lint and TypeScript checks.
6. Start API/Metro and verify the exact flow with Argent on a suitable simulator; use Xcode MCP for the native build and any compiler/debugger evidence.
7. Check the resulting diff for generated files, dependency drift, accidental data changes, and accessibility regressions.
8. Hand off with the outcome, changed files, checks run, simulator evidence, and any genuine remaining risk.

## Reference documentation

- Expo SDK 58: <https://docs.expo.dev/versions/v58.0.0/>
- Expo local development builds: <https://docs.expo.dev/guides/local-app-development/>
- Expo Continuous Native Generation: <https://docs.expo.dev/workflow/continuous-native-generation/>
- Expo Argent guide: <https://docs.expo.dev/agents/argent/>
- Argent documentation and capabilities: <https://argent.swmansion.com/>
- Argent source and releases: <https://github.com/software-mansion/argent>
