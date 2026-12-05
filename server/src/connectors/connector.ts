/**
 * Connectors: how outside data (email, brokerage reports, ...) reaches the
 * ledger. A connector only knows its source: it fetches what is new and says
 * how the agent should see it. The host (below) does everything else, the same
 * way for every connector:
 *
 *   wake (startup, every `everyMinutes`, or the connector's own `watch` push)
 *     → fetch(cursor)            new items since the last cursor
 *     → key / filter             drop repeats and items that need no agent
 *     → queue (on disk)          the cursor moves on; the items wait their turn
 *     → agent run                one durable pi-durable task per batch, with
 *                                instructions + context + notes + the items
 *     → afterRun                 the queue drops the batch; on failure it is
 *                                retried (3 attempts), then dropped with a push
 *
 * State lives in data/connectors/<name>/: state.json (cursor, queue, the run in
 * flight, recent keys) and notes.md (the agent's memory between runs, when the
 * connector asks for it). A run in flight survives a restart: the durable task
 * finishes and the host picks up its result.
 *
 * Connectors also extend the agent itself (`agent`): tools and a prompt
 * section for every conversation, the chat included, or a whole pi-durable
 * extension for hooks and wraps.
 *
 * Adding a source: write a `Connector` in this directory and list it in
 * connectors/index.ts.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { section, type Extension, type ToolRegistration } from "@earendil-works/pi-durable";

import type { Agent } from "../agent.ts";
import type { Ledger } from "../ledger/ledger.ts";
import { log } from "../log.ts";
import type { Notifier, PushMessage } from "../push.ts";

/** What a connector's hooks get. */
export type ConnectorContext = {
  /** data/connectors/<name>: the connector's own files. */
  dir: string;
  /** The agent's notes file for this connector (data/connectors/<name>/notes.md). */
  notesPath: string;
  ledger: Ledger;
  notify: (message: PushMessage) => Promise<number>;
  log: { info: (message: string) => void; warn: (message: string) => void };
  /** When the last fetch succeeded, if ever. */
  lastSync: Date | null;
};

export type Fetched<Item, Cursor> = { items: Item[]; cursor: Cursor };

export interface Connector<Item = unknown, Cursor = unknown, Config = unknown> {
  /** Lowercase ID: names its data directory and log lines. */
  readonly name: string;
  /** Shown in the app's sources list ("Fastmail", "Interactive Brokers"). */
  readonly label: string;

  /** Its settings from the environment, or null when it is not set up (the connector is then off). */
  configure(env: NodeJS.ProcessEnv): Config | null;

  // --- when to look -----------------------------------------------------------------
  /** Look for new data this often (minutes). Also on startup and on every `watch` wake. */
  readonly everyMinutes?: number;
  /** Push from the source: call `wake()` when it has news. Returns a stop function. */
  watch?(config: Config, wake: () => void, ctx: ConnectorContext): () => void;

  // --- what is new --------------------------------------------------------------------
  /**
   * Items new since `cursor` (undefined on the first run), oldest first, and the
   * cursor after them. Items must be JSON (they wait in state.json).
   */
  fetch(config: Config, cursor: Cursor | undefined, ctx: ConnectorContext): Promise<Fetched<Item, Cursor>>;
  /** A stable ID per item; items whose key was seen before are dropped. */
  key(item: Item): string;
  /** False: the agent never sees it (spam, sent mail, ...). */
  filter?(item: Item, ctx: ConnectorContext): boolean;

  // --- how the agent sees it ------------------------------------------------------------
  /** What the agent should do with the items: the head of every task. */
  instructions(ctx: ConnectorContext): string;
  /** One item as text for the agent. */
  render(item: Item, ctx: ConnectorContext): string;
  /** Extra context for a task, after the instructions (current positions, ...). */
  context?(config: Config, items: Item[], ctx: ConnectorContext): Promise<string>;
  /** Give the agent a notes file it keeps between runs (shown in every task). */
  readonly notes?: boolean;
  /** Items per agent run (default 30). */
  readonly batch?: number;

  // --- hooks around a run -------------------------------------------------------------
  beforeRun?(items: Item[], ctx: ConnectorContext): Promise<void>;
  afterRun?(result: { items: Item[]; reply: string; failure?: string }, ctx: ConnectorContext): Promise<void>;

  // --- the agent, everywhere ------------------------------------------------------------
  /** Tools and a prompt section in every conversation (the chat too); `extension` for anything else pi-durable allows. */
  agent?(config: Config): { tools?: ToolRegistration[]; prompt?: string; extension?: Extension };
}

/** What the app shows per source. */
export type SourceStatus = {
  name: string;
  label: string;
  ok: boolean;
  /** Last successful fetch. */
  lastSync: string | null;
  error: string | null;
  /** Items waiting for the agent, and whether a run is going. */
  queued: number;
  running: boolean;
};

type State<Item, Cursor> = {
  cursor?: Cursor;
  queue: Item[];
  /** Keys handled recently (newest last), so a repeat is dropped. */
  seen: string[];
  inflight?: { run: string; keys: string[] };
  /** Failed runs of the batch starting with `key`. */
  attempts?: { key: string; count: number };
  lastSync?: string;
  lastError?: string | null;
};

const MAX_ATTEMPTS = 3;
const SEEN = 5000;

/** Runs one connector. */
class Runner<Item, Cursor, Config> {
  readonly connector: Connector<Item, Cursor, Config>;
  readonly #config: Config;
  readonly #agent: Agent;
  readonly #ctx: ConnectorContext;
  readonly #statePath: string;
  readonly #onStatus: () => void;
  #busy = false;
  #again = false;
  #stops: (() => void)[] = [];

  constructor(connector: Connector<Item, Cursor, Config>, config: Config, host: { agent: Agent; ledger: Ledger; notifier: Notifier; dataDir: string; onStatus: () => void }) {
    this.connector = connector;
    this.#config = config;
    this.#agent = host.agent;
    this.#onStatus = host.onStatus;
    const dir = join(host.dataDir, "connectors", connector.name);
    mkdirSync(dir, { recursive: true });
    this.#statePath = join(dir, "state.json");
    const prefix = `${connector.name}: `;
    this.#ctx = {
      dir,
      notesPath: join(dir, "notes.md"),
      ledger: host.ledger,
      notify: (message) => host.notifier.send(message),
      log: { info: (m) => log.info(prefix + m), warn: (m) => log.warn(prefix + m) },
      lastSync: null,
    };
  }

  start(): void {
    const wake = () => void this.tick();
    wake();
    if (this.connector.everyMinutes) {
      const timer = setInterval(wake, this.connector.everyMinutes * 60_000);
      this.#stops.push(() => clearInterval(timer));
    }
    if (this.connector.watch) this.#stops.push(this.connector.watch(this.#config, wake, this.#ctx));
  }

  stop(): void {
    for (const stop of this.#stops) stop();
    this.#stops = [];
  }

  status(): SourceStatus {
    const state = this.#load();
    return {
      name: this.connector.name,
      label: this.connector.label,
      ok: !state.lastError,
      lastSync: state.lastSync ?? null,
      error: state.lastError ?? null,
      queued: state.queue.length,
      running: Boolean(state.inflight),
    };
  }

  /** Fetch, then work through the queue. Wakes while busy run once more afterwards. */
  async tick(): Promise<void> {
    if (this.#busy) {
      this.#again = true;
      return;
    }
    this.#busy = true;
    try {
      do {
        this.#again = false;
        const state = this.#load();
        if (state.inflight) await this.#finish(state);
        await this.#fetch(state);
        while (state.queue.length) await this.#run(state);
      } while (this.#again);
    } catch (error) {
      this.#ctx.log.warn(error instanceof Error ? error.message : String(error));
    } finally {
      this.#busy = false;
    }
  }

  async #fetch(state: State<Item, Cursor>): Promise<void> {
    const { connector } = this;
    this.#ctx.lastSync = state.lastSync ? new Date(state.lastSync) : null;
    let fetched: Fetched<Item, Cursor>;
    try {
      fetched = await connector.fetch(this.#config, state.cursor, this.#ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (state.lastError !== message) this.#ctx.log.warn(`fetch failed: ${message}`);
      state.lastError = message;
      this.#save(state);
      return;
    }
    const seen = new Set([...state.seen, ...state.queue.map((item) => connector.key(item))]);
    const fresh = fetched.items.filter((item) => {
      const key = connector.key(item);
      if (seen.has(key)) return false;
      seen.add(key);
      if (connector.filter && !connector.filter(item, this.#ctx)) {
        state.seen.push(key);
        return false;
      }
      return true;
    });
    state.queue.push(...fresh);
    state.seen = state.seen.slice(-SEEN);
    state.cursor = fetched.cursor;
    state.lastSync = new Date().toISOString();
    state.lastError = null;
    this.#save(state);
    if (fresh.length) this.#ctx.log.info(`${fresh.length} new item(s)`);
  }

  async #run(state: State<Item, Cursor>): Promise<void> {
    const { connector } = this;
    const items = state.queue.slice(0, connector.batch ?? 30);
    await connector.beforeRun?.(items, this.#ctx);
    const run = await this.#agent.startTask(await this.#task(items));
    state.inflight = { run, keys: items.map((item) => connector.key(item)) };
    this.#save(state);
    this.#ctx.log.info(`${items.length} item(s) → agent run ${run}`);
    await this.#finish(state);
  }

  /** Wait for the run in flight; success drops its items from the queue, failure retries them. */
  async #finish(state: State<Item, Cursor>): Promise<void> {
    const { connector } = this;
    const inflight = state.inflight!;
    const { reply, failure } = await this.#agent.finishTask(inflight.run);
    const keys = new Set(inflight.keys);
    const items = state.queue.filter((item) => keys.has(connector.key(item)));
    const attempts = failure ? (state.attempts?.key === inflight.keys[0] ? state.attempts.count : 0) + 1 : 0;
    state.inflight = undefined;
    if (failure && attempts < MAX_ATTEMPTS) {
      // Left in the queue: the next wake tries the batch again.
      state.attempts = { key: inflight.keys[0]!, count: attempts };
      state.lastError = `Agent run failed: ${failure}`;
      this.#save(state);
      throw new Error(`run ${inflight.run} failed (${failure}); trying again on the next wake`);
    }
    if (failure) {
      this.#ctx.log.warn(`run ${inflight.run} failed ${attempts} times (${failure}); dropping ${items.length} item(s)`);
      await this.#ctx
        .notify({ title: `${connector.label}: run failed`, body: `${items.length} item(s) were not read: ${failure}`.slice(0, 200) })
        .catch(() => undefined);
    } else {
      this.#ctx.log.info(`run ${inflight.run} done: ${reply.replace(/\s+/g, " ").slice(0, 300)}`);
    }
    await connector.afterRun?.({ items, reply, failure }, this.#ctx);
    state.queue = state.queue.filter((item) => !keys.has(connector.key(item)));
    state.seen = [...state.seen, ...inflight.keys].slice(-SEEN);
    state.attempts = undefined;
    if (!failure) state.lastError = null;
    this.#save(state);
  }

  async #task(items: Item[]): Promise<string> {
    const { connector } = this;
    const parts = [connector.instructions(this.#ctx)];
    const context = await connector.context?.(this.#config, items, this.#ctx);
    if (context?.trim()) parts.push(context.trim());
    if (connector.notes) {
      let notes = "";
      try {
        notes = readFileSync(this.#ctx.notesPath, "utf8").trim();
      } catch {
        // first run
      }
      parts.push(
        `Your notes for ${connector.label} (${this.#ctx.notesPath}) are your memory between runs: keep them short and current, and remove what is done.\n` +
          `<notes path="${this.#ctx.notesPath}">\n${notes || "(empty: this is the first run)"}\n</notes>`,
      );
    }
    parts.push(`${items.length} new item(s) from ${connector.label}, oldest first:\n\n${items.map((item) => connector.render(item, this.#ctx)).join("\n\n")}`);
    return parts.join("\n\n");
  }

  #load(): State<Item, Cursor> {
    try {
      const state = JSON.parse(readFileSync(this.#statePath, "utf8")) as State<Item, Cursor>;
      state.queue ??= [];
      state.seen ??= [];
      return state;
    } catch {
      return { queue: [], seen: [] };
    }
  }

  #save(state: State<Item, Cursor>): void {
    writeFileSync(`${this.#statePath}.tmp`, JSON.stringify(state, null, 2));
    renameSync(`${this.#statePath}.tmp`, this.#statePath);
    this.#onStatus();
  }
}

/** Every configured connector, started together; reports their status for the app. */
export class ConnectorHost {
  readonly #runners: Runner<unknown, unknown, unknown>[];
  readonly #listeners = new Set<(sources: SourceStatus[]) => void>();
  #last = "";

  private constructor(runners: Runner<unknown, unknown, unknown>[]) {
    this.#runners = runners;
  }

  /**
   * The agent extensions of every configured connector, for `Agent.open`
   * (the agent must exist before the host, which runs tasks on it).
   */
  static extensions(connectors: Connector<any, any, any>[], env = process.env): Extension[] {
    return connectors.flatMap((connector) => {
      const config = connector.configure(env);
      if (config === null || !connector.agent) return [];
      const { tools, prompt, extension } = connector.agent(config);
      const out: Extension[] = [];
      if (tools?.length || prompt) {
        out.push({
          name: `connector-${connector.name}`,
          tools,
          sections: prompt ? [section(`connector-${connector.name}`, () => prompt, { tag: false })] : undefined,
        });
      }
      if (extension) out.push(extension);
      return out;
    });
  }

  static start(connectors: Connector<any, any, any>[], host: { agent: Agent; ledger: Ledger; notifier: Notifier; dataDir: string }, env = process.env): ConnectorHost {
    let instance: ConnectorHost | undefined;
    const onStatus = () => {
      if (instance) instance.#emit();
    };
    const runners: Runner<unknown, unknown, unknown>[] = [];
    for (const connector of connectors) {
      const config = connector.configure(env);
      if (config === null) {
        log.info(`${connector.name}: not configured; off`);
        continue;
      }
      runners.push(new Runner(connector, config, { ...host, onStatus }));
    }
    instance = new ConnectorHost(runners);
    for (const runner of runners) {
      runner.start();
      log.info(`${runner.connector.name}: on${runner.connector.everyMinutes ? `, every ${runner.connector.everyMinutes} min` : ""}${runner.connector.watch ? ", with push" : ""}`);
    }
    return instance;
  }

  sources(): SourceStatus[] {
    return this.#runners.map((runner) => runner.status());
  }

  onChange(listener: (sources: SourceStatus[]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    const sources = this.sources();
    const json = JSON.stringify(sources);
    if (json === this.#last) return;
    this.#last = json;
    for (const listener of this.#listeners) listener(sources);
  }

  stop(): void {
    for (const runner of this.#runners) runner.stop();
  }
}
