import { createHash } from "node:crypto";
import { dirname, relative } from "node:path";
import type { AgentEdit, HookLedger } from "../src/ledger/hooks.ts";

// Match source blocks in journal order, ignoring line shifts but counting duplicates.
function entries(ledger: HookLedger) {
  const lines = new Map<string, string[]>();
  const occurrences = new Map<string, number>();
  return ledger.transactions.toSorted((a, b) => a.tindex - b.tindex).map((txn) => {
    const [start, end] = txn.tsourcepos;
    const file = relative(dirname(ledger.journal), start.sourceName);
    if (!lines.has(file)) lines.set(file, ledger.files.get(file)!.split(/\r?\n/));
    // Without a trailing newline, hledger ends on the last posting itself.
    const stop = end.sourceColumn === 1 ? end.sourceLine - 1 : end.sourceLine;
    const text = lines.get(file)!.slice(start.sourceLine - 1, stop).join("\n");
    const key = `${file}\0${text}`;
    const n = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, n);
    return { id: `${n}:${key}`, location: `${file}:${start.sourceLine}`, txn };
  });
}

export async function checkEdit(ledger: HookLedger, edit: AgentEdit) {
  const before = entries(edit.before);
  const oldIds = new Set(before.map(({ id }) => id));
  const positions = new Map<string, number>();
  for (const { id, location, txn } of entries(ledger)) {
    if (oldIds.has(id)) positions.set(id, positions.size);
    else if (txn.tstatus !== "Pending") throw new Error(`${location}: mark every new or edited transaction pending (!)`);
  }

  // An assertion must still have the same unchanged entries before it.
  const affected: string[] = [];
  let retained = 0, furthest = -1;
  for (const { id, location, txn } of before) {
    const position = positions.get(id);
    const moved = position === undefined || position !== retained || furthest > position;
    if (moved && txn.tpostings.some((p) => p.pbalanceassertion != null)) affected.push(location);
    if (position === undefined) continue;
    retained++;
    furthest = Math.max(furthest, position);
  }
  if (!affected.length) return;

  const code = createHash("sha256").update(edit.file).update("\0").update(edit.before.files.get(edit.file) ?? "")
    .update("\0").update(ledger.files.get(edit.file) ?? "").digest("hex").slice(0, 10);
  const approval = `approve assertion ${code}`;
  if ((await edit.userMessage())?.trim() !== approval) {
    throw new Error(`Protected assertion at ${affected.join(", ")}. Explain the exact change and ask the user to reply '${approval}' to authorise this edit.`);
  }
}
