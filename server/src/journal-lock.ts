/**
 * One writer at a time per ledger file. Everything that changes a journal runs
 * in this process: the agent's edit and write tools (agent.ts wraps them), the
 * app's confirms (journal.ts) and prices from the connectors (prices.ts). Each
 * takes the file's lock for its read-change-write, so none of them can
 * overwrite what another just wrote. Shell commands and edits by hand are not
 * covered; the agent changes journals with its edit and write tools only.
 */
import { realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const tails = new Map<string, Promise<unknown>>();

/** The file's path with symlinks resolved (also when the file does not exist yet). */
function canonical(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    try {
      return join(realpathSync(dirname(absolute)), absolute.slice(dirname(absolute).length + 1));
    } catch {
      return absolute;
    }
  }
}

/** Run `work` once every earlier writer of `path` is done. */
export async function withFileLock<T>(path: string, work: () => Promise<T> | T): Promise<T> {
  const key = canonical(path);
  const run = (tails.get(key) ?? Promise.resolve()).then(work);
  const tail = run.catch(() => undefined);
  tails.set(key, tail);
  try {
    return await run;
  } finally {
    if (tails.get(key) === tail) tails.delete(key);
  }
}
