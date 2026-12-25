/**
 * The ledger as served: finance.sqlite built in memory from the journal files.
 *
 * The journal files in the money checkout are the only source of truth. A
 * snapshot is the database built from one version of them; its version is a
 * hash of every file hledger reads. A build takes about a second, so the
 * current snapshot is cached and rebuilt only when a file changes (checked
 * with stat calls; contents are hashed only when a stat changes).
 *
 * Each new snapshot is also written to disk for Grafana, whose SQLite plugin
 * can only read a file.
 */
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { log } from "../log.ts";
import { build, checkLedger, hledger, LedgerError, SCHEMA_VERSION } from "./build.ts";
import { hookFiles, runHooks } from "./hooks.ts";
import { readSettings, settingsPath } from "../settings.ts";

export class Snapshot {
  readonly data: Uint8Array;
  readonly meta: Record<string, string>;
  /** Pending (`!`) transactions, the review queue, by revision. */
  readonly pending: Set<string>;

  constructor(data: Uint8Array) {
    this.data = data;
    const db = this.connect();
    try {
      this.meta = Object.fromEntries(
        (db.prepare("SELECT key, value FROM meta").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]),
      );
      this.pending = new Set(
        (db.prepare("SELECT revision FROM transactions WHERE mark = '!'").all() as { revision: string }[]).map((r) => r.revision),
      );
    } finally {
      db.close();
    }
  }

  get version(): string {
    return this.meta.version ?? "";
  }

  summary() {
    return {
      version: this.version,
      loaded_at: this.meta.loaded_at,
      schema_version: this.meta.schema_version,
      size: this.data.length,
      pending: this.pending.size,
    };
  }

  /** A private, read-only in-memory copy of the database. */
  connect(): DatabaseSync {
    const db = new DatabaseSync(":memory:");
    db.deserialize(this.data);
    db.exec("PRAGMA query_only = ON");
    return db;
  }
}

type Stamp = string;

/** Today, local time (YYYY-MM-DD). */
const today = () => new Date().toLocaleDateString("sv");

export class Ledger {
  readonly journal: string;
  readonly bin: string;
  readonly publish: string | undefined;
  readonly hooksDir: string | undefined;
  error: string | null = null;
  #files: string[] = [];
  #journalFiles: string[] = [];
  #stamp: Stamp | null = null;
  #version = "";
  #snapshot: Snapshot | null = null;
  #running: Promise<Snapshot | null> | null = null;
  #listeners = new Set<(previous: Snapshot | null, next: Snapshot) => void>();
  #errorListeners = new Set<(error: string | null) => void>();

  constructor(journal: string, options: { hledger?: string; publish?: string; hooksDir?: string } = {}) {
    this.hooksDir = options.hooksDir;
    this.journal = journal;
    this.bin = options.hledger ?? "hledger";
    this.publish = options.publish;
  }

  static fromEnv(): Ledger {
    return new Ledger(process.env.DABLOONS_JOURNAL ?? "/ledger/.hledger.journal", {
      hledger: process.env.DABLOONS_HLEDGER,
      hooksDir: process.env.DABLOONS_HOOKS_DIR,
      publish: process.env.DABLOONS_PUBLISH_SQLITE || undefined,
    });
  }

  get root(): string {
    return dirname(this.journal);
  }

  /** The build's checks on the journal as it is now: hledger's message for the first failure, or null. */
  async check(): Promise<string | null> {
    try {
      await checkLedger(this.bin, this.journal, hookFiles(this.hooksDir));
      return null;
    } catch (error) {
      if (error instanceof LedgerError) return error.message;
      throw error;
    }
  }

  /** Called after every new snapshot (not for failed builds). */
  onChange(listener: (previous: Snapshot | null, next: Snapshot) => void): void {
    this.#listeners.add(listener);
  }

  /** Called when the journal stops building (with why) and when it builds again (null). */
  onError(listener: (error: string | null) => void): void {
    this.#errorListeners.add(listener);
  }

  #setError(error: string | null): void {
    if (this.error === error) return;
    this.error = error;
    for (const listener of this.#errorListeners) {
      try {
        listener(error);
      } catch (cause) {
        log.warn(`ledger error listener failed: ${cause}`);
      }
    }
  }

  async #listFiles(): Promise<string[]> {
    try {
      this.#journalFiles = (await hledger(this.bin, this.journal, ["files"])).split("\n").filter((line) => line.trim());
    } catch {
      // A journal that does not parse lists no files: keep watching the ones it
      // had, so a fix in any of them is noticed.
      if (!this.#journalFiles.includes(this.journal)) this.#journalFiles.push(this.journal);
    }
    return this.#journalFiles;
  }

  #statStamp(files: string[]): Stamp {
    // Directories too, so a new month file matched by an include glob counts.
    const paths = [...new Set([...files, ...files.map((f) => dirname(f)), ...(this.hooksDir ? [this.hooksDir] : [])])].sort();
    // And the day: what is due (subscriptions) changes with it.
    return `${today()}\n` + paths
      .map((path) => {
        try {
          const st = statSync(path, { bigint: true });
          return `${path}:${st.mtimeNs}:${st.size}:${st.ino}`;
        } catch {
          return `${path}:missing`;
        }
      })
      .join("\n");
  }

  #contentVersion(files: string[]): string {
    const digest = createHash("sha256");
    digest.update(`${SCHEMA_VERSION}\0${today()}\0`);
    for (const path of [...files].sort()) {
      let content: Buffer;
      try {
        content = readFileSync(path);
      } catch {
        continue;
      }
      digest.update(relative(this.root, path));
      digest.update("\0");
      digest.update(createHash("sha256").update(content).digest());
    }
    return digest.digest("hex").slice(0, 16);
  }

  /**
   * The snapshot for the journal as it is now, rebuilding it if a file changed.
   * If the journal does not build (a failing balance assertion, say), the
   * previous snapshot is kept and `error` says why. Concurrent callers share one
   * check.
   */
  current(): Promise<Snapshot | null> {
    this.#running ??= this.#refresh().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #refresh(): Promise<Snapshot | null> {
    if (this.#snapshot && this.#files.length && this.#statStamp(this.#files) === this.#stamp) return this.#snapshot;
    // The settings file counts as one of the files: groups and the currency shape the build.
    const hooks = hookFiles(this.hooksDir);
    const files = [...(await this.#listFiles()), ...(settingsPath() ? [settingsPath()] : []), ...hooks];
    const stamp = this.#statStamp(files);
    const version = this.#contentVersion(files);
    this.#files = files;
    this.#stamp = stamp;
    if (version === this.#version && (this.#snapshot || this.error)) return this.#snapshot;
    const started = performance.now();
    let snapshot: Snapshot;
    try {
      snapshot = new Snapshot(await build(this.journal, version, this.bin, readSettings(), hooks));
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error;
      if (this.error !== error.message) log.warn(`ledger ${version} does not build; keeping the previous one: ${error.message}`);
      this.#setError(error.message);
      this.#version = version;
      return this.#snapshot;
    }
    const previous = this.#snapshot;
    this.#version = version;
    this.#snapshot = snapshot;
    this.#setError(null);
    log.info(
      `built ledger ${version} in ${((performance.now() - started) / 1000).toFixed(1)}s ` +
        `(${snapshot.data.length >> 10} KiB, ${snapshot.pending.size} pending)`,
    );
    this.#writePublish(snapshot);
    void runHooks(hooks, async (hook) => hook.afterBuild?.(snapshot)).catch((error) => log.warn(`afterBuild: ${error}`));
    for (const listener of this.#listeners) {
      try {
        listener(previous, snapshot);
      } catch (error) {
        log.warn(`ledger listener failed: ${error}`);
      }
    }
    return snapshot;
  }

  #writePublish(snapshot: Snapshot): void {
    if (!this.publish) return;
    try {
      mkdirSync(dirname(this.publish), { recursive: true });
      const tmp = join(dirname(this.publish), `.${process.pid}.tmp`);
      writeFileSync(tmp, snapshot.data);
      chmodSync(tmp, 0o644);
      // Atomic swap: readers of the directory never see a partial file.
      renameSync(tmp, this.publish);
    } catch (error) {
      log.warn(`could not write ${this.publish}: ${error}`);
    }
  }

  /** The current snapshot once its version differs from `version`, or at timeout. */
  async waitForChange(version: string, timeoutMs: number, signal?: AbortSignal): Promise<Snapshot | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const snapshot = await this.current();
      if ((snapshot && snapshot.version !== version) || Date.now() >= deadline || signal?.aborted) return snapshot;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  /** Check for changes every `intervalMs`, so Grafana and listeners follow edits without requests. */
  watch(intervalMs = 2000): () => void {
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try {
        await this.current();
      } catch (error) {
        log.warn(`ledger watch failed: ${error}`);
      }
      if (!stopped) setTimeout(tick, intervalMs);
    };
    void tick();
    return () => {
      stopped = true;
    };
  }
}
