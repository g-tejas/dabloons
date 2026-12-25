# dabloons

An iOS app for an [hledger](https://hledger.org) ledger, and the server behind
it: an AI agent keeps the ledger, fed by connectors (email, your broker, ...),
and you confirm what it books on your phone.

## Setup

Needs Node.js 26+ and hledger 1.52+.

```bash
git clone https://github.com/g-tejas/dabloons && cd dabloons
./dabloons init ~/ledger      # only if you have no ledger yet
./dabloons serve --ledger ~/ledger --url https://my-server.example.ts.net:8000 --port 8000
```

`serve` installs what it needs on first run, starts the server, and prints a QR
code with a one-time pairing code. Scan it with the iPhone camera (or enter the
URL and code in the app). Then, in the app, Settings → Connectors: set the AI
agent's OpenRouter key and the connectors you want (Fastmail, Interactive
Brokers, ...). `--url` is the address your phone reaches the server at; a
Tailscale name works well (`tailscale serve` gives it HTTPS).

The journal files are the only source of truth, and this server is the only
thing that writes them. It does five things:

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
   agent (GPT-6.1 Terra through OpenRouter by default; settings `model`) with a full shell in the ledger
   directory. It edits the journals directly; transactions it adds or edits land as
   pending (`!`) until you confirm them in the app. The app's AI tab is one chat with it.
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
| server → app | `connectors` | the AI agent's settings, then every connector: status and credential fields (`set`, and the value of non-secret ones) |
| server → app | `ack` / `error` | `{}` / `{code, message}` (`not_found`, `conflict`, `invalid`, `unavailable`, `unknown_type`) |
| app → server | `hello` | `{app, protocol, push?: {token, environment}}`: the APNs token |
| app → server | `confirm` | `{id, revision}`: remove the `!` (`conflict` if the transaction changed) |
| app → server | `connector.configure` | `{name, values}`: set credentials (`""` removes one), which turns the connector on; `name` `agent` for the agent's key |
| app → server | `connector.switch` | `{name, on}`: turn a connector on or off (settings `connectors`) |

Every change goes to every connected device. The app keeps confirms until they
are answered and sends them again after a reconnect.

## Hooks

Place trusted `.ts` modules in `~/.dabloons/hooks/` (`--hooks DIR` or
`DABLOONS_HOOKS_DIR`). No hooks ship with dabloons. They run **inside the
server with its full privileges**. Keep this directory operator-controlled,
preferably mounted read-only. Files starting with `.` or `_` and `.d.ts`
files are ignored. Top-level modules reload when their content changes.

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
- `GET /v1/chat`, `POST /v1/chat/messages {content}`, `GET /v1/chat/stream`
  (server-sent events) — the AI tab: one persistent chat with the agent
  (its conversation ID in `data/chat.json`; pi-durable compacts it as it grows).
  `POST /v1/chat/clear` starts an empty conversation; `POST /v1/chat/undo-clear`
  goes back to the previous one. Chat stays on HTTP: pi-durable already keeps
  and streams it.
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
├─ connectors/    every connector, one .ts file each     --connectors, DABLOONS_CONNECTORS_DIR
├─ hooks/         trusted TypeScript hooks                --hooks, DABLOONS_HOOKS_DIR
├─ data/          conversations, devices, connector state  --data, DABLOONS_DATA_DIR
└─ credentials/   keys set in the app                    DABLOONS_CREDENTIALS_DIR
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
shows as written. An account's emoji is the start of its name. `model` is the agent's OpenRouter model ID, used from its next
request. The app edits these in Settings →
Preferences, the agent edits the file when asked, and either way the ledger is
rebuilt with them within seconds. Also: `DABLOONS_HLEDGER`, `DABLOONS_PUBLISH_SQLITE`, and `DABLOONS_APNS_KEY_PATH`,
`DABLOONS_APNS_KEY_ID`, `DABLOONS_APNS_TEAM_ID`, `DABLOONS_APNS_TOPIC` for push.
For development: `cd server && npm ci && npm run typecheck`; point
`--ledger` at a copy of your journals, since the agent writes to it.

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
