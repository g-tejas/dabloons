/**
 * The dabloons command (`./dabloons` at the repo root runs it).
 *
 *   dabloons serve --ledger PATH [--agent-md FILE] [--url URL] [--port 8000] [--host 0.0.0.0] [--name NAME] [--data DIR]
 *       Run the server on an hledger journal (a file, or a directory with
 *       .hledger.journal). While no phone is paired it prints a QR code and
 *       a one-time code to pair one. --url is the address phones reach it at.
 *       --agent-md is the agent's instructions (default agent.md next to the
 *       journal; started from agent.example.md if missing).
 *   dabloons pair [--url URL]      another pairing code (valid 10 minutes)
 *   dabloons devices               paired devices
 *   dabloons revoke <id or name>   unpair a device
 *   dabloons init DIR              start an empty ledger in DIR
 *
 * Every option also has an environment variable (see README.md).
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
    "agent-md": { type: "string" },
    data: { type: "string" },
    name: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});
const [command, ...rest] = positionals;
const env = process.env;

const dataDir = resolve(values.data ?? env.DABLOONS_DATA_DIR ?? join(homedir(), ".local", "share", "dabloons"));
const url = (values.url ?? env.DABLOONS_PUBLIC_URL)?.replace(/\/+$/, "") || undefined;
const devices = () => new DeviceRegistry(join(dataDir, "devices.json"));

const USAGE = `dabloons serve --ledger PATH [--agent-md FILE] [--url URL] [--port 8000] [--host 0.0.0.0] [--name NAME] [--data DIR]
dabloons pair [--url URL]      pair another phone (QR code + one-time code)
dabloons devices               paired phones
dabloons revoke <id|name>      unpair a phone
dabloons init DIR              start an empty ledger in DIR`;

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return minutes < 60 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
};

/** An absolute path, with a leading ~ for the home directory. */
function expand(path: string): string {
  return resolve(path.replace(/^~(?=\/|$)/, homedir()));
}

/** A journal file, or a directory holding .hledger.journal. */
function journalPath(path: string): string {
  const full = expand(path);
  if (existsSync(full) && statSync(full).isDirectory()) return join(full, ".hledger.journal");
  return full;
}

switch (command) {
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
      agentMd: expand(values["agent-md"] ?? env.DABLOONS_AGENT_MD ?? join(dirname(journal), "agent.md")),
      dataDir,
      credentialsDir: resolve(env.DABLOONS_CREDENTIALS_DIR ?? join(dataDir, "credentials")),
      connectorsDir: resolve(env.DABLOONS_CONNECTORS_DIR ?? fileURLToPath(new URL("../connectors", import.meta.url))),
      hledger: env.DABLOONS_HLEDGER,
      publish: env.DABLOONS_PUBLISH_SQLITE || undefined,
    });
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
