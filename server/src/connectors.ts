/**
 * Connectors: how outside data (email, brokerage reports, ...) reaches the
 * ledger. Every .ts file in the connectors directory (<home>/connectors, by
 * default ~/.dabloons/connectors) is one connector (its file name is its name),
 * loaded at startup and again whenever the file changes, so the agent can write
 * new ones and they run at once. There is no other kind: the ones that come
 * with dabloons (server/connectors/ here) are only copied in when the directory
 * is first made, and are the user's from then on. A connector only knows its
 * source: what credentials it needs, how to fetch what is new, and how the
 * agent should see it. The host (below) does everything else, the same way for
 * every connector:
 *
 *   on (settings `connectors`)    → only the connectors the user turned on run;
 *                                  a new one starts off, and saving its
 *                                  credentials in the app turns it on
 *   credentials (set in the app)  → it runs once every required one is set too
 *   wake (startup, every `everyMinutes`, or the connector's own `watch` push)
 *     → fetch(cursor)            new items since the last cursor
 *     → key / filter             drop repeats and items that need no agent
 *     → queue (on disk)          the cursor moves on; the items wait their turn
 *     → agent run                one durable pi-durable task per batch, with
 *                                instructions + context + the items
 *     → afterRun                 the queue drops the batch; on failure it is
 *                                retried (3 attempts), then dropped with a push
 *
 * State lives in <data>/connectors/<name>/state.json (cursor, queue, the run in
 * flight, recent keys). A run in flight survives a restart. What the agent
 * needs to remember between runs it keeps in its instructions file (--agent-md).
 *
 * Connectors also extend the agent (`agent`): tools and a prompt section in
 * every conversation, the chat included, or a whole pi-durable extension.
 *
 * A connector imports packages (the agent's tool helpers) and the types here
 * as if it were part of the server: bare imports from the connectors directory
 * resolve from this package, wherever the directory is.
 *
 * server/connectors/README.md is the guide for writing one.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unwatchFile, watch, watchFile, writeFileSync } from "node:fs";
import { isBuiltin, registerHooks } from "node:module";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { section, type Extension, type ToolRegistration } from "@earendil-works/pi-durable";

import type { Agent } from "./agent.ts";
import type { CredentialStore } from "./credentials.ts";
import type { Ledger } from "./ledger/ledger.ts";
import { log } from "./log.ts";
import type { Notifier, PushMessage } from "./push.ts";
import { connectorsOn, setConnectorsOn, settingsPath } from "./settings.ts";

/** One credential a connector needs; the app shows a field for it. */
/** The user's settings (home currency, ...) and writing market prices into the ledger, for connectors. */
export { readSettings } from "./settings.ts";
export { appendPrices, type Price } from "./prices.ts";

export type CredentialSpec = {
  key: string;
  label: string;
  /** Write-only in the app (shown as set or not, never read back). */
  secret?: boolean;
  /** Not needed for the connector to run. */
  optional?: boolean;
  /** Where to get it, shown under the field. */
  help?: string;
  /** An environment variable that also provides it (the stored value wins). */
  env?: string;
};

/** What a connector's hooks get. */
export type ConnectorContext = {
  /** <data>/connectors/<name>: the connector's own files. */
  dir: string;
  ledger: Ledger;
  notify: (message: PushMessage) => Promise<number>;
  log: { info: (message: string) => void; warn: (message: string) => void };
  /** When the last fetch succeeded, if ever. */
  lastSync: Date | null;
};

export type Fetched<Item, Cursor> = { items: Item[]; cursor: Cursor };

/** The credentials' values by key, as `configure` gets them. */
export type Credentials = Record<string, string>;

export interface Connector<Item = unknown, Cursor = unknown, Config = Credentials> {
  /** Shown in the app ("Fastmail", "Interactive Brokers"). */
  readonly label: string;
  /** One line for the app: what it reads and what the agent does with it. */
  readonly description?: string;

  // --- what it needs ------------------------------------------------------------------
  readonly credentials?: CredentialSpec[];
  /** Turn the credential values into the connector's config (default: the values as they are). */
  configure?(credentials: Credentials): Config;

  // --- when to look -----------------------------------------------------------------
  /** Look for new data this often (minutes). Also on startup and on every `watch` wake. */
  readonly everyMinutes?: number;
  /** Offer a manual refresh in Settings while this connector is enabled. */
  readonly manualRefresh?: boolean;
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
  /** False: the agent never sees it (spam, sent mail, rows from before the first run, ...). */
  filter?(item: Item, ctx: ConnectorContext): boolean;

  // --- how the agent sees it ------------------------------------------------------------
  /** What the agent should do with the items: the head of every task. */
  instructions(ctx: ConnectorContext): string;
  /** One item as text for the agent. */
  render(item: Item, ctx: ConnectorContext): string;
  /** Extra context for a task, after the instructions (current positions, ...). */
  context?(config: Config, items: Item[], ctx: ConnectorContext): Promise<string>;
  /** Items per agent run (default 30). */
  readonly batch?: number;

  // --- hooks around a run -------------------------------------------------------------
  beforeRun?(items: Item[], ctx: ConnectorContext): Promise<void>;
  afterRun?(result: { items: Item[]; reply: string; failure?: string }, ctx: ConnectorContext): Promise<void>;

  // --- the agent, everywhere ------------------------------------------------------------
  /** Tools and a prompt section in every conversation (the chat too); `extension` for anything else pi-durable allows. */
  agent?(config: Config): { tools?: ToolRegistration[]; prompt?: string; extension?: Extension };
}

/** A connector as the app sees it. */
export type ConnectorStatus = {
  name: string;
  label: string;
  description: string;
  /** Only the AI agent advertises provider choices. No credentials travel here. */
  providers?: { id: string; label: string; ready: boolean; selected: boolean; model: { id: string; name: string } }[];
  /** The user turned it on (settings `connectors`). */
  on: boolean;
  /** On, and every required credential is set, so it runs. */
  enabled: boolean;
  ok: boolean;
  /** Last successful fetch. */
  lastSync: string | null;
  /** The last fetch or run error, or why the file does not load. */
  error: string | null;
  /** Items waiting for the agent, and whether a run is going. */
  queued: number;
  running: boolean;
  /** Omitted when the connector does not offer manual refresh. */
  refresh?: "idle" | "busy";
  /** What it needs: each credential, whether it is set, and the value of non-secret ones. */
  credentials: (CredentialSpec & { set: boolean; value?: string })[];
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

type Host = { agent: Agent; ledger: Ledger; notifier: Notifier; dataDir: string; onStatus: () => void };

function context(name: string, host: Host): ConnectorContext {
  const dir = join(host.dataDir, "connectors", name);
  mkdirSync(dir, { recursive: true });
  const prefix = `${name}: `;
  return {
    dir,
    ledger: host.ledger,
    notify: (message) => host.notifier.send(message),
    log: { info: (m) => log.info(prefix + m), warn: (m) => log.warn(prefix + m) },
    lastSync: null,
  };
}

function loadState<Item, Cursor>(path: string): State<Item, Cursor> {
  try {
    const state = JSON.parse(readFileSync(path, "utf8")) as State<Item, Cursor>;
    state.queue ??= [];
    state.seen ??= [];
    return state;
  } catch {
    return { queue: [], seen: [] };
  }
}

/** Runs one connector. */
class Runner<Item, Cursor, Config> {
  readonly name: string;
  readonly connector: Connector<Item, Cursor, Config>;
  readonly #config: Config;
  readonly #agent: Agent;
  readonly #ctx: ConnectorContext;
  readonly #statePath: string;
  readonly #onStatus: () => void;
  #busy = false;
  #again = false;
  #stopped = false;
  #stops: (() => void)[] = [];

  constructor(name: string, connector: Connector<Item, Cursor, Config>, config: Config, host: Host) {
    this.name = name;
    this.connector = connector;
    this.#config = config;
    this.#agent = host.agent;
    this.#onStatus = host.onStatus;
    this.#ctx = context(name, host);
    this.#statePath = join(this.#ctx.dir, "state.json");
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
    this.#stopped = true;
    for (const stop of this.#stops) stop();
    this.#stops = [];
  }

  get busy(): boolean {
    return this.#busy;
  }

  /** Fetch, then work through the queue. Wakes while busy run once more afterwards. */
  async tick(): Promise<void> {
    if (this.#busy) {
      this.#again = true;
      return;
    }
    this.#busy = true;
    try {
      if (this.connector.manualRefresh) this.#onStatus();
      do {
        this.#again = false;
        const state = this.#load();
        if (state.inflight) await this.#finish(state);
        if (this.#stopped) return;
        await this.#fetch(state);
        while (state.queue.length && !this.#stopped) await this.#run(state);
      } while (this.#again && !this.#stopped);
    } catch (error) {
      this.#ctx.log.warn(error instanceof Error ? error.message : String(error));
    } finally {
      this.#busy = false;
      if (this.connector.manualRefresh) this.#onStatus();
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
    const run = await this.#agent.startTask(await task(connector, this.#config, items, this.#ctx));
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

  #load(): State<Item, Cursor> {
    return loadState(this.#statePath);
  }

  #save(state: State<Item, Cursor>): void {
    writeFileSync(`${this.#statePath}.tmp`, JSON.stringify(state, null, 2));
    renameSync(`${this.#statePath}.tmp`, this.#statePath);
    this.#onStatus();
  }
}

/** The agent's task for a batch: instructions, context, then the items. */
async function task<Item, Cursor, Config>(connector: Connector<Item, Cursor, Config>, config: Config, items: Item[], ctx: ConnectorContext): Promise<string> {
  const parts = [connector.instructions(ctx)];
  const extra = await connector.context?.(config, items, ctx);
  if (extra?.trim()) parts.push(extra.trim());
  parts.push(`${items.length} new item(s) from ${connector.label}, oldest first:\n\n${items.map((item) => connector.render(item, ctx)).join("\n\n")}`);
  return parts.join("\n\n");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyConnector = Connector<any, any, any>;
type Loaded = { name: string; file: string; connector?: AnyConnector; error?: string; runner?: Runner<unknown, unknown, unknown>; extensions: Extension[] };

/**
 * Every connector in the connectors directory: loads them, runs the ones whose
 * credentials are set, reloads a file when it changes, and reports status.
 */
export class ConnectorHost {
  readonly dir: string;
  readonly #host: Omit<Host, "onStatus">;
  readonly #credentials: CredentialStore;
  readonly #loaded = new Map<string, Loaded>();
  readonly #listeners = new Set<(connectors: ConnectorStatus[]) => void>();
  #last = "";
  #watcher: { close(): void } | undefined;
  #reloads = new Map<string, ReturnType<typeof setTimeout>>();
  /** The connectors that are on; undefined without a settings file, where the credentials alone decide. */
  #on: Set<string> | undefined;
  #settings = "";

  constructor(dir: string, host: Omit<Host, "onStatus">, credentials: CredentialStore) {
    this.dir = resolve(dir);
    this.#host = host;
    this.#credentials = credentials;
  }

  /** Load every connector and watch the directory for new and changed files. */
  async start(): Promise<void> {
    if (!existsSync(this.dir)) {
      mkdirSync(this.dir, { recursive: true });
      const examples = readdirSync(EXAMPLES_DIR).filter(isConnectorFile);
      for (const file of examples) copyFileSync(join(EXAMPLES_DIR, file), join(this.dir, file));
      log.info(`Started ${this.dir} with ${examples.join(", ")}`);
    }
    resolveFromServer(this.dir);
    this.#readOn();
    for (const file of readdirSync(this.dir)) if (isConnectorFile(file)) await this.#load(file, false);
    if (!this.#on && settingsPath()) {
      // The first start with the list: the ones that would have run (their credentials are set) stay on.
      const names = [...this.#loaded.values()].filter((loaded) => loaded.connector && this.#values(loaded.name, loaded.connector)).map((loaded) => loaded.name);
      try {
        setConnectorsOn(names);
        this.#on = new Set(names);
        log.info(`connectors on: ${names.join(", ") || "none"} (settings \`connectors\`)`);
      } catch (error) {
        log.warn(`could not save which connectors are on: ${error instanceof Error ? error.message : error}`);
      }
    }
    for (const loaded of this.#loaded.values()) this.#startRunner(loaded);
    // The list can be edited by hand (or by the agent) too.
    this.#settings = settingsPath();
    if (this.#settings) watchFile(this.#settings, { interval: 2000 }, () => this.#syncOn());
    this.#watcher = watch(this.dir, (_event, file) => {
      if (!file || !isConnectorFile(String(file))) return;
      const name = String(file);
      clearTimeout(this.#reloads.get(name));
      this.#reloads.set(name, setTimeout(() => void this.#load(name), 500));
    });
    this.#emit();
  }

  #isOn(name: string): boolean {
    return this.#on?.has(name) ?? true;
  }

  /** Read the list of connectors that are on from the settings; a file that does not parse keeps the last one. */
  #readOn(): void {
    try {
      const names = connectorsOn();
      if (names) this.#on = new Set(names);
    } catch (error) {
      log.warn(`connectors: ${error instanceof Error ? error.message : error}; keeping the last list of what is on`);
    }
  }

  /** The settings file changed: start or stop the connectors whose switch moved. */
  #syncOn(): void {
    const before = this.#on;
    this.#readOn();
    for (const loaded of [...this.#loaded.values()]) {
      if ((before?.has(loaded.name) ?? true) !== this.#isOn(loaded.name)) void this.#load(loaded.file);
    }
  }

  /** Manual taps join any active sync rather than queueing a second fetch. */
  refresh(name: string): void {
    const loaded = this.#loaded.get(name);
    if (!loaded?.connector?.manualRefresh) throw new ConnectorError("Manual refresh is unavailable", 422);
    if (!loaded.runner) throw new ConnectorError("This connector is not enabled", 409);
    if (!loaded.runner.busy) void loaded.runner.tick();
  }

  /** Turn a connector on or off (the app's switch). */
  switch(name: string, on: boolean): void {
    const loaded = this.#loaded.get(name);
    if (!loaded) throw new ConnectorError(`No connector ${name}`, 404);
    if (this.#isOn(name) === on) return;
    this.#saveOn(name, on);
    void this.#load(loaded.file);
  }

  #saveOn(name: string, on: boolean): void {
    if (!this.#on) throw new ConnectorError("The server has no settings file (--cfg) to keep which connectors are on", 500);
    const next = new Set(this.#on);
    if (on) next.add(name);
    else next.delete(name);
    setConnectorsOn([...next]);
    this.#on = next;
  }

  /** (Re)load one file: stop what ran, import it fresh, start it if it is on and has its credentials. */
  async #load(file: string, start = true): Promise<void> {
    const name = basename(file, ".ts");
    const previous = this.#loaded.get(name);
    previous?.runner?.stop();
    for (const extension of previous?.extensions ?? []) this.#host.agent.registry.uninstall(extension);
    const path = join(this.dir, file);
    if (!existsSync(path)) {
      this.#loaded.delete(name);
      log.info(`${name}: removed`);
      this.#emit();
      return;
    }
    const loaded: Loaded = { name, file, extensions: [] };
    this.#loaded.set(name, loaded);
    try {
      // A new URL per version: Node caches modules by URL.
      const module = (await import(`${pathToFileURL(path).href}?v=${statSync(path).mtimeMs}`)) as { default?: AnyConnector };
      const connector = module.default;
      if (!connector || typeof connector.fetch !== "function" || typeof connector.key !== "function" || typeof connector.render !== "function" || typeof connector.instructions !== "function") {
        throw new Error("The file's default export is not a connector (it needs label, fetch, key, render and instructions)");
      }
      loaded.connector = connector;
    } catch (error) {
      loaded.error = `Does not load: ${error instanceof Error ? error.message : String(error)}`;
      log.warn(`${name}: ${loaded.error}`);
      this.#emit();
      return;
    }
    if (start) this.#startRunner(loaded);
    this.#emit();
  }

  #values(name: string, connector: AnyConnector): Credentials | null {
    const values: Credentials = {};
    for (const spec of connector.credentials ?? []) {
      const value = this.#credentials.get(name, spec.key, spec.env);
      if (value) values[spec.key] = value;
      else if (!spec.optional) return null;
    }
    return values;
  }

  #startRunner(loaded: Loaded): void {
    const { name, connector } = loaded;
    if (!connector) return;
    if (!this.#isOn(name)) {
      log.info(`${name}: off`);
      return;
    }
    const values = this.#values(name, connector);
    if (!values) {
      log.info(`${name}: waiting for its credentials`);
      return;
    }
    let config: unknown;
    try {
      config = connector.configure ? connector.configure(values) : values;
    } catch (error) {
      loaded.error = `Configuration failed: ${error instanceof Error ? error.message : String(error)}`;
      return;
    }
    if (connector.agent) {
      const { tools, prompt, extension } = connector.agent(config);
      if (tools?.length || prompt) {
        loaded.extensions.push({
          name: `connector-${name}`,
          tools,
          sections: prompt ? [section(`connector-${name}`, () => prompt, { tag: false })] : undefined,
        });
      }
      if (extension) loaded.extensions.push(extension);
      for (const ext of loaded.extensions) this.#host.agent.registry.install(ext);
    }
    loaded.runner = new Runner(name, connector, config, { ...this.#host, onStatus: () => this.#emit() });
    loaded.runner.start();
    log.info(`${name}: on${connector.everyMinutes ? `, every ${connector.everyMinutes} min` : ""}${connector.watch ? ", with push" : ""}`);
  }

  /** Set credentials from the app (an empty value removes one) and restart the connector with them; setting one turns it on. */
  configure(name: string, values: Credentials): void {
    const loaded = this.#loaded.get(name);
    if (!loaded?.connector) throw new ConnectorError(`No connector ${name}`, 404);
    const known = new Set((loaded.connector.credentials ?? []).map((spec) => spec.key));
    const unknown = Object.keys(values).filter((key) => !known.has(key));
    if (unknown.length) throw new ConnectorError(`${name} has no credential ${unknown.join(", ")}`, 422);
    this.#credentials.set(name, values);
    log.info(`${name}: credentials updated (${Object.keys(values).join(", ")})`);
    if (this.#on && !this.#isOn(name) && Object.values(values).some(Boolean)) {
      this.#saveOn(name, true);
      log.info(`${name}: turned on`);
    }
    void this.#load(loaded.file);
  }

  /** A dry run for the agent: fetch from the start (or the saved cursor), render a few items; nothing is saved or booked. */
  async test(name: string, options: { fromStart?: boolean; limit?: number } = {}): Promise<string> {
    const loaded = this.#loaded.get(name);
    if (!loaded) throw new Error(`No connector ${name} in ${this.dir}`);
    if (!loaded.connector) throw new Error(loaded.error ?? "Not loaded");
    const { connector } = loaded;
    const values = this.#values(name, connector);
    if (!values) {
      const missing = (connector.credentials ?? []).filter((spec) => !spec.optional && !this.#credentials.isSet(name, spec.key, spec.env)).map((spec) => spec.key);
      return `Not run: the user has not set ${missing.join(", ")} yet (Settings → Connectors → ${connector.label} in the app).`;
    }
    const config = connector.configure ? connector.configure(values) : values;
    const ctx = context(name, { ...this.#host, onStatus: () => undefined });
    const state = loadState<unknown, unknown>(join(ctx.dir, "state.json"));
    const fetched = await connector.fetch(config, options.fromStart ? undefined : state.cursor, ctx);
    const kept = fetched.items.filter((item) => !connector.filter || connector.filter(item, ctx));
    const shown = kept.slice(0, options.limit ?? 5);
    return [
      `fetch returned ${fetched.items.length} item(s), ${kept.length} after filter; cursor after: ${JSON.stringify(fetched.cursor).slice(0, 300)}`,
      `keys: ${shown.map((item) => connector.key(item)).join(", ")}`,
      ...shown.map((item) => connector.render(item, ctx)),
    ].join("\n\n");
  }

  list(): ConnectorStatus[] {
    return [...this.#loaded.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((loaded) => {
        const { name, connector } = loaded;
        const state = loadState(join(this.#host.dataDir, "connectors", name, "state.json"));
        const error = loaded.error ?? state.lastError ?? null;
        return {
          name,
          label: connector?.label ?? name,
          description: connector?.description ?? "",
          on: this.#isOn(name),
          enabled: Boolean(loaded.runner),
          ok: !error,
          lastSync: state.lastSync ?? null,
          error,
          queued: state.queue.length,
          running: Boolean(state.inflight),
          refresh: connector?.manualRefresh && loaded.runner ? (loaded.runner.busy ? "busy" : "idle") : undefined,
          credentials: (connector?.credentials ?? []).map((spec) => ({
            ...spec,
            set: this.#credentials.isSet(name, spec.key, spec.env),
            value: spec.secret ? undefined : this.#credentials.get(name, spec.key, spec.env),
          })),
        };
      });
  }

  onChange(listener: (connectors: ConnectorStatus[]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    const list = this.list();
    const json = JSON.stringify(list);
    if (json === this.#last) return;
    this.#last = json;
    for (const listener of this.#listeners) listener(list);
  }

  stop(): void {
    this.#watcher?.close();
    if (this.#settings) unwatchFile(this.#settings);
    for (const loaded of this.#loaded.values()) loaded.runner?.stop();
  }
}

export class ConnectorError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** The connectors that come with dabloons, and the guide (README.md) for writing one. */
export const EXAMPLES_DIR = fileURLToPath(new URL("../connectors", import.meta.url));

/**
 * Bare imports (`@earendil-works/pi-durable`, `dabloons/connector`) from files
 * in `dir` resolve as if from this package, so a connector anywhere on disk
 * gets the server's packages without a node_modules of its own.
 */
function resolveFromServer(dir: string): void {
  const prefix = pathToFileURL(dir).href + "/";
  const server = new URL("../package.json", import.meta.url).href;
  registerHooks({
    resolve(specifier, context, next) {
      const bare = !/^(\.|\/|[a-z]+:)/.test(specifier) && !isBuiltin(specifier);
      return next(specifier, bare && context.parentURL?.startsWith(prefix) ? { ...context, parentURL: server } : context);
    },
  });
}

const isConnectorFile = (file: string) => file.endsWith(".ts") && !file.endsWith(".d.ts") && !file.startsWith(".") && !file.startsWith("_");
