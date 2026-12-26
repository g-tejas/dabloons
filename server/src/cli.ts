/**
 * The dabloons command (`./dabloons` at the repo root runs it).
 *
 *   dabloons serve --ledger PATH [--home DIR] [--url URL] [--port 8000] [--host 0.0.0.0] [--name NAME]
 *       Run the server on an hledger journal (a file, or a directory with
 *       .hledger.journal). While no phone is paired it prints a QR code and
 *       a one-time code to pair one. --url is the address phones reach it at.
 *
 * Everything that is yours and not the ledger lives in one home directory,
 * ~/.dabloons unless --home (DABLOONS_HOME) says otherwise:
 *
 *   settings.json  your settings: currency, account groups, names (--cfg, DABLOONS_CFG)
 *   agent.md       the agent's instructions and memory (--agent-md, DABLOONS_AGENT_MD)
 *   watchers.json  opt-in server-side check-ins (--watchers, DABLOONS_WATCHERS)
 *   connectors/    every connector, one .ts file each (--connectors, DABLOONS_CONNECTORS_DIR)
 *   hooks/         trusted TypeScript hooks (--hooks, DABLOONS_HOOKS_DIR)
 *   data/          conversations, paired devices, connector state (--data, DABLOONS_DATA_DIR)
 *   credentials/   keys set in the app (DABLOONS_CREDENTIALS_DIR)
 *
 * Each can be put elsewhere on its own. A missing agent.md or connectors/
 * starts as a copy of the examples in this repo (agent.example.md,
 * server/connectors/); after that they are yours, and updating dabloons never
 * touches them.
 *   dabloons pair [--url URL]      another pairing code (valid 10 minutes)
 *   dabloons devices               paired devices
 *   dabloons revoke <id or name>   unpair a device
 *   dabloons init DIR              start an empty ledger in DIR
 *
 * CLI flags override environment variables. --url advertises the address
 * to phones; --host and --port control the listener.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { DeviceRegistry } from "./devices.ts";
import { printPairing } from "./pairing.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: "string" },
    port: { type: "string" },
    host: { type: "string" },
    ledger: { type: "string" },
    home: { type: "string" },
    "agent-md": { type: "string" },
    watchers: { type: "string" },
    cfg: { type: "string" },
    connectors: { type: "string" },
    hooks: { type: "string" },
    data: { type: "string" },
    name: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});
const [command, ...rest] = positionals;
const env = process.env;

/** An absolute path, with a leading ~ for the home directory. */
function expand(path: string): string {
  return resolve(path.replace(/^~(?=\/|$)/, homedir()));
}

const home = expand(values.home ?? env.DABLOONS_HOME ?? "~/.dabloons");
const dataDir = expand(values.data ?? env.DABLOONS_DATA_DIR ?? join(home, "data"));
const hooksDir = expand(values.hooks ?? env.DABLOONS_HOOKS_DIR ?? join(home, "hooks"));
const watcherPath = expand(values.watchers ?? env.DABLOONS_WATCHERS ?? join(home, "watchers.json"));
const credentialsDir = expand(env.DABLOONS_CREDENTIALS_DIR ?? join(home, "credentials"));
const url = (values.url ?? env.DABLOONS_PUBLIC_URL)?.replace(/\/+$/, "") || undefined;
const devices = () => new DeviceRegistry(join(dataDir, "devices.json"));

const USAGE = `dabloons serve --ledger PATH [--home DIR] [--url URL] [--port 8000] [--host 0.0.0.0] [--name NAME]
dabloons login                 sign in with ChatGPT for this server
dabloons check --ledger PATH [--hooks DIR]   validate without publishing
dabloons pair [--url URL]      pair another phone (QR code + one-time code)
dabloons devices               paired phones
dabloons revoke <id|name>      unpair a phone
dabloons init DIR              start an empty ledger in DIR
dabloons watchers init          write a disabled starter watchers.json (never overwrite)
dabloons watchers status        validate the file and show the last checks
dabloons watchers preview ID --ledger PATH   replay 60 days without AI calls or pushes

Your files (settings.json, agent.md, watchers.json, connectors/, hooks/, data/, credentials/) live in
--home, default ~/.dabloons (DABLOONS_HOME); --cfg, --agent-md, --watchers, --connectors, --hooks
and --data move one of them elsewhere.`;

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return minutes < 60 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
};

/** A journal file, or a directory holding .hledger.journal. */
function journalPath(path: string): string {
  const full = expand(path);
  if (existsSync(full) && statSync(full).isDirectory()) return join(full, ".hledger.journal");
  return full;
}

switch (command) {
  case "login": {
    const { loginChatGPT } = await import("./chatgpt.ts");
    try { await loginChatGPT(credentialsDir); }
    catch {
      console.error("ChatGPT sign-in did not complete. Run dabloons login again to retry.");
      process.exitCode = 1;
    }
    break;
  }
  case "check": {
    const path = values.ledger ?? env.DABLOONS_JOURNAL;
    if (!path) throw new Error("dabloons check needs --ledger PATH");
    const { Ledger } = await import("./ledger/ledger.ts");
    const { useSettings } = await import("./settings.ts");
    useSettings(expand(values.cfg ?? env.DABLOONS_CFG ?? join(home, "settings.json")));
    const error = await new Ledger(journalPath(path), { hledger: env.DABLOONS_HLEDGER, hooksDir }).check();
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
    break;
  }
  case "serve": {
    const ledger = values.ledger ?? env.DABLOONS_JOURNAL;
    if (!ledger) {
      console.error("dabloons serve needs --ledger: an hledger journal, or a directory with .hledger.journal (`dabloons init DIR` makes one).");
      process.exit(2);
    }
    const journal = journalPath(ledger);
    if (!existsSync(journal)) {
      console.error(`No journal at ${journal}. \`dabloons init ${ledger}\` starts an empty ledger there.`);
      process.exit(2);
    }
    const { serve } = await import("./main.ts");
    await serve({
      host: values.host ?? env.HOST ?? "0.0.0.0",
      port: Number(values.port ?? env.PORT ?? 8000),
      url,
      name: values.name ?? env.DABLOONS_NAME ?? hostname(),
      journal,
      agentMd: expand(values["agent-md"] ?? env.DABLOONS_AGENT_MD ?? join(home, "agent.md")),
      cfg: expand(values.cfg ?? env.DABLOONS_CFG ?? join(home, "settings.json")),
      watchers: watcherPath,
      dataDir,
      credentialsDir,
      hooksDir,
      connectorsDir: expand(values.connectors ?? env.DABLOONS_CONNECTORS_DIR ?? join(home, "connectors")),
      hledger: env.DABLOONS_HLEDGER,
      publish: env.DABLOONS_PUBLISH_SQLITE || undefined,
    });
    break;
  }
  case "watchers": {
    const [action = "status", id] = rest;
    const { defaults } = await import("./watcher-rules.ts");
    const { parseWatchers, previewWatcher, watcherStatus } = await import("./watchers.ts");
    try {
      if (action === "init") {
        mkdirSync(dirname(watcherPath), { recursive: true });
        const starter = { ...defaults, policy: { ...defaults.policy, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } };
        writeFileSync(watcherPath, `${JSON.stringify(starter, null, 2)}\n`, { mode: 0o600, flag: "wx" });
        console.log(`Created ${watcherPath}. Review the rules and timezone, then set policy.enabled to true to start.`);
        break;
      }
      if (!existsSync(watcherPath)) throw new Error(`No ${watcherPath}. Run dabloons watchers init to create it.`);
      const config = parseWatchers(readFileSync(watcherPath, "utf8"));
      if (action === "status") {
        const rules = existsSync(join(dataDir, "watchers.sqlite")) ? watcherStatus(dataDir, config)
          : config.rules.map(({ id, enabled, snoozeUntil }) => ({ id, enabled, snoozeUntil, last: null }));
        console.log(JSON.stringify({ path: watcherPath, policy: config.policy, rules }, null, 2));
      } else if (action === "preview") {
        const rule = config.rules.find((r) => r.id === id);
        const ledger = values.ledger ?? env.DABLOONS_JOURNAL;
        if (!rule || !ledger) throw new Error("Use dabloons watchers preview ID --ledger PATH with an ID from watchers status");
        const { Ledger } = await import("./ledger/ledger.ts");
        const { useSettings } = await import("./settings.ts");
        useSettings(expand(values.cfg ?? env.DABLOONS_CFG ?? join(home, "settings.json")));
        const source = new Ledger(journalPath(ledger), { hledger: env.DABLOONS_HLEDGER, hooksDir });
        const snapshot = await source.current();
        if (!snapshot) throw new Error(source.error ?? "Cannot load ledger");
        console.log(JSON.stringify({ id, ...await previewWatcher(snapshot, rule, config.policy) }, null, 2));
      } else throw new Error("Use dabloons watchers init, status or preview");
    } catch (error) {
      console.error(`Watchers: ${(error as Error).message}`);
      process.exitCode = 1;
    }
    break;
  }
  case "pair":
    await printPairing(devices(), url);
    if (!url) console.log("(Give --url, or set DABLOONS_PUBLIC_URL, for a QR code.)");
    break;
  case "devices": {
    const list = devices().list();
    if (!list.length) console.log("No paired devices. Pair one with `dabloons pair`.");
    for (const d of list) {
      console.log(`${d.id}  ${d.name.padEnd(24)}  paired ${d.paired_at.slice(0, 10)}  seen ${ago(d.last_seen)}${d.push ? `  push (${d.push.environment})` : ""}`);
    }
    break;
  }
  case "revoke": {
    const target = rest.join(" ");
    if (!target) {
      console.error("Usage: dabloons revoke <id or name>");
      process.exit(2);
    }
    const removed = devices().revoke(target);
    if (!removed.length) {
      console.error(`No paired device ${target}. \`dabloons devices\` lists them.`);
      process.exit(1);
    }
    for (const d of removed) console.log(`Unpaired ${d.name} (${d.id}).`);
    break;
  }
  case "init": {
    const dir = rest[0];
    if (!dir) {
      console.error("Usage: dabloons init DIR");
      process.exit(2);
    }
    const journal = journalPath(dir).endsWith(".hledger.journal") ? journalPath(dir) : join(resolve(dir), ".hledger.journal");
    if (existsSync(journal)) {
      console.error(`${journal} already exists.`);
      process.exit(1);
    }
    mkdirSync(resolve(dir), { recursive: true });
    writeFileSync(
      journal,
      `; The ledger: hledger journal entries, written by the dabloons agent and confirmed in the app.\n; See https://hledger.org/journal.html\n`,
    );
    console.log(`Started an empty ledger: ${journal}\nNow: ./dabloons serve --ledger ${dir}${url ? ` --url ${url}` : " --url <the URL phones will use>"}`);
    break;
  }
  default:
    console.log(USAGE);
    process.exit(command && command !== "help" && !values.help ? 2 : 0);
}
