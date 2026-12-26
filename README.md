# dabloons

[![Open in TestFlight](https://img.shields.io/badge/Open_in_TestFlight-007AFF?logo=apple&logoColor=white)](https://testflight.apple.com/v1/app/6842240789) · [Release notes](https://github.com/g-tejas/dabloons/releases)

dabloons is an iPhone app and self-hosted server for [hledger](https://hledger.org).
An AI agent records transactions from email, broker reports and Apple Shortcuts.
You review them on your phone, track spending against a budget and ask questions
about your finances.

<p align="center">
  <img src="docs/screenshots/home.png" width="30%" alt="Home shows monthly spending, budget pace and transactions awaiting review">
  &nbsp;
  <img src="docs/screenshots/expenses.png" width="30%" alt="Explore breaks down expenses by category and compares months">
  &nbsp;
  <img src="docs/screenshots/ai.png" width="30%" alt="An interactive AI reply lets you adjust a payment plan and see the monthly cost">
  <br>
  <em>Home, Explore and AI chat with sample data.</em>
</p>

## How it works

Your plain-text journals are the source of truth. The server validates them with
hledger and sends a SQLite snapshot to each paired phone. If validation fails,
the app keeps the last working snapshot and shows the error.

The agent writes transactions to the journal as **pending** (`!`). They already
count toward spending. In **Review**, confirm a transaction to remove the `!`,
or leave a comment asking the agent to correct it.

## Setup

Install **Node.js 26+** and **hledger 1.52+** on the server. The agent can run
shell commands as the server user, so start with a copy of your journal. For a
long-running server, the [Podman guide](deploy/README.md) covers credential
isolation, private HTTPS and optional push notifications.

```bash
git clone https://github.com/g-tejas/dabloons && cd dabloons
./dabloons init ~/ledger        # skip if you already have a journal
./dabloons serve --ledger ~/ledger --url https://ledger.example.com
```

`--ledger` accepts a journal file or a directory containing `.hledger.journal`.
The server listens on port 8000 by default. Replace `--url` with an address your
phone can reach. It tells the phone where to connect; it doesn't set up HTTPS.

1. **Pair your iPhone.** Scan the QR code from `serve` with the Camera app.
   For another phone or an expired code, run `./dabloons pair --url https://ledger.example.com`.
2. **Set your currency and accounts** in **Settings → Preferences**.
3. **Choose a provider and model** in **Settings → Connectors → AI agent**.
   For ChatGPT, run `./dabloons login` on the server and restart it. Claude and
   OpenRouter use API keys. The selection applies to all devices and background jobs.
4. **Connect your sources** in **Settings → Connectors**. Fastmail, Interactive
   Brokers and Yahoo Finance are included. For Fastmail PDF receipts, install
   `pdftotext` on the server.

## Customize your ledger

The server keeps settings, credentials and chat history in `~/.dabloons/`
(override with `--home`). Keep this directory private. Edit `agent.md` there
or in the app to teach the agent your accounts, payees and booking rules.

For a **spending budget**, ask the agent to set a target or include `budgets.journal`
in your main journal with a rule like this in your home currency:

```hledger
~ monthly from 2027-01-01  Budget
    (expenses)    S$3,000.00
```

## Optional features

- **Shortcuts:** Add **Send to dabloons** to pass text, photos or PDFs to the agent.
  For iOS 27 notification automations, select **Notification → Body** as input.
  Filter out security alerts and codes before forwarding anything.
- **Check-ins:** Run `./dabloons watchers init`, review `watchers.json` and set
  `policy.enabled` to `true`. AI check-ins can incur provider charges.
- **Safeguards:** Add `--hooks ./server/hooks` to `serve` to enforce pending status
  on agent edits and require approval for changes to existing balance assertions.
  Only load trusted hooks; they run with the server's privileges.

## Development

- [Server](server/): `cd server && npm ci && npm run typecheck`. Run `./dabloons help`
  from the repo root for CLI commands, including ledger checks and device management.
- [iOS](ios/): On a Mac with Xcode, run `cd ios && npm ci && npm run ios`.
  Use an Expo development build, not Expo Go.
- [Custom connectors](server/connectors/README.md): The server copies bundled
  connectors to `~/.dabloons/connectors/` on first start. Updates leave your copies alone.
