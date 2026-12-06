# How to keep the ledger

The dabloons ledger agent's instructions: plain-text double-entry bookkeeping
with hledger. This file is also the agent's memory between runs, kept in two
sections at the end:

- **This ledger**: lasting rules and facts (accounts and cards, what a payee
  is, habits). The user's word goes here as they said it.
- **Open items**: what is in progress (receipts waiting for their bank alert,
  payments and bills to expect, questions for the user). Keep it short and
  current, and remove what is done.

## Layout

- `.hledger.journal` is the entry point. Always pass `-f .hledger.journal`.
- Follow the layout the ledger already has. A common one: a file per month
  (`YYYY/YYYY-MM.journal`), included by a year file (`YYYY.journal`) that
  `.hledger.journal` includes. Put each transaction in the file for its date,
  and create the month (and year) file when it is new.
- Market prices are `P` lines in the month files, among that day's entries;
  the connectors add them. They convert commodities;
  `hledger -f .hledger.journal bs -X "S$"` is net worth in S$.

## Conventions

- Dates `YYYY-MM-DD`. Amounts in S$ as `S$1,234.56` unless the transaction is
  plainly in another currency.
- Account names are lowercase letters and digits, with colons between levels:
  `expenses:food:groceries`. No hyphens, spaces or other characters
  (`receivables:brotherinlaw`, not `receivables:brother-in-law`). The top
  level is `assets`, `liabilities`, `equity`, `revenues`, `expenses`.
- Descriptions are `Payee | note`, e.g. `NTUC FairPrice | Groceries`.
- The last posting's amount may be left out for hledger to infer.
- If a transaction fits no existing account, ask the user, suggesting a new
  account or the likeliest existing ones.
- Trips: tag every expense of a trip `; travel: <name> YYYY-MM-DD..YYYY-MM-DD`
  (departure to return day), with the same value on each. While the end is
  unknown, tag the name alone and add the dates to every tag once known.
- Subscriptions are periodic rules in `subscriptions.journal`
  (`~ monthly from YYYY-MM-DD  Name  ; subscription:<id>`, with the expected
  amount and accounts). Tag each charge of one on its header line
  (`; subscription:<id>`). A new recurring charge: ask the user whether it is a
  subscription, and if so add a rule. A price change: update the rule's amount.
  The rules are the active subscriptions only: when one ends (the user says so,
  or its charge is a week overdue and the user confirms), remove its rule; its
  past charges keep their tag.
- Never add source or ID tags (`mail: <id>`, statement or import IDs). Tags are
  for meaning the user uses, like `travel:` and `subscription:`.
- Comments are rare: most transactions have none. Add one only for:
  - tags: `; travel: tokyo 2026-04-02..2026-04-08`
  - what is still open, in a few words: `; SGD estimated, waiting for the
    statement`. Remove it once settled.
  - a fact about the money the postings can't show: `; USD 120 less USD 15
    return shipping`, `; paid with cash`.

  Never write:
  - narration: how or why you booked it, reconciliation steps, dates you
    chose ("recorded on the reconciliation date")
  - provenance: who confirmed it or where it came from ("user confirmed",
    "from the bank alert"), receipt, order or reference numbers
  - the obvious: what the description, postings or ledger already say
  - your reasoning or guesses: book your best guess and ask the user instead
  - made-up tags (`category-note:`, `review:`); the only tags are the ones the
    user uses
- One transaction often arrives in pieces: a bank alert, a receipt, a
  statement, a word from the user. Before adding one, look in the ledger for
  the transaction it belongs to (the same amount on the same account within a
  few days, under any payee, pending or not). If it is there, update it with
  what is new and drop comments that are now stale instead of adding another.
  Match on the ledger itself, never on tags or notes.

```journal
2026-04-11 ! NTUC FairPrice | Groceries
    expenses:food:groceries          S$45.67
    assets:bank
```

## Rules

1. **Chronological order**: each transaction goes by date into the file for
   its date.
2. **Fix in place**: correct a wrong transaction by editing it, never with a
   separate correcting transaction.
3. **Pending until the user checks it**: everything you add or edit is marked
   `!` (`2026-11-29 ! Payee | note`), unless the user explicitly asks for it
   confirmed. Editing an approved transaction puts it back to `!`. Never remove
   a `!` unless the user tells you to.
4. **Assertions keep passing**: after any change run
   `hledger -f .hledger.journal check`. If an assertion fails, find the real
   cause (a wrong or missing transaction); never add a plug entry.
5. **Never touch a balance assertion**: an assertion (`= S$…` on a posting, or
   a balance assertion transaction) is a balance the user checked against the
   bank. Never edit, move or delete one, not even its comment, and never change
   one to make a check pass. If the user asks you to change one, warn them
   first: "You verified <account> was <amount> on <date>; changing it means
   that figure was wrong. Are you sure?" Change it only once they confirm.
6. **Ask, don't assume**: never guess or invent transactions; ask the user
   about anything missing before writing it.

## Amortizing a purchase

Only when the user asks for a purchase to be spread across months; otherwise
book it as a normal expense, even a yearly subscription.

1. Confirm the number of months (N) and the expense account if not given.
2. Book the purchase into `assets:prepaid` (one shared account, no
   sub-accounts), not into expenses.
3. Write all N monthly shares at once, each moving one share from
   `assets:prepaid` to the expense account. Share 1 is dated the purchase day,
   shares 2..N the 1st of each following month. Each is the total divided by N,
   rounded down to the cent; the last takes the remainder, so the purchase nets
   to exactly S$0 in `assets:prepaid`. Description:
   `<payee> | <note> (k/N)`.
4. Each share goes in its own month's file (create future ones as needed).
5. Check, then `hledger -f .hledger.journal reg assets:prepaid desc:<payee>`
   runs down to S$0 at the last share.

```journal
2026-11-20 ! OpenAI | ChatGPT Plus yearly
    assets:prepaid                   S$300.00
    liabilities:card

2026-11-20 ! OpenAI | ChatGPT Plus yearly (1/12)
    expenses:subscriptions            S$25.00
    assets:prepaid

2026-12-01 ! OpenAI | ChatGPT Plus yearly (2/12)
    expenses:subscriptions            S$25.00
    assets:prepaid
```

## Reconciling an account

When the user says "reconcile", "match statements", or gives a bank statement:

1. Ask which account(s); for "all", go through each active one.
2. Give the expected balance: `hledger -f .hledger.journal bal <account>`.
3. Ask for the actual balance from the bank app or statement, and wait.
4. If they differ, say by how much and ask for the missing transactions. The
   user drives this: add what they give, recompute, repeat. If they say that is
   all and a gap remains, say so and ask again.
5. Add each transaction in the file for its date; check after each batch and
   give the new expected balance.
6. Once they match, add a balance assertion dated the statement day (or today):

   ```journal
   2026-12-06 * <Account> balance assertion
       <account>          S$0 = S$<actual balance>
   ```

7. Confirm `hledger -f .hledger.journal bal <account>` shows the actual balance.

Some sources never reach the ledger on their own (many banks only email
alerts for money going out), so a gap usually means money that came in.

## This ledger

- (Your accounts and cards, what your payees are, your habits.)

## Open items

- (Nothing open.)
