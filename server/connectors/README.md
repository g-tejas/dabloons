# Connectors

A connector is one `.ts` file in the connectors directory
(`~/.dabloons/connectors/` unless the server was given another): a source of
outside data (email, a brokerage, a bank's API, ...) whose new items the ledger
agent turns into pending (`!`) transactions. The file name is the connector's
name (`fastmail.ts` → `fastmail`). Files starting with `_` or `.` are ignored.
The files next to this guide are the ones that come with dabloons; the first
start copies them into the connectors directory, and from then on those copies
are the user's like any other.

The server loads every file at startup and again as soon as one is saved. It
appears in the app under Settings → Connectors with an on/off switch and a
field for each credential it declares. A new connector starts off: it runs
once the user turns it on (saving a credential in the app does that; the list
is `connectors` in the settings file) and every required credential is set. `fastmail.ts` (push + polling) and
`ibkr.ts` (a daily report, agent tools, prices) are complete examples, and
`yahoo.ts` is one that needs no agent at all: it only writes prices into the ledger
(`appendPrices` from `dabloons/connector`) and returns no items.

## The shape

```ts
import type { Connector } from "dabloons/connector";

type Config = { token: string };
type Cursor = { since: string };
type Item = { id: string; date: string; text: string };

const example: Connector<Item, Cursor, Config> = {
  label: "Example Bank",
  description: "One line: what it reads and what becomes of it.",

  // What the user sets in the app. Never put keys in this file.
  credentials: [
    { key: "token", label: "API token", secret: true, help: "Where to get it." },
  ],
  configure: (values) => ({ token: values.token! }),

  everyMinutes: 60, // and/or watch(config, wake, ctx) for push

  // Everything new since `cursor` (undefined the first time), oldest first.
  async fetch(config, cursor, ctx) {
    const since = cursor?.since ?? new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
    const response = await fetch(`https://api.example.com/transactions?since=${since}`, {
      headers: { authorization: `Bearer ${config.token}` },
    });
    if (!response.ok) throw new Error(`Example API: HTTP ${response.status}`);
    const rows = (await response.json()) as Item[];
    return { items: rows, cursor: { since: new Date().toISOString().slice(0, 10) } };
  },
  key: (item) => item.id, // stable: repeats are dropped
  render: (item) => `<transaction date="${item.date}">${item.text}</transaction>`,
  instructions: () => `New transactions from Example Bank. This is an automatic run, not a chat: nobody reads your reply, so act on your own, following your instructions (everything you add or edit is pending \`!\`). ... End with one line per transaction you added or changed, or "Nothing to record."`,
};

export default example;
```

## Everything a connector can define

| Member | |
|---|---|
| `label`, `description` | Shown in the app. |
| `credentials` | `[{ key, label, secret?, optional?, help?, env? }]`. Secret ones are write-only in the app. `env` names an environment variable that also provides it. |
| `configure(values)` | Credential values → the config the other hooks get (default: the values). |
| `everyMinutes` | Poll interval. It also runs at startup. |
| `manualRefresh` | Set `true` to show a refresh icon in Settings while enabled. Runs the same sync without restarting the connector or resetting the timer. |
| `watch(config, wake, ctx)` | Push from the source: call `wake()` on news; return a stop function. |
| `fetch(config, cursor, ctx)` | `{ items, cursor }`: new items, oldest first, and the cursor after them. Items must be JSON (they wait on disk). Throw on errors; the app shows the message. |
| `key(item)` | A stable ID; seen keys are dropped. |
| `filter(item, ctx)` | `false`: the agent never sees it (it still counts as seen). |
| `instructions(ctx)` | The head of every agent task: what to do with the items. |
| `render(item, ctx)` | One item as the agent reads it. Keep it compact; raw source data is fine. |
| `context(config, items, ctx)` | Extra text for a task (current balances, ...). |
| `batch` | Items per agent run (default 30). |
| `beforeRun`, `afterRun` | Hooks around each run. |
| `agent(config)` | `{ tools?, prompt?, extension? }`: tools and a prompt line for every conversation, the chat included (e.g. "look up X in the source"), or a whole pi-durable extension. |

`ctx` has `dir` (the connector's own data directory), `ledger`,
`notify(message)`, `log.info/warn`, and `lastSync`.

## Rules

- Node built-ins and `fetch` only; the server's own packages
  (`@earendil-works/pi-durable`, `@earendil-works/pi-schema`) for agent tools.
  No new npm packages. Bare imports resolve from the server wherever the file is,
  and `dabloons/connector` gives the types.
- Read-only towards the source: fetch and read, never change anything there.
- The first fetch (`cursor` undefined) should not pass on years of history:
  start from a recent date, or mark older items with a flag and drop them in
  `filter` (see `ibkr.ts`).
- Instructions follow the pattern of the existing ones: automatic run, follow your
  instructions, check the journal before adding, everything pending, `hledger
  check`, notify only when the user must act, end with a short reply.
- After writing or changing one, run `connector_test` (it fetches and renders
  without saving or booking anything) and `connectors_status`.

## Gmail bank alerts

On an existing server, copy `server/connectors/gmail-oauth.ts` into the server's
connector directory (default `~/.dabloons/connectors`). It is included among
the default connector files for fresh setups. Open **Settings → Connectors →
Gmail bank alerts (Google sign-in)** in your current app.

Enable the [Gmail API](https://developers.google.com/workspace/gmail/api/quickstart/python)
in a Google Cloud project and create a **Desktop app** OAuth client. Download
its JSON and run `python server/connectors/authorize-gmail.py PATH_TO_CLIENT_JSON`
on the computer where you will sign in. Select the dedicated alerts inbox and
enter the three values printed by the helper in that connector's settings.
Keep the JSON and refresh token private.

For another Gmail account, create a second file such as `gmail-second.ts`
next to the installed connector. Use the actual filename of your first Gmail
connector in the import.

```ts
import gmail from "./gmail-oauth.ts";

export default { ...gmail, label: "Gmail bank alerts (second account)" };
```

The server loads the new file automatically and sends the new connector to
paired apps. Each filename has separate credentials and sync history.
Authorize the second inbox and enter its values in the new connector.

The connector checks for new inbox messages every 15 minutes. The first
successful check records where to begin. Send a test alert after it says
**Checked**. Gmail access is read-only. New message text is sent to your
configured AI provider for processing, so use a dedicated inbox for alerts.
