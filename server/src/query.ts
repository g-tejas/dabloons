import type { Snapshot } from "./ledger/ledger.ts";

export type QueryResult = { columns: string[]; rows: unknown[][]; truncated: boolean };

/** One read-only SQL statement over a snapshot (a private in-memory copy; writes are refused). */
export function runQuery(snapshot: Snapshot, sql: string, limit = 5000): QueryResult {
  const db = snapshot.connect();
  try {
    const statement = db.prepare(sql);
    const columns = statement.columns().map((c) => c.name);
    const rows: unknown[][] = [];
    let truncated = false;
    statement.setReturnArrays(true);
    for (const row of statement.iterate() as Iterable<unknown[]>) {
      if (rows.length === limit) {
        truncated = true;
        break;
      }
      rows.push(row.map((value) => (typeof value === "bigint" ? Number(value) : value)));
    }
    return { columns, rows, truncated };
  } finally {
    db.close();
  }
}
