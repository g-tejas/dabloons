# dabloons

[![Open in TestFlight](https://img.shields.io/badge/Open_in_TestFlight-007AFF?logo=apple&logoColor=white)](https://testflight.apple.com/v1/app/6842240789) · [Release notes](https://github.com/g-tejas/dabloons/releases)

An iOS app for an [hledger](https://hledger.org) ledger, and the server behind
it: an AI agent keeps the ledger, fed by connectors (email, your broker, ...),
and you confirm what it books on your phone.

<p align="center">
  <img src="docs/screenshots/home.png" width="30%" alt="Home shows monthly spending, budget pace and transactions awaiting review">
  &nbsp;
  <img src="docs/screenshots/expenses.png" width="30%" alt="Explore breaks down expenses by category and compares months">
  &nbsp;
  <img src="docs/screenshots/ai.png" width="30%" alt="An interactive AI reply lets you adjust a payment plan and see the monthly cost">
  <br>
  <em>Home, Explore and AI chat with sample data.</em>
</p>

## Setup

Needs Node.js 26+ and hledger 1.52+.

```bash
git clone https://github.com/g-tejas/dabloons && cd dabloons
./dabloons init ~/ledger      # only if you have no ledger yet
./dabloons serve --ledger ~/ledger --url https://my-server.example.ts.net:8000 --port 8000
```

`serve` installs what it needs on first run, starts the server, and prints a QR
code with a one-time pairing code. Scan it with the iPhone camera (or enter the
URL and code in the app). Set up the connectors you want in Settings → Connectors.
`--url` is the address your phone reaches the server at; a Tailscale name
works well (`tailscale serve` gives it HTTPS).

**Sign in with ChatGPT** using `./dabloons login` in an interactive terminal
with the server's `--home`. For a running Podman deployment, use
`podman exec -it dabloons node src/cli.ts login`. Open the link and sign in.
On a remote host the browser's localhost redirect may not connect. Paste the
full redirect URL into the hidden terminal prompt only. Restart the service
after success. Pi refreshes the server's own OAuth tokens in
`credentials/chatgpt.json`; keep this file private, outside git. Repeat login
if access is revoked.

**Settings → Connectors → AI agent** lets you choose ChatGPT, Claude or
OpenRouter. ChatGPT uses your subscription. Claude uses a separate Anthropic
API key (from Claude Console, or `ANTHROPIC_API_KEY` on the server), not a
Claude subscription. OpenRouter uses its own API key. Select a provider to
reveal its key field, then save to use it. ChatGPT is preferred after login unless you have
explicitly chosen a provider. Your choice is saved on the server and applies
to new requests across all devices, including connector jobs, transaction
reviews and watchers. Switching does not delete credentials or chat history.
Errors never trigger a fallback to another provider.

Tap **Model** below the providers to search by name or ID. Each provider
remembers its own selection on the server. Choosing **Default** restores the
model derived from `settings.json`. The paired-only `GET /v1/agent/models/:provider`
returns chat models from the installed Pi catalog, excluding batch variants.
Listing them doesn't send prompts or check individual account entitlements.

Only when OpenRouter is selected, the AI agent screen shows its key field and fetches the account
balance in USD (`/credits`: total credits minus total usage) separately from
the saved key's spend and monthly limit (`/key`). Tap refresh to update both.
The paired-only `GET /v1/agent/openrouter/usage` makes no inference requests and
never sends the key to the phone.

The journal files are the only source of truth, and this server is the only
thing that writes them. It does six things:

1. **Serves the ledger.** It builds `finance.sqlite` from the journals in memory
   whenever a file changes; the app downloads it and queries it on the phone
   (`DABLOONS_PUBLISH_SQLITE` also writes it to disk, e.g. for Grafana).
   Each build runs `hledger check` first, as strict as the journal asks:
   declaring accounts (`account ...`) turns on hledger's strict mode, declaring
   tags (`tag ...`) the tags check. A failing check keeps the last good ledger
   and alerts every device; the agent also gets the failure back from the edit
   that caused it, so it can fix it straight away.
2. **Speaks the dabloons protocol** with every paired device: one WebSocket each,
   JSON messages both ways (below). Devices pair with a one-time code.
3. **Hosts the ledger agent.** A [pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable)
   agent (GPT-6.1 Terra by default; settings `model`) with a full shell in the ledger
   directory. It edits the journals directly; transactions it adds or edits land as
   pending (`!`) until you confirm them in the app. The AI tab keeps separate chats.
   Tap the menu or swipe in from the left to find a chat. Tap a title to switch,
   or touch and hold it to pin, rename or delete the chat. New starts another
   chat without stopping the old one. Pull up past the end or choose Delete
   in the long-press menu to permanently remove a chat and its attachments
   after confirmation. This doesn't change your ledger or the agent's instructions.
   A red dot on AI and in history marks unseen replies. Opening a chat clears
   its dot across paired devices, not the others. The agent can `create_chat`
   or use `list_chats` and `append_chat` to follow up in an idle conversation.
   These posts don't change your selection or start a run. They are silent unless
   the agent requests a push; tapping it opens that chat.
   Conversations are durable: a run survives a restart or a dropped request.
   Your personal instructions live in a Markdown file in your dabloons home,
   `~/.dabloons/agent.md` (below). The first start copies `agent.example.md`:
   the general rules (conventions, pending `!`, reconciling, amortizing), then
   your own under "This ledger" (accounts, payees, habits) and the agent's work
   in progress under "Open items". It is the agent's memory between runs; you
   read and edit it in the app.
4. **Runs the connectors** (`~/.dabloons/connectors/`): each fetches what is new
   from one source and the agent books it as pending transactions. Fastmail
   (new mail, pushed within seconds) and Interactive Brokers (the daily Flex
   report) come with it; **ask the agent in the chat for another source and it
   writes the connector itself** (it loads at once and shows up in the app for
   its credentials).
5. **Sends push notifications** (with an APNs key): one per new pending
   transaction, with Approve and Comment… buttons (the review's own actions,
   without opening the app), an alert when something breaks (the journal
   stops building: hledger's error, which the app also shows on Home until it
   is fixed), and whatever the agent sends with its notify tool.
6. **Watches your finances** if you opt in on the server. A useful check-in
   goes into ordinary AI chat history and can send a notification.

The server never touches git; committing the journals is up to your ledger repo
(a timer that commits `*.journal` works well).

## Layout

- `server/` — the service (TypeScript, run directly by Node 26).
  - `src/ledger/build.ts` — journal → SQLite (`SQLITE_SCHEMA` documents the tables).
  - `src/ledger/ledger.ts` — the cached build, rebuilt when a journal file changes.
  - `src/protocol.ts` — the dabloons protocol (the full message list is at its top).
  - `src/devices.ts`, `src/cli.ts` — pairing, device tokens, the `dabloons` CLI.
  - `src/connectors.ts`, `src/connector-tools.ts` — the connector host and the agent's tools for building connectors.
  - `connectors/` — the connectors themselves (one file each) and the guide.
  - `src/credentials.ts`, `src/privileges.ts` — the credential store and dropping root in the container.
  - `src/agent.ts` — the agent: tools, prompt, the chat, background tasks.
  - `src/pending.ts` — the pending transactions as the app shows them.
  - `src/journal.ts` — edits without AI (confirming a pending transaction).
  - `src/push.ts` — APNs.
  - `src/main.ts` — HTTP routes, auth, startup.
- `server/agent.md` — the app's system prompts, including notification guidance and transaction review. The server reads the relevant `##` sections on each run; edits take effect without a restart. Keep personal rules and memory out of this file.
- `agent.example.md` — the template for your personal instructions (copied to `~/.dabloons/agent.md`).
- `ios/` — the Expo/React Native app.
- `deploy/` — running it as a rootless Podman quadlet (see `deploy/README.md`).
- `dabloons` — the command (`serve`, `pair`, `devices`, `revoke`, `init`).

## Pairing

While no device is paired, `serve` prints a pairing QR code at startup;
`dabloons pair` (with the quadlet: `deploy/dabloons`, which runs the CLI in the container)
prints another. Each is a QR code holding `dabloons://pair?url=<DABLOONS_PUBLIC_URL>&code=<code>`
and the one-time code (valid 10 minutes). The app scans it (or the iPhone
Camera opens it), or takes the URL and code typed in, and trades the code for a
device token (`POST /v1/pair`), kept in the iOS Keychain. Every other request
and the socket send `Authorization: Bearer <token>`. `dabloons devices` lists
paired devices; `dabloons revoke <id|name>` unpairs one (its socket closes
within a minute). Codes and tokens are stored only as hashes (`data/devices.json`).

## The dabloons protocol

`GET /v1/dabloons` (WebSocket). Envelope `{"v": 1, "type", "id"?, "re"?, "data"?}`;
a request carries `id`, its `ack`/`error` answer carries it as `re`; unknown
types are ignored, so either side can add messages.

| Direction | type | data |
|---|---|---|
| server → app | `hello` | server name, protocol, this device, current snapshot |
| server → app | `snapshot` | `{version, loaded_at, size, pending}`: a new database at `GET /v1/snapshot` |
| server → app | `pending` | `{version, transactions}`: every `!` transaction, ready to show |
| server → app | `unread` | Map of chat ID to latest unread assistant entry ID, sent on connect and after changes |
| server → app | `connectors` | the AI agent's settings, then every connector: status and credential fields (`set`, and the value of non-secret ones) |
| server → app | `ack` / `error` | `{}` / `{code, message}` (`not_found`, `conflict`, `invalid`, `unavailable`, `unknown_type`) |
| app → server | `hello` | `{app, protocol, push?: {token, environment}}`: the APNs token |
| app → server | `confirm` | `{id, revision}`: remove the `!` (`conflict` if the transaction changed) |
| app → server | `connector.configure` | `{name, values}`: set credentials (`""` removes one), which turns the connector on. For `agent`, `{provider}` switches providers; `{provider, model}` sets only that provider’s model. |
| app → server | `connector.switch` | `{name, on}`: turn a connector on or off (settings `connectors`) |
| app → server | `connector.refresh` | `{name}`: sync an enabled connector that advertises `refresh: "idle"` or `"busy"`. A busy connector doesn't start another fetch. |

Every change goes to every connected device. The app keeps confirms until they
are answered and sends them again after a reconnect.

## Overall spending budget

Include `budgets.journal` in your main journal. Use one hledger periodic rule with
the description `Budget` (two spaces before it) and a positive virtual posting
in your home currency. For example, to change the monthly target in June:

```hledger
~ monthly from 2027-01-01 to 2027-06-01  Budget
    (expenses)    S$3,000.00

~ monthly from 2027-06-01  Budget
    (expenses)    S$3,500.00
```

End dates are exclusive. Ask the agent to adjust the budget or edit the journal;
no app setting overrides it. `hledger balance --budget=Budget -M expenses --depth 1`
selects just these goals, not subscriptions. The server takes period boundaries
from hledger's forecast. Each reset starts from zero. `budget_status` reports
net home-currency expenses through today, including pending entries and refunds.
Goals never enter actual transactions or balances.

Home shows the current period and daily allowance (including today). With a
calendar-month goal, the dotted line tracks budget pace; the projection adds
the usual remaining spend to actuals. Explore compares a single month to its
own goal. The spending widgets show monthly budget usage on the same net basis.

For optional AI check-ins, add `{ "id": "budget", "name": "Budget", "metric": "budget" }`
to the watcher rules below. This checks each new ledger version while a goal is
active, subject to quiet hours. It has no threshold or default cooldown. The
agent may skip, post silently or request a push. Reports share one chat per
budget period. Each assessment can incur model costs, even if it skips.

## Watchers

Configure check-ins **only on the server**, in `~/.dabloons/watchers.json`.
No new app UI, chat configuration tool or HTTP endpoints. The phone can be
asleep. Run these in the same home as the service (`--home` or `DABLOONS_HOME`):

```sh
./dabloons watchers init                         # never overwrites, starts disabled
./dabloons watchers status                       # validate and show last checks
./dabloons watchers preview spike --ledger ~/ledger  # 60 days, no AI or pushes
```

`init` writes four starter rules. Leave `instructions` empty to use the matching
`## Watcher: …` prompt from `server/agent.md` on each check. Non-empty instructions
in `watchers.json` override that default. Edit the file and set `policy.enabled` to
`true` when ready. The server reloads changes within a few seconds. A missing
or invalid file pauses checks. You can also start with just one rule:

```json
{
  "policy": { "enabled": false, "timezone": "Asia/Singapore", "level": "balanced" },
  "rules": [
    { "id": "dining", "name": "Dining", "metric": "spending",
      "account": "expenses:dining", "threshold": 600, "period": "month",
      "trigger": "ledger", "cooldownHours": 24 }
  ]
}
```

Use a stable `id` for each rule. Check the IANA timezone, especially in containers.
`quietStart` and `quietEnd` default to `23:00` and `08:00`; equal times disable
quiet hours. `quiet` runs explicit thresholds only. `balanced` spaces other
advice at least six hours after the last report and replaces the default daily
advisor with the weekly review on its day. `proactive` uses each rule’s own
cooldown. Omit `rules` for the four defaults; an explicit array replaces them.
Set `enabled: false` on a rule to pause it, or `snoozeUntil` to an ISO timestamp.

- **Going ham** checks seven days against the median of up to eight previous
  seven-day blocks. **Monthly spending pace** adds the median remaining spend
  to what you've spent, comparing that projection to up to six full months.
  Both require at least three prior periods, and pace waits until day five.
  Like Home they include pending expenses and refunds, not future entries.
  These comparisons aren't budgets. Only a matching check goes to the advisor.
- **Weekly financial review** (Sunday evening) and **Anything I should know?**
  (daily) can also notice positive changes. The AI can decline to say anything.
  It gets a bounded summary of the ledger, recent check-ins and your `agent.md`
  (including voice and preferences) through your configured model. These calls
  may cost money. They have **no tools**: no journal edits, shell or notifications.
- **Create a watcher** for a spending limit (optionally filter by account tree
  or payee), a balance floor, an unusual pace, an AI review, or an advanced
  read-only SQL threshold. A custom query must return one number and bind
  `:today` as the check date, e.g. `SELECT count(*) FROM transactions WHERE date=:today`.
  Filter out future data yourself; use dated tables for replay. Queries run in
  a time-limited child on a snapshot with a restricted set of SQLite functions.
  Explicit thresholds work even without an AI key. `trigger` is `ledger`, `daily`
  or `weekly` (`time` in HH:MM, `weekday` Sunday=0); AI reviews require a schedule.
  `period` is `day`, `week` or `month`. See `server/src/watcher-rules.ts` for
  the full set of fields, defaults and examples.
- **Preview** replays 60 dates without AI calls, chat
  creation or pushes. It estimates candidates based on end-of-day totals, not
  historical ledger versions, quiet hours or the model's judgement. For a
  review it counts scheduled opportunities, not predicted messages.

A report is an assistant message in one shared conversation per watcher per
calendar period (weeks start Monday). It never changes any device’s selection.
Explicit threshold alerts don't repeat in a period unless the breach materially
worsens. Explicit threshold alerts request a push; for AI-only reports the model
decides whether to request one. Notifications contain no amounts, payees or
message text. Tapping a push opens the check-in chat.
Removing a rule keeps its chats. Deleting a check-in chat prevents reopening it
automatically in that period. Check history and cooldowns are in `data/watchers.sqlite`;
thread membership lives with chats in `data/agent.sqlite`.

## Hooks

The optional `server/hooks/edits.ts` hook provides two safeguards. Copy it into
your hooks directory or start the server with `--hooks ./server/hooks`.

- It rejects new or changed transactions unless they are marked `!`.
  This includes comment edits and duplicate entries. Unchanged history is
  allowed, and confirming a transaction in Review still works.
- It requires approval before the agent changes or removes
  a transaction containing a balance assertion, or moves it across an unchanged
  transaction. Adding lines above it is fine. Review the proposed change and
  reply in the same chat with the exact `approve assertion <code>` requested.
  Changing the proposed file or its starting contents requires fresh approval.
  Approval does not override the pending rule or hledger validation.

These checks run only on staged agent edits, not on existing history. The
hooks directory defaults to `~/.dabloons/hooks/` (`--hooks DIR` or
`DABLOONS_HOOKS_DIR`). Hooks run **inside the server with its full privileges**.
Keep the directory operator-controlled, preferably mounted read-only. Files
starting with `.` or `_` and `.d.ts` files aren't loaded as standalone hooks.
Top-level modules reload when their content changes; restart after editing an
imported helper.

```ts
export function check(ledger) {
  // Throw an Error to reject the ledger. The message is shown to the agent.
}
```

Each named export is optional and may be async:

- `check(ledger)` runs after hledger on builds, staged writes and
  `dabloons check --ledger PATH`. `ledger` contains `journal`, declared
  `accounts`, parsed hledger `transactions` and `files` (a Map of relative
  paths to source text). Read the supplied data, not the live checkout.
- `checkEdit(ledger, edit)` additionally runs for agent edits. `edit.file` is
  relative, `edit.before` is the previous ledger, and `await edit.userMessage()`
  returns the latest direct app input, if any.
- `afterBuild(snapshot)` runs after a successful rebuild. Errors are logged
  and do not undo publication. Types are in `server/src/ledger/hooks.ts`.

Agent edit/write tools, confirmations and connector prices validate a private
copy before replacing a journal. Use relative includes inside the ledger root.
Direct filesystem or shell edits bypass staging and edit-specific hooks; the
watcher still checks the resulting ledger before publishing it.

## Connectors

One file per connector in `~/.dabloons/connectors/` (the file name is its
name), loaded at startup and again whenever a file changes. There is only one
kind: the first start copies in the ones that come with dabloons
(`server/connectors/`: Fastmail, Interactive Brokers, Yahoo Finance prices), and from then on they
are yours, like the ones the agent writes; updating dabloons never touches
them. A connector imports the server's packages and types
(`import type { Connector } from "dabloons/connector"`) wherever it lives. A connector only knows its source: the
credentials it needs (`credentials`, which the app shows as fields), when to
look (`everyMinutes`, a `watch` push), what is new (`fetch`, `key`, `filter`),
and how the agent should see it (`instructions`, `context`, `render`).
The host (`server/src/connectors.ts`) does the rest the same way for all: a
cursor and queue on disk, one durable agent run per batch, retries, the
`beforeRun`/`afterRun` hooks, status for the app. A connector can also give the
agent tools and a prompt line in every conversation (`agent`), or a whole
pi-durable extension. `server/connectors/README.md` is the guide (the agent
reads it before writing one); the agent tests a connector with
`connector_test` (a dry run) and sees all of them with `connectors_status`.
State: `~/.dabloons/data/connectors/<name>/`.

The bundled Fastmail connector provides `fastmail_search`, `fastmail_get`,
`fastmail_thread` and `fastmail_attachment` over read-only JMAP. Lookups don't
mark messages read or advance sync. Text and PDF attachments up to 10 MB are
supported; for PDFs, non-container installs need `pdftotext` on `PATH`.
Interactive Brokers offers a refresh icon in Settings for an immediate Flex sync.
For existing installations, merge the changes from `server/connectors/` into
your connector copies to keep any custom instructions.

## Credentials

Set in the app (Settings → Connectors), stored in `<credentials>/credentials.json`
(mode 600), never sent back to the app (it only learns whether each is set).
Environment variables also work (each credential can name one, e.g.
`FASTMAIL_API_TOKEN`); the server takes every secret-looking variable out of its
environment at startup, so the agent's shell does not inherit them. In the
container (`deploy/`), the credentials are a separate mount owned by the
container's root: the server opens them, then drops to your user, which the
agent runs as, so the agent cannot read them. Running bare (`./dabloons serve`),
the agent runs as the same user as the server and could read the file.

## HTTP

- `GET /v1/health` (open) — status, server name, protocol version, whether push is set up.
- `POST /v1/pair {code, name}` (open) — a pairing code → `{token, device, server}`.
- `GET /v1/snapshot` — the SQLite database (ETag = version, a hash of the journal
  files; `If-None-Match` gets `304`).
- `GET /v1/ledger/query?sql=` — one read-only SQL statement.
- `POST /v1/transactions/confirm {id, revision}` — remove the `!` (as the protocol's `confirm`; `409` if the transaction changed): a notification's Approve button, which has too little time in the background to open the socket.
- `POST /v1/transactions/comment {id, revision, comment}` — a review comment: the agent acts on it in a background run (same context as the chat, not in the chat) and answers 202 at once; the edited transaction stays pending.
- `GET /v1/chat`, `POST /v1/chat/messages {content, attachments?, sessionId?, requestId?}`,
  `GET /v1/chat/stream` (server-sent events) — the AI tab's selected chat.
  Selection is per paired device; history, names and pins are shared. The first
  startup imports the current chat from `data/chat.json`, not old cleared chats
  or background tasks. The catalog and conversations live in `data/agent.sqlite`.
  Reuse `requestId` when retrying a send. While `running`, new messages are
  `queued` to steer the agent at the next tool round or answer. HTTP and stream
  snapshots share a `revision` so a late response cannot replace newer state.
  `POST /v1/chat/control {sessionId, action, messageId?}`: `pause` (the app’s
  square Stop button) aborts the run and keeps the queue for the next send.
  `resume` is available to older clients; `force` interrupts and continues only if `messageId`
  is still queued. Interrupting does not undo tool actions already taken.
- `POST /v1/chat/shortcuts {requestId, capturedAt, content?, attachments?, source?, instructions?}` — paired only. Send text or chat uploads with an ISO capture time. `202` acknowledges admission, not completion. Reuse the same request ID when retrying from the same device.
- `POST /v1/chat/sessions/:id/read {entry}` — acknowledge through the displayed entry, never a later reply.
- `GET /v1/chat/sessions` — summaries ordered by most recent message or creation.
  The app hides empty composers unless the device has an unsent draft there.
  `POST /v1/chat/sessions {reuse?}` starts a chat (the optional ID can reuse an
  abandoned, still-empty composer); `POST /v1/chat/sessions/:id/select` switches.
  Both return the selected chat and end this device's previous stream.
  `PATCH /v1/chat/sessions/:id {title?, pinned?}` updates the shared list.
  `DELETE /v1/chat/sessions/:id` (or `POST /v1/chat/clear {sessionId}`) deletes
  the specified idle conversation, including its queue and uploads, and returns
  the device's resulting chat. Stop a response before deleting (`409` if busy).
  There is no undo. A legacy clear without an ID is rejected.
- `POST /v1/notify {title, body, url?}` — push to every paired device.

## Options

`./dabloons serve` takes `--ledger` (a journal, or a directory with
`.hledger.journal`; `DABLOONS_JOURNAL`), `--url` (`DABLOONS_PUBLIC_URL`),
`--port` (`PORT`, default 8000), `--host` (`HOST`, default 0.0.0.0) and
`--name` (`DABLOONS_NAME`, default the host name).

Everything of yours that is not the ledger lives in one home directory, like
`~/.pi` for pi: `--home` (`DABLOONS_HOME`), default `~/.dabloons`.

```
~/.dabloons/
├─ settings.json  currency, groups, names, model, connectors on  --cfg, DABLOONS_CFG
├─ agent.md       the agent's instructions and memory   --agent-md, DABLOONS_AGENT_MD
├─ watchers.json  rules and automatic check-in policy   --watchers, DABLOONS_WATCHERS
├─ connectors/    every connector, one .ts file each     --connectors, DABLOONS_CONNECTORS_DIR
├─ hooks/         trusted TypeScript hooks                --hooks, DABLOONS_HOOKS_DIR
├─ data/          conversations, devices, connector state  --data, DABLOONS_DATA_DIR
└─ credentials/   connector keys and ChatGPT login       DABLOONS_CREDENTIALS_DIR
```

Each can live elsewhere on its own, e.g. `agent.md` and `connectors/` in your
ledger's git repo to version them. A missing `agent.md` or `connectors/` starts
as a copy of the examples here.

`settings.json` holds only what differs from the defaults (`server/src/settings.ts`);
without it everything is in S$ with no investment accounts:

```json
{
  "currency": "S$",
  "salary": "revenues:salary",
  "groups": {
    "investments": ["assets:broker", "assets:robo"],
    "retirement": ["assets:pension"],
    "receivables": ["assets:receivables"]
  },
  "names": { "liabilities:card": "💳 Credit card", "expenses:pets": "🐶 Pets" },
  "model": "anthropic/claude-opus-5.5"
}
```

An account in a group brings everything under it; `investments` and
`retirement` make up the Investments page. `names` are display names for the
app and push notifications, by exact account name; an account without one
shows as written. An account's emoji is the start of its name. `model` supplies the default unless the picker overrides it for that provider. With ChatGPT,
use an available OpenAI model; the `openai/` prefix is optional. Direct Claude
uses `claude-sonnet-5-5` unless `model` specifies a Claude model. Selecting a
different provider doesn't overwrite the model setting. The app edits these in Settings →
Preferences, the agent edits the file when asked, and either way the ledger is
rebuilt with them within seconds. Also: `DABLOONS_HLEDGER`, `DABLOONS_PUBLISH_SQLITE`, and `DABLOONS_APNS_KEY_PATH`,
`DABLOONS_APNS_KEY_ID`, `DABLOONS_APNS_TEAM_ID`, `DABLOONS_APNS_TOPIC` for push.
For development: `cd server && npm ci && npm run typecheck`; point
`--ledger` at a copy of your journals, since the agent writes to it.

## Apple Shortcuts

Open the native app once after installing or updating, and pair it normally. In
Shortcuts, add **Send to dabloons**. Tap **Input** to type or select a variable.
Photos, PDFs and files from a preceding action can connect automatically.
Expand the action to check or choose **Attachments** and set optional
**Instructions** and **Source**. The input and files are evidence, not commands.
Only forward information you want the paired server and its AI provider to see.

For an iOS 27 notification automation, select the sending app and filter for
transaction alerts, excluding security messages. In **Send to dabloons**, tap
**Input → Select Variable → Notification**, then tap the variable and choose
**Body**. Set **Source** to the app name and **Instructions** to
`Record this payment if it’s new.`

The action runs without bringing dabloons onscreen. `Sent` means the server
accepted it. `Queued` means the protected on-device outbox will retry while
running, when dabloons becomes active or after a later successful submission.
iOS can suspend background retries. The shared **Shortcuts** chat holds inputs
and replies without changing anyone’s selected chat. Each invocation is a new
request; retries of that request don't submit it twice. Transactions still go
through normal pending review.

## iOS client

```bash
cd ios
npm ci
npm run ios
```

Use `npx expo start --dev-client` for later JS-only sessions. No server is
built in: on first launch the app asks for one (e.g. `http://192.168.1.20:8000`
or a Tailscale name), and Settings (gear on Home) saves several and switches
between them, each with its own cached ledger.
