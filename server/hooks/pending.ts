import type { AgentEdit, HookLedger } from "../src/ledger/hooks.ts";
import { transactionBlocks } from "./_transactions.ts";

/** Only the app's confirmation path can take an agent edit out of review. */
export function checkEdit(ledger: HookLedger, edit: AgentEdit) {
  const existing = new Set(transactionBlocks(edit.before).map(({ id }) => id));
  for (const { id, location, txn } of transactionBlocks(ledger)) {
    if (txn.tstatus !== "Pending" && !existing.has(id)) {
      throw new Error(`${location}: mark every new or edited transaction pending (!)`);
    }
  }
}
