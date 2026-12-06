/**
 * Deterministic journal edits (no AI): approving a pending transaction.
 *
 * Every edit goes through `editJournal`, which writes the file, runs
 * `hledger check` on the whole journal, and puts the file back if it fails, so
 * the journal never stays broken.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { hledger, LedgerError } from "./ledger/build.ts";
import { withFileLock } from "./journal-lock.ts";
import type { Ledger } from "./ledger/ledger.ts";

export class EditError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

let queue: Promise<unknown> = Promise.resolve();

/** Run edits one at a time. */
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

async function editJournal(ledger: Ledger, file: string, change: (lines: string[]) => string[]): Promise<void> {
  const path = join(ledger.root, file);
  await withFileLock(path, async () => {
    const before = readFileSync(path, "utf8");
    const after = change(before.split("\n")).join("\n");
    const write = (text: string) => {
      writeFileSync(`${path}.tmp`, text);
      renameSync(`${path}.tmp`, path);
    };
    write(after);
    try {
      await hledger(ledger.bin, ledger.journal, ["check"]);
    } catch (error) {
      write(before);
      throw new EditError(error instanceof LedgerError ? error.message : String(error), 422);
    }
  });
}

/**
 * Approve a pending (`!`) transaction: remove the `!` from its header line.
 * `revision` must match the transaction as the client saw it. Returns the
 * approved header line and where it is, for the log.
 */
export function approveTransaction(ledger: Ledger, id: string, revision: string): Promise<{ header: string; file: string; line: number }> {
  return serialized(async () => {
    const snapshot = await ledger.current();
    if (!snapshot) throw new EditError("The ledger has not been built yet", 503);
    const db = snapshot.connect();
    let row: { source_file: string; source_line: number; revision: string; mark: string } | undefined;
    try {
      row = db.prepare("SELECT source_file, source_line, revision, mark FROM transactions WHERE id = ?").get(id) as typeof row;
    } finally {
      db.close();
    }
    if (!row) throw new EditError(`No transaction ${id}`, 404);
    if (row.revision !== revision) throw new EditError("The transaction changed since it was loaded; refresh and try again", 409);
    if (row.mark !== "!") throw new EditError("The transaction is not pending", 409);
    let approved = "";
    await editJournal(ledger, row.source_file, (lines) => {
      const index = row.source_line - 1;
      const header = lines[index] ?? "";
      // DATE[=DATE2] ! ...  ->  DATE[=DATE2] ...
      approved = header.replace(/^(\S+)\s+!\s*/, "$1 ");
      if (approved === header) throw new EditError(`Could not find the pending mark on line ${row.source_line} of ${row.source_file}`, 409);
      lines[index] = approved;
      return lines;
    });
    await ledger.current();
    return { header: approved.trim(), file: row.source_file, line: row.source_line };
  });
}
