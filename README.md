# <img src="docs/icon.png" width="44" height="44" align="middle" alt=""> Penny

Penny is an iPhone app that tracks your spending from bank alerts. Once you
set it up, AI reads each alert, records the payment and picks a category.
You don’t have to enter purchases by hand or share your bank password.

[![Open in TestFlight](https://img.shields.io/badge/Open_in_TestFlight-007AFF?logo=apple&logoColor=white)](https://testflight.apple.com/v1/app/6842240789) · [Setup](#setup) · [Release notes](https://github.com/g-tejas/dabloons/releases)

## What can I track?

- **Bank and card payments.** If your bank sends email alerts, you can use Fastmail or [Gmail](server/connectors/README.md#gmail-bank-alerts) to track them. This works with UOB, OCBC, DBS and other banks.
- **DBS PayLah!** [Apple Shortcuts](#paylah-with-apple-shortcuts) can send payment alerts to Penny even when the app is closed.
- **Receipts and refunds.** With Fastmail, Penny can match a receipt or refund to the original charge.
- **Investments.** Penny reads your daily Interactive Brokers Flex report to track trades, dividends, fees and transfers.

Payments count toward your budget as soon as they’re recorded. You can review
them later. If something looks wrong, leave a note. The agent makes the change
and puts the transaction back in your review queue.

In chat, you can set a budget, tell the agent how to group expenses or ask
“Why did I spend more this month?”

<p align="center">
  <img src="docs/screenshots/home.gif" width="30%" alt="Drag across the chart to see how much you’d spent by each day of the month.">
  &nbsp;
  <img src="docs/screenshots/transactions.gif" width="30%" alt="Pinch to zoom from a year to a day. Swipe to change months.">
  &nbsp;
  <img src="docs/screenshots/explore.gif" width="30%" alt="Select July through November, then tap Food and Dining to see spending by restaurant.">
</p>

<p align="center">
  <img src="docs/screenshots/review.gif" width="30%" alt="Swipe right to approve groceries. Ask the agent to rename another purchase to Team breakfast.">
  &nbsp;
  <img src="docs/screenshots/ai.gif" width="30%" alt="The agent answers Show my spending with a chart and the amount left in the budget.">
  &nbsp;
  <img src="docs/screenshots/accounts.gif" width="30%" alt="Check net worth over time and compare returns on three funds.">
</p>

These demos use sample data and scripted AI replies. They show the previous design.

<details>
<summary>Screenshots</summary>

<p align="center">
  <img src="docs/screenshots/home.png" width="30%" alt="Monthly spending, budget and payments waiting for review">
  &nbsp;
  <img src="docs/screenshots/expenses.png" width="30%" alt="Spending by category and month">
  &nbsp;
  <img src="docs/screenshots/ai.png" width="30%" alt="A slider in chat shows how the monthly payment changes with the length of a payment plan.">
</p>
</details>

## Ask Penny with Siri

After pairing and configuring the AI agent, say **“Siri, ask Penny”**. When prompted, ask a question like “How much did I spend on food this month?” You can also use the **Ask Penny** action in Shortcuts with typed or dictated text. It requires local device authentication. Siri may speak the answer aloud.

Each invocation starts a separate, read-only **Siri · …** chat without switching your current chat. It uses your configured AI provider and can query the ledger, but cannot make changes. For edits, use a regular AI chat. If the answer takes more than seven seconds, look in the AI tab’s chat history. With push enabled, a delayed unread reply gets a notification without financial details. This requires the server with `POST /v1/chat/ask` and a new native build.

## PayLah! with Apple Shortcuts

Say a friend sends you S$12 for lunch. Your iPhone can forward the PayLah!
alert to Penny automatically. Tell the agent which account you use for PayLah!
and how to handle repayments. For example, “When friends pay me back for lunch,
subtract it from what I spent on food.”

On iOS 27, open Shortcuts and set this up once:

1. Create a **Notification** automation for **DBS PayLah!**
2. Tap **Add Filter** to send only payment alerts. Exclude login codes and security messages.
3. Add **Send to Penny**. Set **Input** to **Notification → Body** and **Source** to `PayLah`.

<p align="center">
  <img src="docs/screenshots/paylah.png" width="360" alt="Shortcuts notification trigger for DBS PayLah!">
</p>

## Setup

You’ll need an iPhone and a Penny server you run yourself. The server stores your
ledger in plain text files that [hledger](https://hledger.org) can read.

The agent can edit your files and run commands as the server user. If you
already have a ledger, start with a copy. The [deployment guide](deploy/README.md)
explains how to keep keys out of the agent’s reach and set up HTTPS and push notifications.

Install **Node.js 26 or later** and **hledger 1.52 or later** on the server.
Replace `https://ledger.example.com` with an address your phone can reach.

```bash
git clone https://github.com/g-tejas/dabloons && cd dabloons
./penny init ~/ledger        # skip if you already have a journal
./penny serve --ledger ~/ledger --url https://ledger.example.com
```

Upgrading? The original `./dabloons` command is still supported. Both commands
use the same `~/.dabloons` home, credentials and paired devices.

The server listens on port 8000 by default. `--url` puts the address in the QR
code. It doesn’t set up HTTPS.

1. Scan the QR code with your iPhone camera to pair the app.
2. Set your currency and accounts in **Settings → Preferences**.
3. Pick an AI provider in **Settings → Connectors → AI agent**. For ChatGPT, run `./penny login` on the server and restart the service. Claude and OpenRouter use API keys.
4. In **Settings → Connectors**, choose which accounts to connect. Only share inboxes and alerts you’re comfortable sending to your AI provider.

Run `./penny help` to see the available commands. To add another source, see
[how to write a connector](server/connectors/README.md).
