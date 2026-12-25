/**
 * Deterministic journal edits (no AI): approving a pending transaction.
 *
 * Validate a private candidate before replacing the file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { LedgerError } from "./ledger/build.ts";
import { changeJournal } from "./ledger/change.ts";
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
  try {
    await changeJournal(ledger, path, (candidate) => {
      const lines = readFileSync(candidate, "utf8").split("\n");
      writeFileSync(candidate, change(lines).join("\n"));
    });
  } catch (error) {
    if (error instanceof LedgerError) throw new EditError(error.message, 422);
    throw error;
  }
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
