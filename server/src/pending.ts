/**
 * The review queue for the protocol's `pending` message: every pending (`!`)
 * transaction, ready to show, in the same shape the app reads transactions in
 * (ios/src/lib/types.ts `Transaction`). The headline amount and category follow
 * the app's own rules (ios/src/lib/ledger-db.ts LEDGER_CTES).
 */
import type { ReviewEntry } from "./ledger/build.ts";
import type { Snapshot } from "./ledger/ledger.ts";

export type PendingPosting = {
  account: string;
  commodity: string;
  quantity: string;
  value: number | null;
  amountText: string;
  assertion: string | null;
  comment: string;
};

export type PendingTransaction = {
  id: string;
  transaction_group_id: string;
  date: string;
  statement_description: string;
  note: string;
  payee: string;
  memo: string;
  comment: string;
  tags: Record<string, string>;
  source: string;
  review: ReviewEntry;
  postings: PendingPosting[];
  state: "staged";
  created_at: string;
  approved_at: null;
  revision: string;
  seq: number;
  mark: string;
  amount: number;
  category: string;
};

type Row = {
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
  review: string;
  revision: string;
  seq: number;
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

export function pendingTransactions(snapshot: Snapshot): PendingTransaction[] {
  const db = snapshot.connect();
  try {
    const rows = db
      .prepare(
        `SELECT id, date, mark, payee, note, description, comment, tags, source_file, source_line, review, revision, seq
         FROM transactions WHERE mark = '!' ORDER BY seq`,
      )
      .all() as Row[];
    const postingRows = db
      .prepare(
        `SELECT p.txn_id, p.account, p.commodity, p.quantity, p.amount_text, p.value, p.assertion, p.comment
         FROM transaction_postings p JOIN transactions t ON t.id = p.txn_id
         WHERE t.mark = '!' ORDER BY p.txn_id, p.idx`,
      )
      .all() as PostingRow[];
    const postings = new Map<string, PostingRow[]>();
    for (const row of postingRows) postings.set(row.txn_id, [...(postings.get(row.txn_id) ?? []), row]);
    return rows.map((row) => {
      const list = postings.get(row.id) ?? [];
      const { amount, category } = headline(list);
      return {
        id: row.id,
        transaction_group_id: row.id,
        date: row.date,
        statement_description: row.note || row.payee || row.description,
        note: row.note ? row.payee : "",
        payee: row.payee || row.description,
        memo: row.note,
        comment: row.comment,
        tags: JSON.parse(row.tags || "{}") as Record<string, string>,
        source: `${row.source_file}:${row.source_line}`,
        review: JSON.parse(row.review),
        postings: list.map((p) => ({
          account: p.account,
          commodity: p.commodity ?? "",
          quantity: p.quantity === null ? "" : String(p.quantity),
          value: p.value,
          amountText: p.amount_text,
          assertion: p.assertion,
          comment: p.comment,
        })),
        state: "staged",
        created_at: row.date,
        approved_at: null,
        revision: row.revision,
        seq: row.seq,
        mark: row.mark,
        amount,
        category,
      };
    });
  } finally {
    db.close();
  }
}

/** -spend, else income, else the first positive posting; the category of the biggest expense. */
function headline(postings: PostingRow[]): { amount: number; category: string } {
  const parts = postings.map((p) => {
    const account = p.account.toLowerCase();
    const cut = account.indexOf(":");
    const root = cut < 0 ? account : account.slice(0, cut);
    const rest = cut < 0 ? "" : account.slice(cut + 1);
    return { v: p.value ?? p.quantity ?? 0, root, category: rest === "" ? "other" : rest.split(":")[0]! };
  });
  const spend = parts.filter((p) => p.root === "expenses" && p.v > 0).reduce((sum, p) => sum + p.v, 0);
  const income = parts.filter((p) => (p.root === "revenues" || p.root === "income") && p.v < 0).reduce((sum, p) => sum - p.v, 0);
  const amount = spend > 0 ? -spend : income > 0 ? income : (parts.find((p) => p.v > 0)?.v ?? 0);
  let biggest: (typeof parts)[number] | undefined;
  for (const p of parts) if (p.root === "expenses" && p.v > 0 && (!biggest || p.v > biggest.v)) biggest = p;
  return { amount, category: biggest?.category ?? (income > 0 ? "income" : "transfer") };
}

/**
 * A pending transaction's push: "S$25.85 · GrabFood, Two Men Bagel House" over
 * "expenses:food · liabilities:card · 4 more to review": where
 * the money went, where it came from (each by its settings `names` entry, else as
 * written), and the rest of the queue (waiting counts all of it).
 */
export function reviewNotice(
  transaction: PendingTransaction,
  waiting: number,
  { currency, names }: { currency: string; names: Record<string, string> },
): { title: string; body: string } {
  const amount = Math.abs(transaction.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const value = (p: PendingPosting) => p.value ?? Number(p.quantity);
  const isFunds = (p: PendingPosting) => /^(assets|liabilities)(:|$)/i.test(p.account);
  const funds = transaction.postings.filter(isFunds);
  const other = transaction.postings.filter((p) => !isFunds(p)).sort((a, b) => Math.abs(value(b)) - Math.abs(value(a)));
  const from = funds.find((p) => value(p) < 0) ?? funds[0];
  const to = other[0] ?? funds.find((p) => p !== from && value(p) > 0);
  const more = waiting - 1;
  return {
    title: `${currency}${amount} · ${transaction.statement_description}`,
    body: [to && (names[to.account] || to.account), from && (names[from.account] || from.account), more > 0 && `${more} more to review`].filter(Boolean).join(" · "),
  };
}
