/**
 * Builds finance.sqlite, the read model of the hledger journals, in memory.
 *
 * `build()` runs `hledger check` and the report commands (in parallel) on the
 * journal and returns the SQLite database as bytes: transactions, postings,
 * daily balances, accounts, holdings and prices, all valued in the home currency (settings). The iOS app
 * downloads these bytes and Grafana reads the same database from disk, so both
 * show the same numbers. `SQLITE_SCHEMA` documents each table.
 *
 * Amounts are summed exactly (hledger's decimal mantissas as BigInt) and only
 * turned into floats when stored.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, relative, isAbsolute, basename } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { log } from "../log.ts";
import { accountGroup as groupOf, DEFAULTS, type Settings } from "../settings.ts";

export const SCHEMA_VERSION = "3";
/** The settings this build uses (set at the start of build(); builds never overlap). */
let settings: Settings = DEFAULTS;
/** The home currency: every value is in it. */
let home = DEFAULTS.currency;
export class LedgerError extends Error {}

// --- hledger JSON ------------------------------------------------------------

type Amount = {
  acommodity: string;
  aquantity: { decimalMantissa: number | string; decimalPlaces: number };
  astyle: { ascommodityside: "L" | "R"; ascommodityspaced?: boolean };
};
type Posting = {
  paccount: string;
  pamount: Amount[];
  pbalanceassertion: { baamount: Amount; bainclusive: boolean } | null;
  pcomment: string;
  pstatus: string;
  ptags: [string, string][];
};
type SourcePos = { sourceName: string; sourceLine: number };
type Txn = {
  tindex: number;
  tdate: string;
  tstatus: string;
  tdescription: string;
  tcode: string;
  tcomment: string;
  ttags?: [string, string][];
  tpostings: Posting[];
  tsourcepos: [SourcePos, SourcePos];
};

// --- exact decimals ----------------------------------------------------------

type Dec = { m: bigint; p: number };

function decimalOf(a: Amount): Dec {
  return { m: BigInt(a.aquantity.decimalMantissa), p: a.aquantity.decimalPlaces };
}

function decAdd(x: Dec, y: Dec): Dec {
  const p = Math.max(x.p, y.p);
  return { m: x.m * 10n ** BigInt(p - x.p) + y.m * 10n ** BigInt(p - y.p), p };
}

/** Plain decimal string, like Python's str(Decimal) for these values. */
function decString({ m, p }: Dec): string {
  if (p <= 0) return (m * 10n ** BigInt(-p)).toString();
  const negative = m < 0n;
  const digits = (negative ? -m : m).toString().padStart(p + 1, "0");
  const text = `${digits.slice(0, -p)}.${digits.slice(-p)}`;
  return negative ? `-${text}` : text;
}

const decNumber = (d: Dec) => Number(decString(d));

/** f"{q:,.{places}f}" with places = max(decimalPlaces, 0). */
function decFormat(d: Dec): string {
  const places = Math.max(d.p, 0);
  const scaled = d.p >= 0 ? d.m : d.m * 10n ** BigInt(-d.p);
  const negative = scaled < 0n;
  const digits = (negative ? -scaled : scaled).toString().padStart(places + 1, "0");
  const integer = places ? digits.slice(0, -places) : digits;
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${places ? "." + digits.slice(-places) : ""}`;
}

// --- Python-compatible helpers -------------------------------------------------

/** json.dumps(dict) with Python's default separators and ensure_ascii. */
function pyDumps(pairs: Map<string, string>): string {
  const str = (s: string) => JSON.stringify(s).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `{${[...pairs].map(([k, v]) => `${str(k)}: ${str(v)}`).join(", ")}}`;
}

/** Python's round(x, 2): nearest, ties to even (on the exact binary value). */
function pyRound2(x: number): number {
  const fixed = Number(x.toFixed(2));
  const scaled = x * 100;
  if (Number.isInteger(x * 800) && Math.abs(scaled % 1) === 0.5) {
    const down = Math.floor(scaled);
    return (down % 2 === 0 ? down : down + 1) / 100;
  }
  return fixed;
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows;
  return body.filter((r) => r.length > 1 || r[0]).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

// --- transforms (same rows as the Python version) ------------------------------

function formatOriginal(amounts: Amount[]): string | null {
  const parts = amounts
    .filter((a) => a.acommodity !== home)
    .map((a) => {
      const num = decFormat(decimalOf(a));
      return a.astyle.ascommodityside === "L" ? `${a.acommodity} ${num}` : `${num} ${a.acommodity}`;
    });
  return parts.join(", ") || null;
}

const TRAVEL_RE = /^(?<name>.+?)(?:\s+(?<start>\d{4}-\d{2}-\d{2})\.\.(?<end>\d{4}-\d{2}-\d{2}))?$/;

function validDate(value: string): boolean {
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

type Trip = [string, string | null, string | null];

function parseTravel(value: string, warnings: Set<string>): Trip {
  const match = TRAVEL_RE.exec(value.trim())!;
  const name = match.groups!.name;
  let start: string | null = match.groups!.start ?? null;
  let end: string | null = match.groups!.end ?? null;
  const repr = `'${value}'`;
  if (start === null && /\d{4}-\d{2}-\d{2}/.test(value)) {
    warnings.add(`travel tag ${repr} has a date but not as NAME YYYY-MM-DD..YYYY-MM-DD`);
  }
  if (start && end) {
    if (!validDate(start) || !validDate(end)) {
      warnings.add(`travel tag ${repr} has an invalid date`);
      start = end = null;
    } else if (start > end) {
      warnings.add(`travel tag ${repr} ends before it starts`);
    }
  }
  return [name, start, end];
}

const STATUS: Record<string, string> = { Unmarked: "", Pending: "!", Cleared: "*" };

function amountText(a: Amount): string {
  const num = decFormat(decimalOf(a));
  const sym = a.acommodity;
  if (!sym) return num;
  const spaced = a.astyle.ascommodityspaced;
  if (a.astyle.ascommodityside === "L") return spaced ? `${sym} ${num}` : `${sym}${num}`;
  return spaced ? `${num} ${sym}` : `${num}${sym}`;
}

function sourceBlock(t: Txn, texts: Map<string, string[]>, root: string): [string, number, string] {
  const [start, end] = t.tsourcepos;
  const path = start.sourceName;
  const rel = relative(root, path);
  const relPath = rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : basename(path);
  if (!texts.has(path)) {
    let lines: string[] = [];
    try {
      lines = readFileSync(path, "utf8").split(/\r\n|\r|\n/);
      if (lines.at(-1) === "") lines.pop(); // like str.splitlines()
    } catch {}
    texts.set(path, lines);
  }
  const lines = texts.get(path)!.slice(start.sourceLine - 1, end.sourceLine - 1);
  const revision = createHash("sha1").update(lines.join("\n")).digest("hex").slice(0, 12);
  return [relPath, start.sourceLine, revision];
}

type Row = (string | number | null)[];

function exportLedger(valuedJson: string, rawJson: string, root: string) {
  const data: Txn[] = JSON.parse(valuedJson);
  const raw = new Map<number, Txn>((JSON.parse(rawJson) as Txn[]).map((t) => [t.tindex, t]));
  const postings: Row[] = [];
  const transactions: Row[] = [];
  const txnPostings: Row[] = [];
  let skipped = 0;
  const warnings = new Set<string>();
  const trips = new Map<string, Trip>();
  const texts = new Map<string, string[]>();
  for (const t of data) {
    const desc = t.tdescription;
    const sep = desc.indexOf(" | ");
    const payee = (sep >= 0 ? desc.slice(0, sep) : desc).trim();
    const note = (sep >= 0 ? desc.slice(sep + 3) : "").trim();
    const rt = raw.get(t.tindex)!;
    const [rel, line, revision] = sourceBlock(rt, texts, root);
    const txnId = `${rel}:${line}`;
    const ttags = new Map<string, string>(t.ttags ?? []);
    const travelT = (ttags.get("travel") ?? "").trim() || null;
    if (travelT && !trips.has(travelT)) trips.set(travelT, parseTravel(travelT, warnings));
    const [tn, ts, te] = (travelT && trips.get(travelT)) || [null, null, null];
    transactions.push([
      txnId, t.tdate, t.tstatus, STATUS[t.tstatus] ?? "", desc, payee, note,
      t.tcode, t.tcomment.trim(), pyDumps(ttags), travelT, tn, ts, te,
      rel, line, revision, t.tindex,
    ]);
    t.tpostings.forEach((p, i) => {
      const amounts = p.pamount;
      const account = p.paccount;
      const rawAmounts = rt.tpostings[i].pamount;
      const valued = amounts.every((a) => a.acommodity === home);
      const amount = valued ? amounts.reduce<Dec>((sum, a) => decAdd(sum, decimalOf(a)), { m: 0n, p: 0 }) : null;
      const single = rawAmounts.length === 1 ? rawAmounts[0] : null;
      const assertion = p.pbalanceassertion;
      txnPostings.push([
        txnId, i, account, account.split(":")[0],
        single ? single.acommodity : null,
        single ? decNumber(decimalOf(single)) : null,
        rawAmounts.map(amountText).join(", "),
        amount ? decNumber(amount) : null,
        assertion ? `=${assertion.bainclusive ? "=" : ""} ${amountText(assertion.baamount)}` : null,
        p.pcomment.trim(), STATUS[p.pstatus] ?? "",
      ]);
      if (!amount) { skipped++; return; }
      if (amount.m === 0n) return; // balance assertions and zero postings
      const parts = account.split(":");
      // Transaction tags (e.g. `; travel: ...` under the header) apply to
      // every posting; posting-level tags override them.
      const tags = new Map(ttags);
      for (const [k, v] of p.ptags ?? []) tags.set(k, v);
      const travel = (tags.get("travel") ?? "").trim() || null;
      let trip: Trip = [null as unknown as string, null, null];
      if (travel) {
        if (!trips.has(travel)) trips.set(travel, parseTravel(travel, warnings));
        trip = trips.get(travel)!;
      }
      postings.push([
        t.tindex, txnId, t.tdate, t.tstatus, desc, payee, note,
        account, parts[0], parts.slice(0, 2).join(":"), decNumber(amount),
        pyDumps(tags), travel, formatOriginal(rawAmounts), trip[0] ?? null, trip[1], trip[2],
      ]);
    });
  }
  // The same trip name with and without dates is usually a tag left over from
  // before the dates were known.
  const dated = new Set([...trips.values()].filter(([, s]) => s).map(([n]) => n));
  for (const [value, [n, s]] of [...trips].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!s && dated.has(n)) warnings.add(`travel tag '${value}' has no dates but another '${n}' tag does`);
  }
  for (const message of [...warnings].sort()) log.warn(message);
  if (skipped) log.warn(`skipped ${skipped} postings that could not be valued in ${home}`);
  return { postings, transactions, txnPostings };
}

function exportBalances(text: string): Row[] {
  const rows: Row[] = [];
  for (const row of parseCsv(text)) {
    if (row.commodity !== home && row.commodity !== "") {
      log.warn(`skipping ${row.account} ${row.commodity} balance`);
      continue;
    }
    rows.push([row.end_date, row.account, accountGroup(row.account), Number(row.value || "0")]);
  }
  return rows;
}

function accountGroup(account: string): string {
  return groupOf(account, settings);
}

function exportAccounts(valuedCsv: string, nativeCsv: string, declaredText: string) {
  const declared = declaredText.split(/\s+/).filter(Boolean);
  const balance = new Map<string, number>();
  for (const row of parseCsv(valuedCsv)) {
    if (row.commodity === home || row.commodity === "") {
      balance.set(row.account, (balance.get(row.account) ?? 0) + Number(row.value || 0));
    }
  }
  const names = [...new Set([...declared, ...balance.keys()])].sort();
  const accounts: Row[] = names.map((name) => {
    const parts = name.split(":");
    return [
      name, parts[0], parts.slice(0, 2).join(":"), parts.at(-1)!,
      parts[0] === "assets" || parts[0] === "liabilities" ? accountGroup(name) : null,
      pyRound2(balance.get(name) ?? 0),
    ];
  });
  const holdings: Row[] = [];
  for (const row of parseCsv(nativeCsv)) {
    if (row.value && Number(row.value) !== 0) holdings.push([row.account, row.commodity, Number(row.value)]);
  }
  return { accounts, holdings };
}

function exportPrices(text: string): Row[] {
  const rows: Row[] = [];
  for (const line of text.split("\n")) {
    // line.split(None, 3): P, date, commodity, and the rest as written.
    const parts = /^\s*(\S+)\s+(\S+)\s+(\S+)\s+(\S.*)$/.exec(line);
    if (!parts || parts[1] !== "P") continue;
    const [, , day, commodity, rest] = parts;
    const m = /^(\S*?)\s*(-?[\d,]*\.?\d+)\s*(\S*)$/.exec(rest.trim());
    if (!m) continue;
    rows.push([day, commodity, m[1] || m[3], Number(m[2].replaceAll(",", ""))]);
  }
  return rows;
}

export const SQLITE_SCHEMA = `
-- version: hash of the journal files the database was built from.
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Every transaction. status is hledger's word (Unmarked/Pending/Cleared),
-- mark its journal symbol ('', '!', '*'). Pending transactions are the review
-- queue. id is \`file:line\`; revision hashes the transaction's journal text.
CREATE TABLE transactions (
    id TEXT PRIMARY KEY, date TEXT NOT NULL, status TEXT NOT NULL, mark TEXT NOT NULL,
    description TEXT NOT NULL, payee TEXT NOT NULL, note TEXT NOT NULL,
    code TEXT NOT NULL, comment TEXT NOT NULL, tags TEXT NOT NULL,
    travel TEXT, trip_name TEXT, trip_start TEXT, trip_end TEXT,
    source_file TEXT NOT NULL, source_line INTEGER NOT NULL, revision TEXT NOT NULL,
    seq INTEGER NOT NULL
);
CREATE INDEX transactions_date_idx ON transactions (date);
-- Every posting as written. value is the home-currency amount (cost, else market value
-- on the date), NULL when it cannot be valued; amount_text is the original.
CREATE TABLE transaction_postings (
    txn_id TEXT NOT NULL, idx INTEGER NOT NULL, account TEXT NOT NULL, acct1 TEXT NOT NULL,
    commodity TEXT, quantity REAL, amount_text TEXT NOT NULL, value REAL,
    assertion TEXT, comment TEXT NOT NULL, mark TEXT NOT NULL,
    PRIMARY KEY (txn_id, idx)
);
CREATE INDEX transaction_postings_account_idx ON transaction_postings (account);
-- Dashboard postings: home currency only, without zero amounts. txn_id is hledger's
-- transaction number (transactions.seq, journal order); txn_ref is the
-- transaction's id above.
CREATE TABLE postings (
    txn_id INTEGER NOT NULL, txn_ref TEXT NOT NULL, date TEXT NOT NULL, status TEXT NOT NULL,
    description TEXT NOT NULL, payee TEXT NOT NULL, note TEXT NOT NULL,
    account TEXT NOT NULL, acct1 TEXT NOT NULL, acct2 TEXT NOT NULL, amount REAL NOT NULL,
    tags TEXT NOT NULL, travel TEXT, original TEXT,
    trip_name TEXT, trip_start TEXT, trip_end TEXT
);
CREATE INDEX postings_date_idx ON postings (date);
CREATE INDEX postings_acct2_idx ON postings (acct2);
-- End-of-day historical balance of each asset and liability account, in the home currency
-- at that day's prices. grp is the dashboard group (Cash & bank, ...).
CREATE TABLE balances_daily (
    date TEXT NOT NULL, account TEXT NOT NULL, grp TEXT NOT NULL, amount REAL NOT NULL
);
CREATE INDEX balances_daily_date_idx ON balances_daily (date);
CREATE INDEX balances_daily_account_idx ON balances_daily (account, date);
-- Every account with its balance today in the home currency (grp only for assets and
-- liabilities), and today's native holdings per commodity.
CREATE TABLE accounts (
    account TEXT PRIMARY KEY, acct1 TEXT NOT NULL, acct2 TEXT NOT NULL, leaf TEXT NOT NULL,
    grp TEXT, balance REAL NOT NULL
);
CREATE TABLE holdings (account TEXT NOT NULL, commodity TEXT NOT NULL, quantity REAL NOT NULL);
-- Market prices: one unit of commodity costs price units of quote.
CREATE TABLE prices (date TEXT NOT NULL, commodity TEXT NOT NULL, quote TEXT NOT NULL, price REAL NOT NULL);
CREATE INDEX prices_idx ON prices (commodity, date);
`;

// --- build ---------------------------------------------------------------------

export function hledger(bin: string, journal: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, ["-f", journal, ...args], { maxBuffer: 512 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new LedgerError(`hledger ${args[0]} failed:\n${(stderr || error.message).trim()}`));
      else resolve(stdout);
    });
  });
}

function localDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The whole read model of `journal` as SQLite bytes; `version` goes in meta. */
export async function build(journal: string, version: string, bin = "hledger", using: Settings = DEFAULTS): Promise<Uint8Array> {
  settings = using;
  home = using.currency;
  const tomorrow = localDate(1);
  const run = (args: string[]) => hledger(bin, journal, args);
  const [, valued, rawJson, balancesCsv, accountsValued, accountsNative, declared, pricesText] = await Promise.all([
    run(["check"]),
    run(["print", "-B", `--value=then,${home}`, "--infer-market-prices", "-O", "json"]),
    run(["print", "-O", "json"]),
    run(["bal", "assets", "liabilities", "-D", "--historical", `--value=end,${home}`, "--infer-market-prices", "-O", "csv", "--layout=tidy"]),
    run(["bal", "-e", tomorrow, `--value=end,${home}`, "--infer-market-prices", "-O", "csv", "--layout=tidy", "--empty"]),
    run(["bal", "-e", tomorrow, "-O", "csv", "--layout=tidy"]),
    run(["accounts"]),
    run(["prices", "--infer-market-prices"]),
  ]);
  const { postings, transactions, txnPostings } = exportLedger(valued, rawJson, dirname(journal));
  const balances = exportBalances(balancesCsv);
  const { accounts, holdings } = exportAccounts(accountsValued, accountsNative, declared);
  const prices = exportPrices(pricesText);
  const meta: [string, string][] = [
    ["version", version],
    ["loaded_at", new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00")],
    ["schema_version", SCHEMA_VERSION],
    ["currency", home],
    ["settings", JSON.stringify(using)],
  ];
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(SQLITE_SCHEMA);
    const insert = (table: string, rows: Row[], width: number) => {
      const statement = db.prepare(`INSERT INTO ${table} VALUES (${Array(width).fill("?").join(",")})`);
      for (const row of rows) statement.run(...row);
    };
    db.exec("BEGIN");
    insert("meta", meta, 2);
    insert("transactions", transactions, 18);
    insert("transaction_postings", txnPostings, 11);
    insert("postings", postings, 17);
    insert("balances_daily", balances, 4);
    insert("accounts", accounts, 6);
    insert("holdings", holdings, 3);
    insert("prices", prices, 4);
    db.exec("COMMIT");
    return db.serialize();
  } finally {
    db.close();
  }
}
