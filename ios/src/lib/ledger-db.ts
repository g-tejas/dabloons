/**
 * The ledger as one SQLite file.
 *
 * The Penny server builds finance.sqlite from the hledger journals within
 * seconds of any change; Grafana reads the same database. The server serves it
 * at /v1/snapshot (ETag = version, a hash of the journal files) and says over
 * the protocol (lib/protocol.ts) when there is a new one. The app keeps the
 * last copy in its documents directory, opens it in memory, and queries it
 * locally, so any new view is a SQL query rather than a new API endpoint.
 */
import { File, Paths } from 'expo-file-system';
import { deserializeDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { apiUrl, ApiError, authHeaders, unpaired } from '@/lib/api';
import { serverKey } from '@/lib/server';
import type { LedgerMeta, Posting, Transaction } from '@/lib/types';
import { applySettings } from '@/lib/settings';
import { categoryColors, loadSpendRows, NEUTRAL } from '@/lib/spend-tree';

export type { SQLiteDatabase };

export type LedgerAccount = {
  account: string;
  acct1: string;
  /** Dashboard group for assets and liabilities (Cash & bank, Investments, ...). */
  grp: string | null;
  /** Balance today in S$. */
  balance: number;
};

export type LedgerSeriesPoint = { date: string; value: number };

export type Ledger = {
  db: SQLiteDatabase;
  meta: LedgerMeta;
};

/** The ledger cache is named after the server, so pairing with another never shows the old one's. */
const cacheFile = (server: string) => new File(Paths.document, `finance-${serverKey(server)}.sqlite`);

async function openBytes(bytes: Uint8Array): Promise<Ledger> {
  const db = await deserializeDatabaseAsync(bytes);
  const rows = await db.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM meta');
  const meta = Object.fromEntries(rows.map((row) => [row.key, row.value])) as LedgerMeta;
  if (!meta.version) throw new Error('The downloaded ledger has no version');
  applySettings(meta);
  return { db, meta };
}

/** The copy from the last successful download, if any. */
export async function openCachedLedger(): Promise<Ledger | null> {
  try {
    const legacy = new File(Paths.document, 'finance.sqlite'); // from before servers were configurable
    if (legacy.exists) legacy.delete();
  } catch {
    // Not important.
  }
  const cache = cacheFile(apiUrl());
  if (!cache.exists) return null;
  try {
    return await openBytes(await cache.bytes());
  } catch {
    return null;
  }
}

/**
 * Download the ledger unless `version` is already current (then null).
 * The new file replaces the cached copy only after it opened successfully.
 */
export async function downloadLedger(version?: string): Promise<Ledger | null> {
  const base = apiUrl();
  let response: Response;
  try {
    response = await fetch(`${base}/v1/snapshot`, {
      headers: { ...authHeaders(), ...(version ? { 'If-None-Match': `"${version}"` } : {}) },
    });
  } catch {
    throw new ApiError(`Server unavailable at ${base}`);
  }
  if (response.status === 304) return null;
  if (response.status === 401) throw unpaired();
  if (!response.ok) {
    throw new ApiError(
      response.status === 503 ? 'The ledger has not been published yet' : `Ledger download failed (${response.status})`,
      response.status,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const ledger = await openBytes(bytes);
  try {
    const cache = cacheFile(base);
    const download = new File(Paths.document, `${cache.name}.download`);
    if (download.exists) download.delete();
    download.write(bytes);
    await download.move(cache, { overwrite: true });
  } catch {
    // Caching is a convenience for offline launches; the download itself worked.
  }
  return ledger;
}

/**
 * Shared CTEs. `shown`: every transaction except pure balance assertions (all
 * postings zero). `pv`: their postings with the S$ value (quantity when it
 * cannot be valued), root account and expense category (second segment).
 * `txn`: per transaction, its spend (positive expense postings), income
 * (negative revenue postings), headline amount and category.
 */
const LEDGER_CTES = `
  shown AS (
    SELECT t.id, t.date, t.mark FROM transactions t
    WHERE NOT EXISTS (SELECT 1 FROM transaction_postings p WHERE p.txn_id = t.id)
       OR EXISTS (SELECT 1 FROM transaction_postings p WHERE p.txn_id = t.id
                  AND (coalesce(p.value, 0) <> 0 OR coalesce(p.quantity, 0) <> 0))
  ),
  pv AS MATERIALIZED (
    SELECT id, date, mark, idx, v, root,
      CASE WHEN root <> 'expenses' THEN NULL
           WHEN rest = '' THEN 'other'
           WHEN instr(rest, ':') > 0 THEN substr(rest, 1, instr(rest, ':') - 1)
           ELSE rest END AS category
    FROM (
      SELECT s.id, s.date, s.mark, p.idx, coalesce(p.value, p.quantity, 0) AS v,
        lower(CASE WHEN instr(p.account, ':') > 0 THEN substr(p.account, 1, instr(p.account, ':') - 1)
                   ELSE p.account END) AS root,
        lower(CASE WHEN instr(p.account, ':') > 0 THEN substr(p.account, instr(p.account, ':') + 1)
                   ELSE '' END) AS rest
      FROM shown s JOIN transaction_postings p ON p.txn_id = s.id
    )
  ),
  totals AS (
    SELECT s.id, s.date, s.mark,
      coalesce(sum(CASE WHEN pv.root = 'expenses' AND pv.v > 0 THEN pv.v END), 0) AS spend,
      coalesce(sum(CASE WHEN pv.root IN ('revenues', 'income') AND pv.v < 0 THEN -pv.v END), 0) AS income
    FROM shown s LEFT JOIN pv ON pv.id = s.id
    GROUP BY s.id
  ),
  txn AS MATERIALIZED (
    SELECT t.*,
      CASE WHEN t.spend > 0 THEN -t.spend
           WHEN t.income > 0 THEN t.income
           ELSE coalesce((SELECT v FROM pv WHERE pv.id = t.id AND pv.v > 0 ORDER BY pv.idx LIMIT 1), 0)
      END AS amount,
      coalesce(
        (SELECT category FROM pv WHERE pv.id = t.id AND pv.root = 'expenses' AND pv.v > 0
         ORDER BY pv.v DESC, pv.idx LIMIT 1),
        CASE WHEN t.income > 0 THEN 'income' ELSE 'transfer' END
      ) AS category
    FROM totals t
  )`;

type TransactionRow = {
  id: string;
  date: string;
  mark: string;
  payee: string;
  note: string;
  description: string;
  comment: string;
  tags: string;
  source_file: string;
  source_line: number;
  revision: string;
  review: string | null;
  seq: number;
  amount: number;
  category: string;
};

type PostingRow = {
  txn_id: string;
  account: string;
  commodity: string | null;
  quantity: number | null;
  amount_text: string;
  value: number | null;
  assertion: string | null;
  comment: string;
};

/**
 * Every transaction with its postings, in journal order, with its headline
 * amount and category. Include pending assertions in the cached review queue
 * without adding them to the reconciled timeline or any spending query.
 */
export async function loadTransactions({ db, meta }: Ledger): Promise<Transaction[]> {
  const review = Number(meta.schema_version) >= 6 ? 't.review' : 'NULL';
  const [rows, postingRows] = await Promise.all([
    db.getAllAsync<TransactionRow>(
      `WITH ${LEDGER_CTES}
       SELECT t.id, t.date, t.mark, t.payee, t.note, t.description, t.comment, t.tags,
              t.source_file, t.source_line, t.revision, t.seq, ${review} AS review,
              coalesce(x.amount, 0) AS amount, coalesce(x.category, 'transfer') AS category
       FROM transactions t LEFT JOIN txn x ON x.id = t.id
       WHERE x.id IS NOT NULL OR t.mark = '!' ORDER BY t.seq`,
    ),
    db.getAllAsync<PostingRow>(
      `SELECT txn_id, account, commodity, quantity, amount_text, value, assertion, comment
       FROM transaction_postings ORDER BY txn_id, idx`,
    ),
  ]);
  const postings = new Map<string, Posting[]>();
  for (const row of postingRows) {
    const list = postings.get(row.txn_id) || [];
    list.push({
      account: row.account,
      commodity: row.commodity || '',
      quantity: row.quantity === null ? '' : String(row.quantity),
      value: row.value,
      amountText: row.amount_text,
      assertion: row.assertion,
      comment: row.comment,
    });
    postings.set(row.txn_id, list);
  }
  const transactions: Transaction[] = [];
  for (const row of rows) {
    const list = postings.get(row.id) || [];
    transactions.push({
      id: row.id,
      transaction_group_id: row.id,
      date: row.date,
      // Headline: the note after " | " in the description, else the payee. With a
      // note as the headline, the payee becomes the secondary line.
      statement_description: row.note || row.payee || row.description,
      note: row.note ? row.payee : '',
      payee: row.payee || row.description,
      memo: row.note,
      comment: row.comment,
      tags: JSON.parse(row.tags || '{}') as Record<string, string>,
      source: `${row.source_file}:${row.source_line}`,
      review: row.review ? JSON.parse(row.review) : undefined,
      postings: list,
      state: row.mark === '!' ? 'staged' : 'reconciled',
      created_at: row.date,
      approved_at: null,
      revision: row.revision,
      seq: row.seq,
      mark: row.mark,
      amount: row.amount,
      category: row.category,
    });
  }
  return transactions;
}

/** Every account with today's S$ balance. */
export async function loadAccounts(db: SQLiteDatabase): Promise<LedgerAccount[]> {
  const rows = await db.getAllAsync<{
    account: string;
    acct1: string;
    grp: string | null;
    balance: number;
  }>('SELECT account, acct1, grp, balance FROM accounts ORDER BY account');
  return rows;
}

/** The latest balance-assertion date per account (what the journal has verified). */
export async function loadVerifiedDates(db: SQLiteDatabase): Promise<Map<string, string>> {
  const rows = await db.getAllAsync<{ account: string; date: string }>(
    `SELECT p.account, max(t.date) AS date FROM transaction_postings p
     JOIN transactions t ON t.id = p.txn_id WHERE p.assertion IS NOT NULL GROUP BY p.account`,
  );
  return new Map(rows.map((row) => [row.account, row.date]));
}

/** Every asset and liability account's S$ balance per day, up to today. */
export type AccountHistory = {
  /** The days, oldest first. */
  dates: string[];
  /** Per account, its balance on each day (0 on a day it has none). */
  values: Map<string, Float64Array>;
};

export async function loadAccountHistory(db: SQLiteDatabase): Promise<AccountHistory> {
  const rows = await db.getAllAsync<{ date: string; account: string; amount: number }>(
    `SELECT date, account, amount FROM balances_daily WHERE date <= date('now', 'localtime') ORDER BY date`,
  );
  const dates: string[] = [];
  for (const row of rows) if (dates.at(-1) !== row.date) dates.push(row.date);
  const index = new Map(dates.map((date, i) => [date, i]));
  const values = new Map<string, Float64Array>();
  for (const row of rows) {
    let series = values.get(row.account);
    if (!series) values.set(row.account, (series = new Float64Array(dates.length)));
    series[index.get(row.date)!] = row.amount;
  }
  return { dates, values };
}

export type BalanceView = 'net-worth' | 'assets' | 'liabilities' | 'investments';

const VIEW_SQL: Record<BalanceView, string> = {
  'net-worth': 'sum(amount)',
  assets: "sum(amount) FILTER (WHERE account LIKE 'assets:%')",
  // Shown as a positive amount owed.
  liabilities: "-sum(amount) FILTER (WHERE account LIKE 'liabilities:%')",
  investments: "sum(amount) FILTER (WHERE grp IN ('Investments', 'Retirement'))",
};

/** Daily S$ balances over the whole ledger up to today (no future-dated rows); the chart picks its range. */
export async function loadBalanceSeries(db: SQLiteDatabase, view: BalanceView): Promise<LedgerSeriesPoint[]> {
  return db.getAllAsync<LedgerSeriesPoint>(
    `SELECT date, coalesce(${VIEW_SQL[view]}, 0) AS value FROM balances_daily
     WHERE date <= date('now', 'localtime')
     GROUP BY date ORDER BY date`,
  );
}

export type DayStat = {
  /** S$ spent (positive expense postings). */
  spend: number;
  /** S$ earned (revenue postings). */
  income: number;
  count: number;
  /** Expense category with the most spend, else 'income' or 'transfer'. */
  category: string;
};

export type DayStats = {
  days: Map<string, DayStat>;
  /** The biggest spending day (S$), for the day-tile heatmap. */
  maxSpend: number;
  /** The biggest transaction by absolute amount (S$), for the transaction heatmap. */
  maxAmount: number;
};

/** Per-day totals of reconciled transactions, and the heatmap maxima. */
export async function loadDayStats(db: SQLiteDatabase): Promise<DayStats> {
  const rows = await db.getAllAsync<DayStat & { date: string; max_spend: number; max_amount: number }>(
    `WITH ${LEDGER_CTES},
     day_category AS (
       SELECT date, category, row_number() OVER (PARTITION BY date ORDER BY sum(v) DESC, category) AS rank
       FROM pv WHERE mark <> '!' AND root = 'expenses' AND v > 0 GROUP BY date, category
     )
     SELECT t.date, count(*) AS count, sum(t.spend) AS spend, sum(t.income) AS income,
            coalesce(c.category, CASE WHEN sum(t.income) > 0 THEN 'income' ELSE 'transfer' END) AS category,
            max(sum(t.spend)) OVER () AS max_spend,
            max(max(abs(t.amount))) OVER () AS max_amount
     FROM txn t LEFT JOIN day_category c ON c.date = t.date AND c.rank = 1
     WHERE t.mark <> '!'
     GROUP BY t.date`,
  );
  const days = new Map<string, DayStat>();
  for (const { date, max_spend: _spend, max_amount: _amount, ...stat } of rows) days.set(date, stat);
  return { days, maxSpend: rows[0]?.max_spend || 0, maxAmount: rows[0]?.max_amount || 0 };
}

export type Budget = {
  start: string;
  end: string; // exclusive
  amount: number;
  spent: number;
  monthly: number;
  days: number;
  elapsed: number;
};

/** Include past periods for Explore and the next month for an upcoming goal. */
export async function loadBudgets({ db, meta }: Ledger, today: string): Promise<Budget[]> {
  if (Number(meta.schema_version ?? 0) < 5) return []; // Older cached snapshots.
  return db.getAllAsync<Budget>(
    `SELECT *, start=date(start,'start of month') AND end=date(start,'+1 month') AS monthly,
            cast(julianday(end)-julianday(start) AS integer) AS days,
            max(0,cast(julianday(min(end,date(?1,'+1 day')))-julianday(start) AS integer)) AS elapsed
     FROM budget_status WHERE start <= date(?1,'+31 days') ORDER BY start`, today,
  );
}

export type MonthSpend = {
  budget?: Budget;
  /** Today's day of the month (1-based) and the month's length. */
  day: number;
  daysInMonth: number;
  /** Spend on each day of this month up to today (index 0 is the 1st). */
  thisMonth: number[];
  /** Spend on each day of the 3 months before this one, oldest first. */
  previous: number[][];
  /** This month so far by expense category (expenses:x), largest first. */
  categories: { name: string; amount: number; color: string }[];
};

/** Budget widgets use the same net expense postings as Home, including pending.
 * Without a budget preserve the existing reconciled spending widgets. */
export async function loadMonthSpend(db: SQLiteDatabase, today: string, budget?: Budget): Promise<MonthSpend> {
  const [days, categories, rows] = await Promise.all([
    db.getAllAsync<{ date: string; spend: number }>(
      budget ? `SELECT date, sum(amount) AS spend FROM postings WHERE acct1='expenses'
                AND date BETWEEN date(?1, 'start of month') AND ?1 GROUP BY date` : `WITH ${LEDGER_CTES}
       SELECT date, sum(spend) AS spend FROM txn
       WHERE mark <> '!' AND spend > 0 AND date BETWEEN date(?1, 'start of month', '-3 months') AND ?1
       GROUP BY date`,
      today,
    ),
    db.getAllAsync<{ name: string; amount: number }>(
      budget ? `SELECT substr(acct2,10) AS name, sum(amount) AS amount FROM postings WHERE acct1='expenses'
                AND date BETWEEN date(?1, 'start of month') AND ?1 GROUP BY acct2 HAVING sum(amount)>0 ORDER BY amount DESC` : `WITH ${LEDGER_CTES}
       SELECT category AS name, sum(v) AS amount FROM pv
       WHERE root = 'expenses' AND v > 0 AND mark <> '!' AND date BETWEEN date(?1, 'start of month') AND ?1
       GROUP BY category ORDER BY amount DESC`,
      today,
    ),
    loadSpendRows(db),
  ]);
  const [year, month, day] = today.split('-').map(Number);
  // Month keys (YYYY-MM) and lengths: the 3 before this one, oldest first, then this one.
  const months = [3, 2, 1, 0].map((back) => {
    const first = new Date(year, month - 1 - back, 1);
    const key = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`;
    return { key, days: new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate() };
  });
  const series = months.map((m, i) => Array<number>(i === 3 ? day : m.days).fill(0));
  for (const row of days) {
    const index = months.findIndex((m) => row.date.startsWith(m.key));
    const date = Number(row.date.slice(8, 10)) - 1;
    if (index >= 0 && date < series[index].length) series[index][date] = row.spend;
  }
  // Widget queries return only the second account segment, lowercased. Use
  // Explore's all-time colour assignment, not this month's category ranking.
  const colors = new Map<string, string>();
  for (const [account, color] of categoryColors(rows)) colors.set(account.toLowerCase(), color);
  return {
    day, daysInMonth: months[3].days, thisMonth: series[3], previous: series.slice(0, 3), budget,
    categories: categories.map((item) => ({ ...item, color: colors.get(`expenses:${item.name.toLowerCase()}`) ?? NEUTRAL })),
  };
}

/**
 * The review queue's size and S$ total: each pending transaction counts its
 * first asset or liability posting (else its first posting), unsigned.
 */
export async function loadPendingSummary(db: SQLiteDatabase): Promise<{ count: number; total: number }> {
  const row = await db.getFirstAsync<{ count: number; total: number }>(
    `WITH ${LEDGER_CTES}
     SELECT count(*) AS count, coalesce(sum(abs((
       SELECT coalesce(p.value, p.quantity, 0) FROM transaction_postings p WHERE p.txn_id = s.id
       ORDER BY (lower(p.account) LIKE 'assets:%' OR lower(p.account) LIKE 'liabilities:%') DESC, p.idx
       LIMIT 1))), 0) AS total
     FROM shown s WHERE s.mark = '!'`,
  );
  return { count: row?.count || 0, total: row?.total || 0 };
}

export type BalanceTotals = {
  /** Sum of asset balances, S$. */
  assets: number;
  /** Sum of liability balances, S$, as a positive amount owed. */
  liabilities: number;
  netWorth: number;
  /** Asset and liability accounts with a non-zero balance. */
  accountCount: number;
  assetAccounts: number;
  liabilityAccounts: number;
};

/** Today's balance-sheet totals. */
export async function loadBalanceTotals(db: SQLiteDatabase): Promise<BalanceTotals> {
  const row = await db.getFirstAsync<{
    assets: number;
    liabilities: number;
    account_count: number;
    asset_accounts: number;
    liability_accounts: number;
  }>(
    `SELECT coalesce(sum(balance) FILTER (WHERE account LIKE 'assets:%'), 0) AS assets,
            coalesce(sum(abs(balance)) FILTER (WHERE account LIKE 'liabilities:%'), 0) AS liabilities,
            count(*) FILTER (WHERE (account LIKE 'assets:%' OR account LIKE 'liabilities:%')
                             AND abs(balance) >= 0.005) AS account_count,
            count(*) FILTER (WHERE account LIKE 'assets:%') AS asset_accounts,
            count(*) FILTER (WHERE account LIKE 'liabilities:%') AS liability_accounts
     FROM accounts`,
  );
  const assets = row?.assets || 0;
  const liabilities = row?.liabilities || 0;
  return {
    assets,
    liabilities,
    netWorth: assets - liabilities,
    accountCount: row?.account_count || 0,
    assetAccounts: row?.asset_accounts || 0,
    liabilityAccounts: row?.liability_accounts || 0,
  };
}

/**
 * Home: this month's spending against a usual month.
 * Spending is every expense posting, pending included, as hledger counts it.
 */
export type HomeStats = {
  budgets: Budget[];
  month: MonthPace;
  /** The last 30 days and the 30 before them (the chat's suggested question). */
  last30: { since: string; total: number; previous: number };
};

export type MonthPace = {
  /** This month (YYYY-MM), today's day of it, and how many days it has. */
  key: string;
  day: number;
  length: number;
  /** Spent each day so far, the 1st first. */
  days: number[];
  /**
   * A usual month, as a running total: for each day of this month, the median
   * of what the full months before it (up to 6) had spent by that day, a
   * shorter month counting its total. [] when there are none.
   */
  usual: number[];
  /** How many months `usual` is the median of. */
  months: number;
};

const pad2 = (n: number) => String(n).padStart(2, '0');

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export async function loadHomeStats(db: SQLiteDatabase, today: string, budgets: Budget[]): Promise<HomeStats> {
  const [days, first, totals] = await Promise.all([
    db.getAllAsync<{ date: string; amount: number }>(
      `SELECT date, sum(amount) AS amount FROM postings
       WHERE acct1 = 'expenses' AND date BETWEEN date(?1, 'start of month', '-6 months') AND ?1
       GROUP BY date`,
      today,
    ),
    db.getFirstAsync<{ date: string | null }>(`SELECT min(date) AS date FROM postings`),
    db.getFirstAsync<{ since: string; total: number; previous: number }>(
      `SELECT date(?1, '-29 days') AS since,
              coalesce(sum(amount) FILTER (WHERE date BETWEEN date(?1, '-29 days') AND ?1), 0) AS total,
              coalesce(sum(amount) FILTER (WHERE date BETWEEN date(?1, '-59 days') AND date(?1, '-30 days')), 0) AS previous
       FROM postings WHERE acct1 = 'expenses'`,
      today,
    ),
  ]);
  const spent = new Map(days.map((row) => [row.date, row.amount]));
  const [year, month, day] = today.split('-').map(Number);
  const monthOf = (back: number) => {
    const start = new Date(year, month - 1 - back, 1);
    return {
      key: `${start.getFullYear()}-${pad2(start.getMonth() + 1)}`,
      length: new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate(),
    };
  };
  const running = (key: string, length: number) => {
    let total = 0;
    return Array.from({ length }, (_, i) => (total += spent.get(`${key}-${pad2(i + 1)}`) ?? 0));
  };
  const current = monthOf(0);
  // Full months only: one the ledger starts partway through would look cheap.
  const before = [6, 5, 4, 3, 2, 1]
    .map(monthOf)
    .filter((m) => first?.date && `${m.key}-01` >= first.date)
    .map((m) => running(m.key, m.length));
  return {
    budgets,
    month: {
      key: current.key,
      day,
      length: current.length,
      days: Array.from({ length: day }, (_, i) => spent.get(`${current.key}-${pad2(i + 1)}`) ?? 0),
      usual: before.length
        ? Array.from({ length: current.length }, (_, i) => median(before.map((m) => m[Math.min(i, m.length - 1)])))
        : [],
      months: before.length,
    },
    last30: { since: totals?.since ?? today, total: totals?.total ?? 0, previous: totals?.previous ?? 0 },
  };
}

/**
 * An active subscription: a periodic rule tagged `subscription:<id>` in the
 * ledger (the server's `subscriptions` table), with what its real charges say.
 */
export type Subscription = {
  id: string;
  name: string;
  /** The rule as written: `monthly from 2026-05-12`. */
  period: string;
  account: string;
  /** The expected charge as written (`CAD 9.19`) and its commodity. */
  amountText: string | null;
  commodity: string | null;
  start: string | null;
  intervalDays: number | null;
  charges: number;
  firstCharge: string | null;
  lastCharge: string | null;
  /** Home-currency cost of the last charge, and of all of them. */
  lastValue: number | null;
  totalValue: number | null;
  /** Cost per month in the home currency (a yearly one's twelfth). */
  monthlyValue: number | null;
  nextDue: string | null;
  status: 'live' | 'missed' | 'ended';
};

export type SubscriptionCharge = { id: string; date: string; description: string; value: number | null };

/** The active subscriptions, most expensive first; none from a server older than the table. */
export async function loadSubscriptions(db: SQLiteDatabase): Promise<Subscription[]> {
  const table = await db.getFirstAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'subscriptions'");
  if (!table) return [];
  const rows = await db.getAllAsync<{
    id: string; name: string; period: string; account: string; amount_text: string | null; commodity: string | null;
    start: string | null; interval_days: number | null; charges: number; first_charge: string | null; last_charge: string | null;
    last_value: number | null; total_value: number | null; monthly_value: number | null; next_due: string | null; status: string;
  }>(`SELECT * FROM subscriptions WHERE status <> 'ended' ORDER BY coalesce(monthly_value, 0) DESC, name`);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    period: row.period,
    account: row.account,
    amountText: row.amount_text,
    commodity: row.commodity,
    start: row.start,
    intervalDays: row.interval_days,
    charges: row.charges,
    firstCharge: row.first_charge,
    lastCharge: row.last_charge,
    lastValue: row.last_value,
    totalValue: row.total_value,
    monthlyValue: row.monthly_value,
    nextDue: row.next_due,
    status: row.status === 'missed' ? 'missed' : 'live',
  }));
}

/** Every charge of a subscription (transactions tagged with its id), newest first, at their cost on its account. */
export async function loadSubscriptionCharges(db: SQLiteDatabase, subscription: Subscription): Promise<SubscriptionCharge[]> {
  return db.getAllAsync<SubscriptionCharge>(
    `SELECT t.id, t.date, CASE WHEN t.note <> '' THEN t.note ELSE t.payee END AS description,
            coalesce(sum(tp.value) FILTER (WHERE tp.account = ?2), sum(tp.value) FILTER (WHERE tp.value > 0)) AS value
     FROM transactions t JOIN transaction_postings tp ON tp.txn_id = t.id
     WHERE json_extract(t.tags, '$.subscription') = ?1
     GROUP BY t.id ORDER BY t.date DESC`,
    subscription.id,
    subscription.account,
  );
}
