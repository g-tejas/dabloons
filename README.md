# dabloons

**Your bank already tells you what you spent. Let dabloons log it.**

[![Open in TestFlight](https://img.shields.io/badge/Open_in_TestFlight-007AFF?logo=apple&logoColor=white)](https://testflight.apple.com/v1/app/6842240789) · [Setup](#setup) · [Release notes](https://github.com/g-tejas/dabloons/releases)

Track spending hands-free on iPhone. Set up your alerts once and dabloons uses AI
to record and categorize payments as they come in. You don't have to enter each
purchase or give dabloons your bank password.

## What can I track?

- **DBS PayLah!** — Turn payment notifications into transactions with [Apple Shortcuts](#paylah-with-apple-shortcuts), even when dabloons is closed.
- **UOB, OCBC, DBS and other banks** — If your bank emails you transaction alerts, dabloons can read them through Fastmail or [Gmail](server/connectors/README.md#gmail-bank-alerts). No bank-specific integration needed.
- **Receipts and refunds** — Fastmail lets dabloons match receipts and refunds to the original purchase, so you can see what you bought and what you got back.
- **Interactive Brokers** — Track trades, dividends, fees and transfers from your daily Flex report.

New transactions count toward your budget right away. Review them when you have
time, tell the agent what to correct, or ask **“Why did I spend more this month?”**

<p align="center">
  <img src="docs/screenshots/home.gif" width="30%" alt="Scrubbing the Home chart to compare daily spending with the budget">
  &nbsp;
  <img src="docs/screenshots/transactions.gif" width="30%" alt="Pinching into November, swiping to December, opening a day and pinching back out to the year">
  &nbsp;
  <img src="docs/screenshots/explore.gif" width="30%" alt="Selecting July through November in Explore and tapping Food, then Dining, to see spending by restaurant">
  <br>
  <em>Scrub the chart, pinch to zoom the calendar, or select a range of months.</em>
</p>

<p align="center">
  <img src="docs/screenshots/review.gif" width="30%" alt="Swiping right to approve groceries, then asking the agent to rename a purchase to Team breakfast and reviewing the correction">
  &nbsp;
  <img src="docs/screenshots/ai.gif" width="30%" alt="Asking the agent to show this month’s spending and getting a budget summary and category chart">
  &nbsp;
  <img src="docs/screenshots/accounts.gif" width="30%" alt="Scrubbing net worth, expanding a portfolio and comparing one-year returns across three funds">
  <br>
  <em>Approve or correct a transaction, ask about spending, and compare investment returns.</em>
</p>

Recorded with sample data and scripted AI responses.

<details>
<summary>Still screenshots and an interactive AI reply</summary>

<p align="center">
  <img src="docs/screenshots/home.png" width="30%" alt="Home shows monthly spending, budget pace and transactions awaiting review">
  &nbsp;
  <img src="docs/screenshots/expenses.png" width="30%" alt="Explore breaks down expenses by category and compares months">
  &nbsp;
  <img src="docs/screenshots/ai.png" width="30%" alt="An interactive AI reply lets you adjust a payment plan and see the monthly cost">
  <br>
  <em>Home, Explore and AI chat with sample data.</em>
</p>
</details>

## PayLah! with Apple Shortcuts

On iOS 27, create a **Notification** automation for **DBS PayLah!** and add
**Send to dabloons**. Choose **Notification → Body** as the input and set
**Source** to `PayLah`. Use **Add Filter** to forward only payment alerts,
never login codes or security messages.

<p align="center">
  <img src="docs/screenshots/paylah.png" width="360" alt="Apple Shortcuts automation that sends a DBS PayLah! notification to dabloons">
</p>

For example, if a friend sends you S$12 for lunch, the automation passes the
alert to dabloons. You can tell the agent once which account PayLah uses and
how to categorize reimbursements.

## Setup

dabloons needs an iPhone and a server you run yourself. Your ledger is a set of
plain-text [hledger](https://hledger.org) files. The agent can run shell commands
as the server user, so start with a copy of your ledger. See the [deployment guide](deploy/README.md)
for isolated credentials, HTTPS and push notifications.

Install **Node.js 26+** and **hledger 1.52+** on the server, then run:

```bash
git clone https://github.com/g-tejas/dabloons && cd dabloons
./dabloons init ~/ledger        # skip if you already have a journal
./dabloons serve --ledger ~/ledger --url https://ledger.example.com
```

Replace the URL with the address your phone can reach. The server listens on
port 8000 by default. Configure HTTPS separately; `--url` only sets the address in the QR code.

1. **Pair your iPhone** by scanning the QR code with the Camera app.
2. **Set your currency and accounts** in Settings → Preferences.
3. **Choose your AI** in Settings → Connectors → AI agent. For ChatGPT, run `./dabloons login` on the server and restart it. Claude and OpenRouter use API keys.
4. **Connect your sources** in Settings → Connectors. Only connect inboxes and alerts you're comfortable sharing with your AI provider.

Ask the agent to set a budget or teach it your usual categories. For more, see
[custom connectors](server/connectors/README.md) or run `./dabloons help`.
