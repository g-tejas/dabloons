import { dirname, relative } from "node:path";
import type { HookLedger } from "../src/ledger/hooks.ts";

/** Match exact transaction blocks (including comments), not line numbers or
 * computed balances. Number identical copies so a duplicate is still new. */
export function transactionBlocks(ledger: HookLedger) {
  const lines = new Map<string, string[]>();
  const occurrences = new Map<string, number>();
  return ledger.transactions.map((txn) => {
    const [start, end] = txn.tsourcepos;
    const file = relative(dirname(ledger.journal), start.sourceName);
    let source = lines.get(file);
    if (!source) {
      const text = ledger.files.get(file);
      if (text === undefined) throw new Error(`Missing journal source: ${file}`);
      source = text.split(/\r?\n/);
      lines.set(file, source);
    }
    // At EOF without a trailing newline, hledger ends on the last posting itself.
    const block = source.slice(start.sourceLine - 1, end.sourceLine - (end.sourceColumn === 1 ? 1 : 0)).join("\n");
    const key = `${file}\0${block}`;
    const n = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, n);
    return { id: `${n}:${key}`, location: `${file}:${start.sourceLine}`, txn };
  });
}
