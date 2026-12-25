/** Optional advanced condition: one scalar per date over a private ledger snapshot.
 * SQLite evaluation is synchronous. Run it in a time-limited child, never on the
 * HTTP/scheduler thread. Only the snapshot and query go in, only numbers come out. */
import { execFile } from "node:child_process";
import { constants, DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { Snapshot } from "./ledger/ledger.ts";
import { WatcherError } from "./watcher-rules.ts";

const script = fileURLToPath(import.meta.url);
export function watcherValues(snapshot: Snapshot, sql: string, dates: string[]): Promise<Map<string, number>> {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [script], {
      env: {}, timeout: 5000, killSignal: "SIGKILL", maxBuffer: 16384,
    }, (error, stdout) => {
      if (error) return reject(new WatcherError(error.killed ? "Watcher query took too long" : "Use one read-only SELECT with :today returning one number"));
      try {
        const values: number[] = JSON.parse(stdout);
        resolve(new Map(dates.map((date, i) => [date, values[i]])));
      } catch { reject(new WatcherError("Invalid result from watcher query")); }
    });
    child.stdin!.on("error", () => {}); // premature exit is reported by execFile
    child.stdin!.write(`${JSON.stringify({ sql, dates })}\n`);
    child.stdin!.end(snapshot.data);
  });
}

async function evaluate() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  const newline = bytes.indexOf(10);
  const { sql, dates }: { sql: string; dates: string[] } = JSON.parse(bytes.subarray(0, newline).toString());
  const db = new DatabaseSync(":memory:");
  db.deserialize(bytes.subarray(newline + 1));
  db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY");
  const functions = new Set("abs avg cast coalesce count date datetime ifnull instr julianday length like lower max min nullif round strftime substr sum total trim upper".split(" "));
  const tables = new Set("transactions transaction_postings postings balances_daily accounts holdings prices subscriptions budgets".split(" "));
  db.setAuthorizer((action, table, name) => {
    if (action === constants.SQLITE_SELECT || (action === constants.SQLITE_READ && tables.has(table ?? "")) ||
        (action === constants.SQLITE_FUNCTION && functions.has(name?.toLowerCase() ?? ""))) return constants.SQLITE_OK;
    return constants.SQLITE_DENY;
  });
  const stmt = db.prepare(`SELECT * FROM (${sql}) LIMIT 2`);
  if (stmt.columns().length !== 1) throw new Error();
  const values = dates.map((day) => {
    const rows = stmt.all({ ":today": day });
    const value = rows.length === 1 && Object.values(rows[0])[0];
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error();
    return value;
  });
  db.close();
  process.stdout.write(JSON.stringify(values));
}

if (process.argv[1] === script) void evaluate().catch(() => { process.exitCode = 1; });
