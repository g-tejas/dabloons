/**
 * Credentials: the API keys connectors and the agent need, set from the app
 * (or the environment), kept apart from everything the agent can read.
 *
 * They live in their own directory (DABLOONS_CREDENTIALS_DIR, default
 * <data>/credentials) as credentials.json, mode 600. The file is opened once at
 * startup and only ever used through that open file, so when the server then
 * drops root (privileges.ts, in the container) it keeps reading and writing it
 * while the agent, running as the unprivileged user, cannot open it. Outside a
 * container the server runs as one user and the file is only as private as its
 * mode.
 *
 * Keys given as environment variables (OPENROUTER_API_KEY, ...) are taken out
 * of the process's environment when the store opens and kept here, because
 * every shell the agent starts inherits that environment.
 *
 * Scopes: `agent` (the model key) and one per connector, by its name.
 */
import { closeSync, ftruncateSync, mkdirSync, openSync, readFileSync, writeSync, fsyncSync, constants } from "node:fs";
import { join } from "node:path";

type Values = Record<string, string>;

/** Environment variable names that look like they hold a secret. */
export const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH/i;
type File = Record<string, Values>;

export class CredentialStore {
  readonly path: string;
  readonly #fd: number;
  #data: File;
  /** Secret-looking environment variables, moved out of process.env. */
  readonly #env: Record<string, string> = {};

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.path = join(dir, "credentials.json");
    // r+ without truncating, created if missing; kept open for the process's life.
    this.#fd = openSync(this.path, constants.O_RDWR | constants.O_CREAT, 0o600);
    let data: File = {};
    try {
      const text = readFileSync(this.#fd, "utf8");
      data = text.trim() ? (JSON.parse(text) as File) : {};
    } catch {
      data = {};
    }
    this.#data = data;
    for (const [name, value] of Object.entries(process.env)) {
      if (!SECRET_NAME.test(name) || value === undefined) continue;
      this.#env[name] = value;
      delete process.env[name];
    }
  }

  /** One value: the stored one, else the environment variable `env` names. */
  get(scope: string, key: string, env?: string): string | undefined {
    return this.#data[scope]?.[key] || (env ? (this.#env[env] ?? process.env[env]) : undefined) || undefined;
  }

  /** Which keys of a scope have a value (stored or from the environment). */
  isSet(scope: string, key: string, env?: string): boolean {
    return Boolean(this.get(scope, key, env));
  }

  /** Set values of a scope; an empty string removes that key. */
  set(scope: string, values: Values): void {
    const next = { ...(this.#data[scope] ?? {}) };
    for (const [key, value] of Object.entries(values)) {
      if (value === "") delete next[key];
      else next[key] = value;
    }
    this.#data = { ...this.#data, [scope]: next };
    const text = Buffer.from(JSON.stringify(this.#data, null, 2));
    ftruncateSync(this.#fd, 0);
    writeSync(this.#fd, text, 0, text.length, 0);
    fsyncSync(this.#fd);
  }

  close(): void {
    closeSync(this.#fd);
  }
}
