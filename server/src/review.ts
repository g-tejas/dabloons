/**
 * A comment left on a pending transaction in the app's review: the agent acts
 * on it in a background run (same agent, instructions and tools as the chat, but
 * not in the chat). Nothing is tracked: the edited transaction stays pending,
 * so it shows up in review again.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Agent } from "./agent.ts";
import { appPrompt } from "./instructions.ts";
import { EditError } from "./journal.ts";
import type { Ledger } from "./ledger/ledger.ts";
import { log } from "./log.ts";

export async function commentOnTransaction(agent: Agent, ledger: Ledger, id: string, revision: string, comment: string): Promise<string> {
  const snapshot = await ledger.current();
  if (!snapshot) throw new EditError("The ledger has not been built yet", 503);
  const db = snapshot.connect();
  let row: { source_file: string; source_line: number; revision: string } | undefined;
  try {
    row = db.prepare("SELECT source_file, source_line, revision FROM transactions WHERE id = ?").get(id) as typeof row;
  } finally {
    db.close();
  }
  if (!row) throw new EditError(`No transaction ${id}`, 404);
  if (row.revision !== revision) throw new EditError("The transaction changed since it was loaded; refresh and try again", 409);

  // The transaction as written: its header line and the indented lines under it.
  const lines = readFileSync(join(ledger.root, row.source_file), "utf8").split("\n");
  const entry = [lines[row.source_line - 1]];
  for (let i = row.source_line; i < lines.length && /^\s+\S/.test(lines[i]); i++) entry.push(lines[i]);

  const run = await agent.startTask(appPrompt("Transaction review", {
    where: `${row.source_file}:${row.source_line}`,
    entry: entry.join("\n"),
    comment: comment.trim(),
  }));
  log.info(`review comment on ${row.source_file}:${row.source_line} → agent run ${run}`);
  void agent
    .finishTask(run)
    .then(({ reply, failure }) =>
      failure
        ? log.warn(`review comment run ${run} failed: ${failure}`)
        : log.info(`review comment run ${run} done: ${reply.replace(/\s+/g, " ").slice(0, 300)}`),
    )
    .catch((error) => log.warn(`review comment run ${run}: ${error}`));
  return run;
}
