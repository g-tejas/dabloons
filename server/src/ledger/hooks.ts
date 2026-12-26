import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Txn } from "./build.ts";
import type { Snapshot } from "./ledger.ts";

export class LedgerError extends Error {}

export interface HookLedger {
  journal: string;
  accounts: string[];
  transactions: Txn[];
  /** Source text keyed by path relative to the root journal. */
  files: Map<string, string>;
}

export interface AgentEdit {
  file: string;
  before: HookLedger;
  /** Latest direct app input, not a connector prompt or the agent's own text. */
  userMessage: () => Promise<string | undefined>;
}

/** Read the supplied ledger, not the live files: a write may still be staged. */
interface Hook {
  /** Throw to reject a build, staged write or CLI check after hledger validation. */
  check?(ledger: HookLedger): void | Promise<void>;
  /** Agent edits only, not review confirmations or connector price updates. */
  checkEdit?(ledger: HookLedger, edit: AgentEdit): void | Promise<void>;
  /** The snapshot is already published. Errors here cannot roll it back. */
  afterBuild?(snapshot: Snapshot): void | Promise<void>;
}

export function hookFiles(dir?: string): string[] {
  if (!dir) return [];
  try {
    return readdirSync(dir).filter((name) => /^[^._].*\.ts$/.test(name) && !name.endsWith(".d.ts"))
      .sort().map((name) => join(dir, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new LedgerError(`Cannot read hooks in ${dir}: ${error}`);
  }
}

export async function runHooks(paths: string[], run: (hook: Hook) => Promise<void>): Promise<void> {
  for (const path of paths) {
    try {
      const url = pathToFileURL(path);
      // Only the entry module reloads. Imported helpers stay cached until restart.
      url.search = createHash("sha256").update(readFileSync(path)).digest("hex");
      await run(await import(url.href));
    } catch (error) {
      throw new LedgerError(`${basename(path)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
