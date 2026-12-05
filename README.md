# dabloons

An iOS app for the hledger ledger in this repository, and the one Node service
behind it.

The journal files in the money checkout are the only source of truth, and this
service is the only thing that writes them. It does five things:

1. **Serves the ledger.** It builds `finance.sqlite` from the journals in memory
   whenever a file changes; the app downloads it and queries it on the phone,
   and Grafana (`../dashboard`) reads the same database from disk.
2. **Speaks the dabloons protocol** with every paired device: one WebSocket each,
   JSON messages both ways (below). Devices pair with a one-time code.
3. **Hosts the ledger agent.** A [pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable)
   agent (Claude Opus 5.5 through OpenRouter) with a full shell in the checkout, inside
   the container. It edits the journals directly; transactions it adds or edits land as
   pending (`!`). The app's AI tab is one chat with it. Conversations are
   durable: a run survives a restart or a dropped request.
4. **Runs the connectors** (`server/src/connectors/`): each fetches what is new
   from one source and the agent books it as pending transactions.
   - **Fastmail**: new mail via JMAP `Email/changes`, pushed by Fastmail within
     seconds (everything but trash, spam, drafts and sent; no sender list). Bank
     and card alerts become pending transactions (after the agent checks the
     ledger does not already have them); a receipt or invoice with no alert yet
     waits in the agent's notes (`data/connectors/fastmail/notes.md`) until one
     matches, and is booked from the receipt after 3 days if it never does. A
     later email about a transaction already in the ledger updates it and marks
     it pending again.
   - **Interactive Brokers**: the Activity Flex report every 6 hours; new rows
     (trades, dividends, tax, fees, interest, transfers) go to the agent as IBKR
     wrote them. The chat agent can also fetch the report (`ibkr_flex_report`).
5. **Sends push notifications.** "Ready for review" when pending transactions
   appear, and anything the agent or a caller sends with `/v1/notify`.

The service never touches git: `../ops/ledger-sync` (a systemd timer on the
host) commits journal changes every minute and pushes them to GitHub.

## Layout

- `server/` — the service (TypeScript, run directly by Node 26).
  - `src/ledger/build.ts` — journal → SQLite (`SQLITE_SCHEMA` documents the tables).
  - `src/ledger/ledger.ts` — the cached build, rebuilt when a journal file changes.
  - `src/protocol.ts` — the dabloons protocol (the full message list is at its top).
  - `src/devices.ts`, `src/cli.ts` — pairing, device tokens, the `dabloons` CLI.
  - `src/connectors/` — the connector framework (`connector.ts`) and the sources.
  - `src/agent.ts` — the agent: tools, prompt, the chat, background tasks.
  - `src/pending.ts` — the pending transactions as the app shows them.
  - `src/journal.ts` — edits without AI (confirming a pending transaction).
  - `src/push.ts` — APNs.
  - `src/main.ts` — HTTP routes, auth, startup.
- `ios/` — the Expo/React Native app.
- `deploy/` — a rootless Podman quadlet and the `dabloons` CLI wrapper for it (see `deploy/README.md`).

## Pairing

`dabloons pair` (with the quadlet: `deploy/dabloons`, which runs the CLI in the container)
prints a QR code holding `dabloons://pair?url=<DABLOONS_PUBLIC_URL>&code=<code>`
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
| server → app | `sources` | per connector: `{name, label, ok, lastSync, error, queued, running}` |
| server → app | `ack` / `error` | `{}` / `{code, message}` (`not_found`, `conflict`, `invalid`, `unavailable`, `unknown_type`) |
| app → server | `hello` | `{app, protocol, push?: {token, environment}}`: the APNs token |
| app → server | `confirm` | `{id, revision}`: remove the `!` (`conflict` if the transaction changed) |

Every change goes to every connected device. The app keeps confirms until they
are answered and sends them again after a reconnect.

## Connectors

A connector (`server/src/connectors/connector.ts`) only knows its source; the
host does the rest the same way for all of them: when to look (`everyMinutes`,
a `watch` push), the cursor and a queue on disk, dropping repeats (`key`) and
noise (`filter`), one durable agent run per batch (`instructions`, `context`,
`render`, the agent's `notes` between runs), retries, the `beforeRun`/`afterRun`
hooks, and status for the app. A connector can also give the agent tools and a
prompt section in every conversation (`agent`), or a whole pi-durable extension.
To add a source: write a `Connector` in that directory, list it in
`connectors/index.ts`, and put its keys in the environment (one without them
stays off). State: `data/connectors/<name>/`.

## HTTP

- `GET /v1/health` (open) — status, server name, protocol version, whether push is set up.
- `POST /v1/pair {code, name}` (open) — a pairing code → `{token, device, server}`.
- `GET /v1/snapshot` — the SQLite database (ETag = version, a hash of the journal
  files; `If-None-Match` gets `304`).
- `GET /v1/ledger/query?sql=` — one read-only SQL statement.
- `POST /v1/transactions/comment {id, revision, comment}` — a review comment: the agent acts on it in a background run (same context as the chat, not in the chat) and answers 202 at once; the edited transaction stays pending.
- `GET /v1/chat`, `POST /v1/chat/messages {content}`, `GET /v1/chat/stream`
  (server-sent events) — the AI tab: one persistent chat with the agent
  (its conversation ID in `data/chat.json`; pi-durable compacts it as it grows).
  `POST /v1/chat/clear` starts an empty conversation; `POST /v1/chat/undo-clear`
  goes back to the previous one. Chat stays on HTTP: pi-durable already keeps
  and streams it.
- `POST /v1/notify {title, body, url?}` — push to every paired device.

## Run locally

Node 26 and hledger 1.52+ are required.

```bash
cd server
npm ci
DABLOONS_JOURNAL=/path/to/a/copy/of/.hledger.journal \
DABLOONS_HLEDGER=$(command -v hledger) \
OPENROUTER_API_KEY=... \
npm run dev
npm run typecheck
```

Settings: `DABLOONS_JOURNAL`, `DABLOONS_HLEDGER`, `DABLOONS_DATA_DIR` (agent
conversations, the chat's ID, devices, connector state), `DABLOONS_PUBLISH_SQLITE` (where Grafana
reads each build), `DABLOONS_PUBLIC_URL` (the URL phones reach the server at, for
the pairing QR code), `DABLOONS_NAME` (shown in the app; default the host name),
`DABLOONS_AGENT_MODEL` (an OpenRouter model ID, default `anthropic/claude-opus-5.5`),
`OPENROUTER_API_KEY`, `FASTMAIL_API_TOKEN` (read-only; turns on the Fastmail
connector), `DABLOONS_MAIL_SINCE` (an ISO time: where the very first mail fetch
starts, default now), `IBKR_FLEX_TOKEN` and `IBKR_FLEX_QUERY_ID` (turn on the IBKR
connector), and the `DABLOONS_APNS_*` push settings. Point local runs at a copy of the
journals: the agent writes to whatever `DABLOONS_JOURNAL` names.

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
