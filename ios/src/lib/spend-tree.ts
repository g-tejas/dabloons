/**
 * Spending as a tree, for Explore's tiles and Home's.
 *
 * Expense postings (the `postings` table, pending included, as Home counts
 * them) become a tree: categories (expenses:x) → sub-accounts → payees, as the
 * journal writes them. An account with sub-accounts and postings of its own
 * gets a "General" child for those. Small children are grouped into an "N
 * more" node, so no level has more than MAX_CHILDREN. Every node has a stable
 * colour.
 *
 * `amount` is the net spend under a node (refunds included); `weight` is what a
 * tile is sized by: the sum of its children's, counting only children that
 * spent more than they got back. `weight - amount` is the money that came back.
 */
import type { SQLiteDatabase } from 'expo-sqlite';
import { useEffect, useState } from 'react';

import { today } from '@/lib/format';

export type SpendRow = {
  date: string;
  account: string;
  root: 'expenses' | 'revenues';
  payee: string;
  /** The note, else the payee. */
  title: string;
  amount: number;
  txn: string;
};

export type NodeKind = 'root' | 'account' | 'general' | 'payee' | 'other';

export type SpendNode = {
  /** Stable across periods: the account, `<account>#general`, `<parent>/<payee>`, `<parent>#other`. */
  id: string;
  kind: NodeKind;
  /** The account the node is (or the nearest one above it). */
  account: string;
  /** For payees the payee, for "General" and "N more" their text, for accounts the last segment. */
  label: string;
  amount: number;
  weight: number;
  count: number;
  depth: number;
  color: string;
  parent: SpendNode | null;
  /** Largest first; an "N more" node last. */
  children: SpendNode[];
  rows: SpendRow[];
};

export const MAX_CHILDREN = 10;

// --- loading ------------------------------------------------------------------

const loaded = new WeakMap<SQLiteDatabase, Promise<SpendRow[]>>();

/** Share the same snapshot between the widget data, Home, Explore and chat. */
export function loadSpendRows(db: SQLiteDatabase): Promise<SpendRow[]> {
  const cached = loaded.get(db);
  if (cached) return cached;
  const rows = db.getAllAsync<SpendRow>(
    `SELECT date, account,
            CASE WHEN lower(acct1) = 'expenses' THEN 'expenses' ELSE 'revenues' END AS root,
            payee, CASE WHEN note <> '' THEN note ELSE payee END AS title, amount, txn_ref AS txn
     FROM postings WHERE lower(acct1) IN ('expenses', 'revenues', 'income') AND date <= ?
     ORDER BY date`,
    today(),
  );
  loaded.set(db, rows);
  // Don't cache a failed read. A later mount can try this snapshot again.
  void rows.catch(() => loaded.delete(db));
  return rows;
}

/** The spend rows of the open ledger (null while loading); shared by every screen. */
export function useSpendRows(db: SQLiteDatabase | null): SpendRow[] | null {
  const [state, setState] = useState<{ db: SQLiteDatabase; rows: SpendRow[] } | null>(null);
  useEffect(() => {
    if (!db) return;
    let live = true;
    loadSpendRows(db).then((rows) => live && setState({ db, rows }), () => {});
    return () => {
      live = false;
    };
  }, [db]);
  return state && state.db === db ? state.rows : null;
}

// --- periods ------------------------------------------------------------------

export type Period = {
  key: string;
  from: string;
  to: string;
  /** "December so far", "November 2026", "Last 30 days". */
  label: string;
  /** "Dec", "30 days". */
  short: string;
  partial: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
const parse = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
const iso = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function addDays(date: string, days: number) {
  const value = parse(date);
  value.setDate(value.getDate() + days);
  return iso(value);
}

export function monthPeriod(key: string, now = today()): Period {
  const [year, month] = key.split('-').map(Number);
  const end = `${key}-${pad(new Date(year, month, 0).getDate())}`;
  const partial = now >= `${key}-01` && now < end;
  const first = new Date(year, month - 1, 1, 12);
  const name = first.toLocaleDateString(undefined, { month: 'long' });
  return {
    key,
    from: `${key}-01`,
    to: partial ? now : end,
    label: partial ? `${name} so far` : `${name} ${year}`,
    short: first.toLocaleDateString(undefined, { month: 'short' }),
    partial,
  };
}

/** The month before; for a month still running, only its first days, so the two compare fairly. */
export function previousMonth(period: Period): Period {
  const [year, month] = period.key.split('-').map(Number);
  const before = new Date(year, month - 2, 1, 12);
  const full = monthPeriod(`${before.getFullYear()}-${pad(before.getMonth() + 1)}`, '9999-12-31');
  if (!period.partial) return full;
  const day = Math.min(Number(period.to.slice(8)), Number(full.to.slice(8)));
  return { ...full, to: `${full.key}-${pad(day)}`, label: `${full.short} 1–${day}` };
}

const monthsBetween = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
const shiftMonth = (key: string, by: number) => {
  const date = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + by, 1, 12);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
};
/** A span's first and last month ("2026-07..2026-12"); a month is both. */
const spanKeys = (period: Period) => {
  const [first, last = first] = period.key.split('..');
  return { first, last };
};

/** The months from `first` to `last` as one period: "Jul – Dec 2026", "2025", "Oct – Dec so far", "2026 so far". */
export function spanPeriod(first: Period, last: Period): Period {
  if (first.key === last.key) return first;
  const year = first.key.slice(0, 4);
  const lastYear = last.key.slice(0, 4);
  const wholeYear = year === lastYear && first.key.endsWith('-01') && (last.key.endsWith('-12') || last.partial);
  const start = year === lastYear ? first.short : `${first.short} ${year}`;
  return {
    key: `${first.key}..${last.key}`,
    from: first.from,
    to: last.to,
    label: wholeYear ? `${year}${last.partial ? ' so far' : ''}` : `${start} – ${last.short} ${last.partial ? 'so far' : lastYear}`,
    short: wholeYear ? year : `${first.short}–${last.short}`,
    partial: last.partial,
  };
}

/**
 * As many months just before a period, to compare it with. When it is still
 * running, only as far into its last month as it has gone, so the two compare
 * fairly.
 */
export function periodBefore(period: Period): Period {
  const { first, last } = spanKeys(period);
  if (first === last) return previousMonth(period);
  const months = monthsBetween(first, last) + 1;
  const start = monthPeriod(shiftMonth(first, -months), '9999-12-31');
  const end = monthPeriod(shiftMonth(last, -months), '9999-12-31');
  const span = spanPeriod(start, end);
  if (!period.partial) return span;
  const to = `${end.key}-${pad(Math.min(Number(period.to.slice(8)), Number(end.to.slice(8))))}`;
  const day = parse(to).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const year = to.slice(0, 4) === today().slice(0, 4) ? '' : ` ${to.slice(0, 4)}`;
  return { ...span, key: `before-${period.key}`, to, label: `${start.short} – ${day}${year}` };
}

/** How many months a period covers; a month still running counts the part gone. */
export function monthsIn(period: Period) {
  const { first, last } = spanKeys(period);
  const days = new Date(Number(last.slice(0, 4)), Number(last.slice(5, 7)), 0).getDate();
  return monthsBetween(first, last) + Number(period.to.slice(8)) / days;
}

/** The months from the first expense to this one, the last `max` of them. */
export function monthPeriods(rows: SpendRow[], now = today(), max = 24): Period[] {
  const first = rows.find((row) => row.root === 'expenses')?.date ?? now;
  const periods: Period[] = [];
  let year = Number(first.slice(0, 4));
  let month = Number(first.slice(5, 7));
  const endKey = now.slice(0, 7);
  for (;;) {
    const key = `${year}-${pad(month)}`;
    periods.push(monthPeriod(key, now));
    if (key >= endKey) break;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return periods.slice(-max);
}

export function recentDays(days: number, now = today()): Period {
  return { key: `last-${days}`, from: addDays(now, -(days - 1)), to: now, label: `Last ${days} days`, short: `${days} days`, partial: false };
}

export function daysBefore(period: Period, days: number): Period {
  const to = addDays(period.from, -1);
  return { key: `before-${period.key}`, from: addDays(to, -(days - 1)), to, label: `previous ${days} days`, short: `prev ${days}d`, partial: false };
}

export function rowsIn(rows: SpendRow[], period: Period, root: SpendRow['root'] = 'expenses') {
  return rows.filter((row) => row.root === root && row.date >= period.from && row.date <= period.to);
}

/** Net spend per period. */
export function periodTotals(rows: SpendRow[], periods: Period[]) {
  return periods.map((period) => rowsIn(rows, period).reduce((sum, row) => sum + row.amount, 0));
}

// --- colours ------------------------------------------------------------------

/** Penny's category colours, in order of all-time spending. */
export const PALETTE = [
  '#F4DEB6', '#CBB8E5', '#A1C7CE', '#E8B299',
  '#BDD0A6', '#E4B6C9', '#A8B7DC', '#D8C797',
];
export const NEUTRAL = '#645D68';
const BACKDROP = '#19161B';

const channels = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));

export function mix(a: string, b: string, t: number) {
  const x = channels(a);
  const y = channels(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Text colour for a fill: near-black on light fills, ivory on dark ones. */
export function ink(color: string) {
  const [r, g, b] = channels(color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140 ? '#211B20' : '#F6F1EA';
}

/** The i-th child's colour from its parent's: alternately darker and lighter. */
const SHADES = [0, 0.24, -0.22, 0.4, -0.36, 0.52, -0.48, 0.6, -0.58, 0.66];
function shade(color: string, index: number) {
  const step = SHADES[index % SHADES.length];
  return step >= 0 ? mix(color, BACKDROP, step) : mix(color, '#FFFFFF', -step);
}

const category = (account: string) => account.split(':').slice(0, 2).join(':');

const colorCache = new WeakMap<SpendRow[], Map<string, string>>();

/** Each category's colour, by all-time spend, so a category keeps its colour in every month. */
export function categoryColors(rows: SpendRow[]) {
  const cached = colorCache.get(rows);
  if (cached) return cached;
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (row.root !== 'expenses') continue;
    const key = category(row.account);
    totals.set(key, (totals.get(key) ?? 0) + row.amount);
  }
  const colors = new Map<string, string>();
  [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .forEach(([key], i) => colors.set(key, i < PALETTE.length ? PALETTE[i] : mix(PALETTE[i % PALETTE.length], BACKDROP, 0.35)));
  colorCache.set(rows, colors);
  return colors;
}

// --- the tree -----------------------------------------------------------------

function blank(kind: NodeKind, id: string, account: string, label: string): SpendNode {
  return { id, kind, account, label, amount: 0, weight: 0, count: 0, depth: 0, color: NEUTRAL, parent: null, children: [], rows: [] };
}

/** Fill a node from its children: totals, then the positive ones largest first, the tail grouped. */
function adopt(node: SpendNode, kids: SpendNode[]) {
  node.amount = kids.reduce((sum, kid) => sum + kid.amount, 0);
  node.count = kids.reduce((sum, kid) => sum + kid.count, 0);
  node.rows = kids.flatMap((kid) => kid.rows);
  const spent = kids.filter((kid) => kid.weight > 0.005).sort((a, b) => b.weight - a.weight);
  node.weight = spent.reduce((sum, kid) => sum + kid.weight, 0);
  node.children = group(node, spent);
}

function group(node: SpendNode, kids: SpendNode[]): SpendNode[] {
  if (kids.length <= MAX_CHILDREN) return kids;
  let keep = 0;
  while (keep < MAX_CHILDREN - 1 && (keep < 3 || kids[keep].weight / node.weight >= 0.02)) keep += 1;
  const rest = kids.slice(keep);
  const other = blank('other', `${node.id}#other`, node.account, `${rest.length} more`);
  adopt(other, rest);
  return [...kids.slice(0, keep), other];
}

function payees(rows: SpendRow[], parent: string): SpendNode[] {
  const byName = new Map<string, SpendRow[]>();
  for (const row of rows) {
    const name = row.payee || row.title;
    byName.set(name, [...(byName.get(name) ?? []), row]);
  }
  return [...byName.entries()].map(([name, list]) => {
    const node = blank('payee', `${parent}/${name}`, list[0].account, name);
    node.rows = list;
    node.count = list.length;
    node.amount = list.reduce((sum, row) => sum + row.amount, 0);
    node.weight = Math.max(0, node.amount);
    return node;
  });
}

type Raw = { account: string; rows: SpendRow[]; subs: Map<string, Raw> };

function fromAccount(raw: Raw, root: boolean): SpendNode {
  // A category with one sub-account and nothing of its own is that sub-account.
  if (!root && raw.subs.size === 1 && !raw.rows.length) return fromAccount([...raw.subs.values()][0], false);
  const node = blank(root ? 'root' : 'account', raw.account, raw.account, raw.account.slice(raw.account.lastIndexOf(':') + 1));
  const kids = [...raw.subs.values()].map((sub) => fromAccount(sub, false));
  if (raw.rows.length) {
    if (raw.subs.size) {
      const general = blank('general', `${raw.account}#general`, raw.account, 'General');
      adopt(general, payees(raw.rows, general.id));
      kids.push(general);
    } else {
      kids.push(...payees(raw.rows, raw.account));
    }
  }
  adopt(node, kids);
  return node;
}

/** Depth, parent and colour, top down. */
function place(node: SpendNode, parent: SpendNode | null, colors: Map<string, string>, base: string, index: number, top: boolean) {
  node.parent = parent;
  node.depth = parent ? parent.depth + 1 : 0;
  node.color =
    !parent ? NEUTRAL
    : node.kind === 'other' ? (top ? NEUTRAL : mix(base, BACKDROP, 0.55))
    : top && node.kind === 'account' ? (colors.get(category(node.account)) ?? NEUTRAL)
    : shade(base, index);
  const childBase = node.kind === 'other' ? base : node.color;
  const offset = node.kind === 'other' ? index : 0;
  const childTop = !parent || (top && node.kind === 'other');
  node.children.forEach((child, i) => place(child, node, colors, childBase, offset + i, childTop));
}

/** The spending tree of some expense rows (`rowsIn`). */
export function buildSpendTree(rows: SpendRow[], colors: Map<string, string>): SpendNode {
  const top: Raw = { account: rows[0]?.account.split(':')[0] ?? 'expenses', rows: [], subs: new Map() };
  for (const row of rows) {
    const parts = row.account.split(':');
    let raw = top;
    for (let i = 1; i < parts.length; i += 1) {
      const account = parts.slice(0, i + 1).join(':');
      let next = raw.subs.get(account);
      if (!next) {
        next = { account, rows: [], subs: new Map() };
        raw.subs.set(account, next);
      }
      raw = next;
    }
    raw.rows.push(row);
  }
  const root = fromAccount(top, true);
  place(root, null, colors, NEUTRAL, 0, false);
  return root;
}

export function indexTree(root: SpendNode) {
  const index = new Map<string, SpendNode>();
  const walk = (node: SpendNode) => {
    index.set(node.id, node);
    node.children.forEach(walk);
  };
  walk(root);
  return index;
}

/** The node's share of its parent. */
export function share(node: SpendNode) {
  return node.parent?.weight ? node.weight / node.parent.weight : 1;
}

/** Root first, the node last. */
export function pathTo(node: SpendNode) {
  const path: SpendNode[] = [];
  for (let at: SpendNode | null = node; at; at = at.parent) path.unshift(at);
  return path;
}

/** Whether `node` is `ancestor` or under it. */
export function isUnder(node: SpendNode, ancestor: SpendNode) {
  for (let at: SpendNode | null = node; at; at = at.parent) if (at === ancestor) return true;
  return false;
}

/** The account a node's name is relative to: its nearest account above. */
export function parentAccount(node: SpendNode) {
  let at = node.parent;
  while (at && at.kind === 'other') at = at.parent;
  return at?.account;
}
