/** Operator-only ChatGPT login. Neither the phone nor the ledger agent handles tokens. */
import { randomUUID } from "node:crypto";
import { closeSync, constants, fsyncSync, ftruncateSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { InMemoryCredentialStore, type Credential, type CredentialStore } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";

const file = "chatgpt.json";

/** Open before dropping privileges. Pi serializes refreshes; persist rotated
 * tokens through the protected descriptor, never through the agent's shell. */
export class ChatGPTStore extends InMemoryCredentialStore {
  readonly #fd: number;

  private constructor(fd: number) {
    super();
    this.#fd = fd;
  }

  static async open(dir: string) {
    let fd: number;
    try {
      fd = openSync(join(dir, file), constants.O_RDWR | constants.O_NOFOLLOW);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    const store = new ChatGPTStore(fd);
    try {
      await store.#load();
      return store;
    } catch {
      store.close();
      throw new Error("Cannot load ChatGPT credentials. Run dabloons login again.");
    }
  }

  async #load() {
    const token: Credential = JSON.parse(readFileSync(this.#fd, "utf8"));
    if (token.type !== "oauth" || !token.access || !token.refresh || !Number.isFinite(token.expires)) throw new Error("Invalid login");
    await super.modify("openai", async () => token);
  }

  override modify(...[id, update, options]: Parameters<CredentialStore["modify"]>) {
    return super.modify(id, async (current) => {
      const next = await update(current);
      if (next && next !== current) {
        if (id !== "openai" || next.type !== "oauth") throw new Error("Expected a ChatGPT login");
        const data = Buffer.from(JSON.stringify(next));
        writeSync(this.#fd, data, 0, data.length, 0);
        ftruncateSync(this.#fd, data.length);
        fsyncSync(this.#fd);
      }
      return next;
    }, options);
  }

  close() { closeSync(this.#fd); }
}

export async function loginChatGPT(dir: string) {
  if (!process.stdin.isTTY) throw new Error("Run dabloons login in an interactive terminal");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const device = join(dir, "chatgpt-device-id");
  try { writeFileSync(device, randomUUID(), { mode: 0o600, flag: "wx" }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const deviceId = readFileSync(device, "utf8").trim();
  const models = createModels();
  models.setProvider(openaiProvider());
  // The callback contains a one-time secret. Never echo it or put it in shell history.
  const input = createInterface({ input: process.stdin, terminal: true, output: new Writable({ write(_data, _encoding, done) { done(); } }) });
  const cancel = new AbortController();
  input.once("SIGINT", () => cancel.abort());
  try {
    const token = await models.login("openai", "oauth", {
      signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(20 * 60_000)]),
      notify(event) {
        if (event.type === "auth_url") console.log(`\nSign in with ChatGPT for dabloons (20 minutes):\n\n${event.url}\n`);
        if (event.type === "progress") console.log("Checking your sign-in with OpenAI…");
      },
      async prompt(event) {
        if (event.type !== "manual_code") throw new Error("Unexpected ChatGPT login prompt");
        console.log("If localhost cannot connect, copy the entire redirect URL from the browser address bar.");
        console.log("Paste it here and press Enter (input hidden). Do not paste it in chat.");
        const answer = await input.question("", { signal: event.signal });
        console.log("Redirect received.");
        return answer.trim();
      },
    }, { agentName: "dabloons", getDeviceId: () => deviceId });
    // A cancelled login leaves the current session intact. A running server
    // keeps its old descriptor until restart, even if it refreshes meanwhile.
    const temp = join(dir, `${file}.${randomUUID()}.tmp`);
    writeFileSync(temp, JSON.stringify(token), { mode: 0o600, flag: "wx" });
    renameSync(temp, join(dir, file));
    console.log("\nChatGPT connected. Restart the dabloons server to use it.");
  } catch (error) {
    // Never log a redirect, token response body, or the raw provider exception.
    const message = error instanceof Error ? error.message : "";
    const status = /token request failed \((\d{3})\)/.exec(message)?.[1];
    if (status) console.error(`OpenAI rejected the token exchange (HTTP ${status}).`);
    else if (/callback|authorization code|OAuth state/i.test(message)) console.error("Invalid or incomplete redirect. Use the entire localhost URL from this sign-in.");
    else if (error instanceof Error && error.name === "TimeoutError") console.error("Sign-in timed out.");
    throw error;
  } finally {
    input.close();
  }
}
