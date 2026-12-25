import { createHash } from "node:crypto";
import type { AgentEdit, HookLedger } from "../src/ledger/hooks.ts";
import { transactionBlocks } from "./_transactions.ts";

/** hledger prints in date order. Compare in journal order, including includes. */
function inSourceOrder(ledger: HookLedger) {
  return transactionBlocks(ledger).sort((a, b) => a.txn.tindex - b.txn.tindex);
}

export async function checkEdit(ledger: HookLedger, edit: AgentEdit) {
  const before = inSourceOrder(edit.before);
  const oldIds = new Set(before.map(({ id }) => id));
  const positions = new Map<string, number>();
  for (const { id } of inSourceOrder(ledger)) {
    if (oldIds.has(id)) positions.set(id, positions.size);
  }

  // Ignore insertions and line shifts. A retained assertion must still have
  // the same retained entries before it, regardless of their internal order.
  const affected: string[] = [];
  let retained = 0, furthest = -1;
  for (const { id, location, txn } of before) {
    const position = positions.get(id);
    if (txn.tpostings.some((p) => p.pbalanceassertion != null) &&
        (position === undefined || position !== retained || furthest > position)) {
      affected.push(location);
    }
    if (position !== undefined) {
      retained++;
      furthest = Math.max(furthest, position);
    }
  }
  if (!affected.length) return;

  // Bind the user's approval to this file and this exact proposed change.
  const code = createHash("sha256").update(edit.file).update("\0").update(edit.before.files.get(edit.file) ?? "")
    .update("\0").update(ledger.files.get(edit.file) ?? "").digest("hex").slice(0, 10);
  const approval = `approve assertion ${code}`;
  if ((await edit.userMessage())?.trim() !== approval) {
    throw new Error(`Protected assertion at ${affected.join(", ")}. Explain the exact change and ask the user to reply '${approval}' to authorise this edit.`);
  }
}
