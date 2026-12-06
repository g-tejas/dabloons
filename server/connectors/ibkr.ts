/**
 * Interactive Brokers: the Activity Flex report, for the agent to book trades,
 * dividends, withholding tax, fees, interest and transfers.
 *
 * The Flex query (set up in IBKR's Client Portal) covers a fixed period, so
 * every fetch returns rows already seen; the host drops those by key. Rows go
 * to the agent as IBKR wrote them (one XML element each): no IBKR parsing here
 * beyond splitting the report into rows. The first fetch only passes on the
 * last 7 days (the agent checks the journal for those), so a year of history is
 * not booked twice.
 *
 * The agent also gets `ibkr_flex_report` for looking things up in the chat.
 *
 * Prices: with Prior Period Positions in the query (Date, Symbol, Asset Class,
 * Currency, Price, FX Rate To Base), every fetch also appends IBKR's closing
 * prices to the ledger's price files, without the agent: `P` lines for each
 * holding to prices-<symbol>.journal, and the currency's rate to the home
 * currency to prices-<currency>-*.journal (e.g. prices-usd-sgd.journal). Only
 * files that exist are written (the journal must include them), and only days
 * after the last one already there.
 *
 * Needs a Flex Web Service token and an Activity Flex query ID (Client Portal
 * → Reporting → Flex Queries).
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { defineTool } from "@earendil-works/pi-durable";
import { arr, obj, opt, str } from "@earendil-works/pi-schema";

import { readSettings, type Connector, type ConnectorContext } from "dabloons/connector";

const BASE = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService";
/** Report sections whose rows are things that happened (the rest are summaries). */
const EVENTS = new Set(["Trade", "CashTransaction", "Transfer", "CorporateAction"]);
/** Current state, given to the agent for checking balances. */
const CURRENT = new Set(["OpenPosition", "CashReportCurrency"]);
const FIRST_RUN_DAYS = 7;

type Config = { token: string; queryId: string };
type Cursor = { since: string };

export type IbkrRow = {
  type: string;
  /** The row's date (YYYY-MM-DD), from its trade, report or settle date. */
  date: string;
  /** The element as IBKR wrote it, without empty attributes. */
  xml: string;
  /** Set on the first fetch for rows before its window: marked seen, not sent. */
  old?: boolean;
  key: string;
};

/** Request a Flex report and wait for it (IBKR generates it in a few seconds). */
async function flexReport(config: Config, range?: { from?: string; to?: string }): Promise<string> {
  const params = new URLSearchParams({ t: config.token, q: config.queryId, v: "3" });
  if (range?.from) params.set("fd", range.from.replaceAll("-", ""));
  if (range?.to) params.set("td", range.to.replaceAll("-", ""));
  const sent = await (await fetch(`${BASE}/SendRequest?${params}`)).text();
  const reference = /<ReferenceCode>(\d+)<\/ReferenceCode>/.exec(sent)?.[1];
  if (!reference) throw new Error(`IBKR SendRequest: ${/<ErrorMessage>(.*?)<\/ErrorMessage>/.exec(sent)?.[1] ?? sent.slice(0, 200)}`);
  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, attempt ? 5_000 : 3_000));
    const report = await (await fetch(`${BASE}/GetStatement?${new URLSearchParams({ t: config.token, q: reference, v: "3" })}`)).text();
    if (report.includes("<FlexQueryResponse")) return report;
    const code = /<ErrorCode>(\d+)<\/ErrorCode>/.exec(report)?.[1];
    // 1019: still generating; 1018: too many requests, wait.
    if (code !== "1019" && code !== "1018") throw new Error(`IBKR GetStatement: ${/<ErrorMessage>(.*?)<\/ErrorMessage>/.exec(report)?.[1] ?? report.slice(0, 200)}`);
  }
  throw new Error("IBKR did not generate the report within 100 seconds");
}

/** Every self-closing element of the given types, as rows. */
function rows(report: string, types: Set<string>): IbkrRow[] {
  const out: IbkrRow[] = [];
  const counts = new Map<string, number>();
  for (const match of report.matchAll(/<([A-Za-z]+)\s([^<>]*?)\/>/g)) {
    const type = match[1]!;
    if (!types.has(type)) continue;
    const attrs = [...match[2]!.matchAll(/(\w+)="([^"]*)"/g)].filter(([, , value]) => value !== "");
    const get = (name: string) => attrs.find(([, key]) => key === name)?.[2];
    const raw = get("tradeDate") ?? get("reportDate") ?? get("date") ?? get("settleDate") ?? get("dateTime") ?? "";
    const date = /^\d{8}/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
    const xml = `<${type} ${attrs.map(([, key, value]) => `${key}="${value}"`).join(" ")}/>`;
    // Identical rows (two equal fills in one second) stay apart by their count.
    const digest = createHash("sha1").update(xml).digest("hex").slice(0, 16);
    const n = (counts.get(digest) ?? 0) + 1;
    counts.set(digest, n);
    out.push({ type, date, xml, key: `${digest}#${n}` });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** The last `P` date in a price file ("" if none). */
function lastPriceDate(file: string): string {
  let last = "";
  for (const match of readFileSync(file, "utf8").matchAll(/^P\s+(\d{4}-\d{2}-\d{2})/gm)) if (match[1]! > last) last = match[1]!;
  return last;
}

/** Append IBKR's daily closing prices and exchange rates to the ledger's price files. */
function writePrices(report: string, ctx: ConnectorContext): void {
  const root = ctx.ledger.root;
  const home = readSettings().currency;
  const files = readdirSync(root);
  const prices = new Map<string, { date: string; line: string }[]>();
  const add = (file: string, date: string, line: string) => {
    const list = prices.get(file) ?? [];
    if (!list.some((entry) => entry.date === date)) list.push({ date, line });
    prices.set(file, list);
  };
  for (const row of rows(report, new Set(["PriorPeriodPosition"]))) {
    const get = (name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(row.xml)?.[1];
    const [symbol, currency, price, rate] = [get("symbol"), get("currency"), get("price"), get("fxRateToBase")];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !symbol || !currency || !price) continue;
    add(`prices-${symbol.toLowerCase()}.journal`, row.date, `P ${row.date} 00:00:00 ${symbol} ${price} ${currency}`);
    const fx = files.find((name) => name.startsWith(`prices-${currency.toLowerCase()}-`) && name.endsWith(".journal"));
    if (rate && Number(rate) !== 1 && fx) add(fx, row.date, `P ${row.date} 00:00:00 ${currency} ${rate} ${home}`);
  }
  for (const [file, entries] of prices) {
    const path = join(root, file);
    if (!existsSync(path)) {
      ctx.log.warn(`no ${file} in the ledger for IBKR's prices; create it and include it in the journal to have them`);
      continue;
    }
    const last = lastPriceDate(path);
    const fresh = entries.filter((entry) => entry.date > last).sort((a, b) => a.date.localeCompare(b.date));
    if (!fresh.length) continue;
    appendFileSync(path, fresh.map((entry) => `${entry.line}\n`).join(""));
    ctx.log.info(`${file}: ${fresh.length} price(s) from IBKR, through ${fresh.at(-1)!.date}`);
  }
}

let lastReport = "";

const ibkr: Connector<IbkrRow, Cursor, Config> = {
  label: "Interactive Brokers",
  description: "The daily Activity Flex report: trades, dividends, tax, fees, interest and transfers become pending transactions.",

  credentials: [
    {
      key: "token",
      label: "Flex Web Service token",
      secret: true,
      env: "IBKR_FLEX_TOKEN",
      help: "Client Portal → Reporting → Flex Queries → Flex Web Service Configuration.",
    },
    {
      key: "queryId",
      label: "Activity Flex query ID",
      env: "IBKR_FLEX_QUERY_ID",
      help: "Client Portal → Reporting → Flex Queries: the ID of an Activity Flex query with Trades, Cash Transactions, Transfers, Corporate Actions, Open Positions and Cash Report (and Prior Period Positions for daily prices).",
    },
  ],
  configure: (values) => ({ token: values.token!, queryId: values.queryId! }),

  // IBKR updates the report once a day after the close; a few looks a day are plenty.
  everyMinutes: 6 * 60,

  async fetch(config, cursor, ctx) {
    const report = await flexReport(config);
    lastReport = report;
    try {
      writePrices(report, ctx);
    } catch (error) {
      ctx.log.warn(`prices: ${error instanceof Error ? error.message : error}`);
    }
    const since = cursor?.since ?? new Date(Date.now() - FIRST_RUN_DAYS * 86_400_000).toISOString().slice(0, 10);
    const items = rows(report, EVENTS).map((row) => (cursor || row.date >= since ? row : { ...row, old: true }));
    return { items, cursor: { since } };
  },

  key: (row) => row.key,

  filter: (row) => !row.old,

  instructions: () => IBKR_TASK,

  async context() {
    const current = rows(lastReport, CURRENT);
    return current.length
      ? `Positions and cash at IBKR now (for checking the journal's balances; not things to book):\n${current.map((row) => row.xml).join("\n")}`
      : "";
  },

  render: (row) => row.xml,

  batch: 60,

  agent: (config) => ({
    tools: [
      defineTool({
        name: "ibkr_flex_report",
        description:
          "Fetch the Interactive Brokers Activity Flex report (read-only) and return its rows as XML elements. " +
          "Optional `from`/`to` (YYYY-MM-DD, at most 365 days) and `types` (element names such as Trade, CashTransaction, Transfer, " +
          "CorporateAction, OpenPosition, CashReportCurrency, EquitySummaryByReportDateInBase). Takes 5-30 seconds.",
        parameters: obj({ from: opt(str()), to: opt(str()), types: opt(arr(str())) }),
        execute: async (args) => {
          const report = await flexReport(config, { from: args.from, to: args.to });
          const types = new Set(args.types?.length ? args.types : [...EVENTS, ...CURRENT]);
          const found = rows(report, types);
          return { output: [{ type: "text", text: found.map((row) => row.xml).join("\n").slice(0, 60_000) || "No rows." }] };
        },
      }),
    ],
    prompt:
      "- `ibkr_flex_report` fetches the user's Interactive Brokers activity (trades, dividends, withholding tax, fees, interest, transfers, positions) straight from IBKR.",
  }),
};

export default ibkr;

const IBKR_TASK = `New activity at Interactive Brokers (from its daily Flex report). This is an automatic run, not a chat: nobody reads your reply, so act on your own, following your instructions as always (everything you add or edit is pending \`!\`).

Book each row in the journal in the same style as the existing IBKR transactions (\`hledger -f .hledger.journal reg assets:ibkr | tail -40\` and \`hledger -f .hledger.journal print assets:ibkr | tail -80\`): trades into the holding's account against the cash account in its currency (the commission inside the purchase, as the existing ones do), dividends to revenues:dividends, withholding tax to expenses:taxes:withholding, fees to expenses:fees:brokerage, interest to revenues:interest, deposits and withdrawals against the bank account they came from or went to.

- Before adding, check the journal: a row may already be booked (a deposit from its bank alert email, or by hand). Update it rather than adding it twice.
- A reversal row (the same tax or fee with the opposite sign) cancels an earlier one: net them as IBKR did.
- Dates are the trade or settle date in the row; amounts are in the row's currency (USD stays USD).
- Do not add balance assertions from the positions below unless they disagree with the journal; then say so in a pending transaction's comment or with notify if it needs the user.
- Run \`hledger -f .hledger.journal check\` after editing.
- Notify only when something needs the user (a trade they may not have made, an unexpected fee or corporate action).

End with a short reply: one line per transaction you added or changed, or "Nothing to record."`;
