import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { withFileLock } from "../journal-lock.ts";
import { checkLedger, hookLedger, LedgerError } from "./build.ts";
import { hookFiles, type AgentEdit } from "./hooks.ts";
import type { Ledger } from "./ledger.ts";

/** Validate a private working copy. Neither the watcher nor a git timer sees a rejected edit. */
export function changeJournal<T>(ledger: Ledger, path: string, change: (candidate: string) => Promise<T> | T,
  userMessage?: AgentEdit["userMessage"]): Promise<T> {
  // Different files can affect the same assertion. Serialize the whole validation + rename.
  return withFileLock(ledger.journal, async () => {
    const file = relative(ledger.root, path);
    if (!file || file.startsWith("../")) throw new LedgerError("Journal edits must stay inside the ledger directory");
    const hooks = hookFiles(ledger.hooksDir);
    const before = await hookLedger(ledger.bin, ledger.journal);
    const dir = mkdtempSync(join(tmpdir(), "dabloons-"));
    const candidate = join(dir, file);
    const staged = join(dir, basename(ledger.journal));
    try {
      for (const [name, text] of before.files) {
        if (name.startsWith("../")) throw new LedgerError("Staged edits require journal includes within the ledger directory");
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), text);
      }
      if (!before.files.has(file) && existsSync(path)) throw new LedgerError(`${file} is not included in this ledger`);
      mkdirSync(dirname(candidate), { recursive: true });
      const result = await change(candidate);
      const text = readFileSync(candidate, "utf8");
      if (text === before.files.get(file)) return result;
      await checkLedger(ledger.bin, staged, hooks, { changed: file, edit: userMessage ? { file, before, userMessage } : undefined });
      for (const [name, original] of before.files) {
        if (readFileSync(join(ledger.root, name), "utf8") !== original) throw new LedgerError(`${name} changed during validation; retry`);
      }
      if (!before.files.has(file) && existsSync(path)) throw new LedgerError(`${file} was created during validation; retry`);
      mkdirSync(dirname(path), { recursive: true });
      const temp = `${path}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temp, text, { flag: "wx", mode: existsSync(path) ? statSync(path).mode : 0o600 });
        renameSync(temp, path);
      } finally {
        rmSync(temp, { force: true });
      }
      return result;
    } catch (error) {
      if (error instanceof Error) error.message = error.message.replaceAll(dir, ledger.root);
      throw error;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
