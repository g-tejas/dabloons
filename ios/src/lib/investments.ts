/**
 * Investment performance from the ledger: each investment account's S$ value
 * per day, the money put in or taken out (contributions), and the S$ price of
 * each priced holding (VWRA, BTC, ...) per day.
 *
 * Gain over a range is the change in value minus the contributions in it, so
 * topping up is not counted as a return. A contribution is a posting into or
 * out of the account at its S$ cost then, except when the rest of the
 * transaction is only interest, dividends, fees, tax or a revaluation
 * (`equity:valuation:*`): those are returns. Salary (the salary account in settings) into CPF is a contribution.
 */
import type { SQLiteDatabase } from 'expo-sqlite';
import { homeCurrency, settings } from '@/lib/settings';

export const INVESTMENT_GROUPS = "('Investments', 'Retirement')";

export type InvestmentData = {
  /** Every day from the first balance to today, oldest first. */
  dates: string[];
  /** S$ value of each investment account per day. */
  values: Record<string, number[]>;
  /** Net contribution into each account per day (S$). */
  flows: Record<string, number[]>;
  /** S$ price of one unit per day, for accounts holding a priced commodity. */
  prices: { account: string; commodity: string; values: (number | null)[] }[];
};

export async function loadInvestments(db: SQLiteDatabase, today: string): Promise<InvestmentData> {
  const [balances, flowRows, held, priceRows] = await Promise.all([
    db.getAllAsync<{ date: string; account: string; amount: number }>(
      `SELECT date, account, amount FROM balances_daily
       WHERE grp IN ${INVESTMENT_GROUPS} AND date <= ? ORDER BY date`,
      today,
    ),
    db.getAllAsync<{ date: string; account: string; value: number }>(
      `SELECT t.date, p.account, sum(p.value) AS value
       FROM transaction_postings p
       JOIN transactions t ON t.id = p.txn_id
       JOIN accounts a ON a.account = p.account AND a.grp IN ${INVESTMENT_GROUPS}
       WHERE p.value IS NOT NULL AND t.date <= ?1
         AND EXISTS (
           SELECT 1 FROM transaction_postings o
           WHERE o.txn_id = p.txn_id AND o.account <> p.account
             AND NOT (o.acct1 IN ('expenses', 'revenues') AND o.account <> ?2)
             AND o.account NOT LIKE 'equity:valuation%')
       GROUP BY t.date, p.account`,
      today,
      settings().salary,
    ),
    db.getAllAsync<{ account: string; commodity: string }>(
      `SELECT h.account, h.commodity FROM holdings h
       JOIN accounts a ON a.account = h.account AND a.grp IN ${INVESTMENT_GROUPS}
       WHERE h.commodity NOT IN (?, 'USD') AND h.quantity <> 0`,
      homeCurrency(),
    ),
    db.getAllAsync<{ date: string; commodity: string; quote: string; price: number }>(
      `SELECT date, commodity, quote, price FROM prices WHERE date <= ? ORDER BY date`,
      today,
    ),
  ]);

  const dates = [...new Set(balances.map((row) => row.date))];
  const index = new Map(dates.map((date, i) => [date, i]));
  const values: Record<string, number[]> = {};
  for (const row of balances) {
    (values[row.account] ??= new Array<number>(dates.length).fill(0))[index.get(row.date)!] = row.amount;
  }
  const flows: Record<string, number[]> = {};
  for (const account of Object.keys(values)) flows[account] = new Array<number>(dates.length).fill(0);
  for (const row of flowRows) {
    // Flows before the first day are already in its balance.
    const at = index.get(row.date) ?? (row.date < (dates[0] ?? '') ? 0 : -1);
    if (at >= 0 && flows[row.account]) flows[row.account][at] += row.value;
  }

  // Daily S$ price: forward-filled price (USD or S$) times the USD→S$ rate.
  const daily = (commodity: string) => {
    const out: (number | null)[] = new Array(dates.length).fill(null);
    const rows = priceRows.filter((row) => row.commodity === commodity);
    let last: { quote: string; price: number } | null = null;
    let r = 0;
    dates.forEach((date, i) => {
      while (r < rows.length && rows[r].date <= date) last = rows[r++];
      out[i] = last ? (last as { price: number }).price : null;
    });
    return { out, quote: rows.at(-1)?.quote ?? homeCurrency() };
  };
  const usd = daily('USD').out;
  const prices = held.map(({ account, commodity }) => {
    const { out, quote } = daily(commodity);
    return {
      account,
      commodity,
      values: out.map((price, i) => (price == null ? null : quote === 'USD' ? (usd[i] == null ? null : price * usd[i]!) : price)),
    };
  });

  return { dates, values, flows, prices };
}

export const RANGES = ['1M', '3M', 'YTD', '1Y', 'ALL'] as const;
export type Range = (typeof RANGES)[number];

/** Index of the first day of the range in `dates`. */
export function rangeStart(dates: string[], range: Range): number {
  const last = dates.at(-1);
  if (!last || range === 'ALL') return 0;
  const end = new Date(`${last}T00:00:00Z`);
  const start =
    range === 'YTD'
      ? `${last.slice(0, 4)}-01-01`
      : new Date(end.getTime() - ({ '1M': 30, '3M': 91, '1Y': 365 }[range] ?? 0) * 86_400_000).toISOString().slice(0, 10);
  const at = dates.findIndex((date) => date >= start);
  return at < 0 ? 0 : at;
}

export type Performance = {
  /** Total S$ value per day over the range. */
  values: number[];
  /** Change in value minus contributions over the range. */
  gain: number;
  /** Gain as a share of the starting value plus money added; null when there is nothing to divide by. */
  pct: number | null;
};

/** How a set of accounts did from day `from` to the last day. */
export function performance(data: InvestmentData, accounts: string[], from: number): Performance {
  const series = accounts.map((account) => data.values[account]).filter(Boolean);
  const values = data.dates.slice(from).map((_, i) => series.reduce((sum, account) => sum + account[from + i], 0));
  let added = 0;
  for (const account of accounts) {
    const flow = data.flows[account];
    if (!flow) continue;
    for (let i = from + 1; i < flow.length; i++) added += flow[i];
  }
  const start = values[0] ?? 0;
  const gain = (values.at(-1) ?? 0) - start - added;
  const base = start + Math.max(0, added);
  return { values, gain, pct: base > 1 ? gain / base : null };
}

/** Price-only return from day `from`: 0 at the start, 0.1 for +10%. */
export function priceReturn(prices: (number | null)[], from: number): (number | null)[] {
  const slice = prices.slice(from);
  const first = slice.find((price) => price != null && price > 0);
  return slice.map((price) => (price == null || !first ? null : price / first - 1));
}

/** At most `count` evenly spaced points, always keeping the last. */
export function downsample<T>(values: T[], count: number): T[] {
  if (values.length <= count) return values;
  const step = (values.length - 1) / (count - 1);
  return Array.from({ length: count }, (_, i) => values[Math.round(i * step)]);
}
