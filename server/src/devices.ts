/**
 * Paired devices: the phones allowed to talk to this server.
 *
 * Pairing: `dabloons pair` (the CLI, src/cli.ts) makes a one-time code, valid
 * for 10 minutes, and shows it with the server's URL as a QR code. The app
 * sends the code to POST /v1/pair and gets a device token back, which it sends
 * as `Authorization: Bearer <token>` from then on. Only hashes of codes and
 * tokens are stored. `dabloons revoke <device>` removes a device.
 *
 * A device's APNs token (sent in the protocol's hello) is kept here too, so
 * push goes to every paired device and stops with a revoke.
 *
 * The file (data/devices.json) is shared with the CLI, which runs in another
 * process, so it is read again whenever it changes on disk.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type PushEnvironment = "development" | "production";

export type Device = {
  id: string;
  name: string;
  paired_at: string;
  last_seen: string | null;
  token_hash: string;
  push?: { token: string; environment: PushEnvironment };
};

type PairingCode = { hash: string; expires: string };
type File = { devices: Device[]; codes: PairingCode[] };

const CODE_TTL_MS = 10 * 60_000;
// Crockford base32 without I, L, O, U: easy to read and type.
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const MAX_FAILED_PAIRS = 10;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
/** Codes are compared without dashes, spaces or case. */
const normalizeCode = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, "");

export class PairingError extends Error {}

export class DeviceRegistry {
  readonly path: string;
  #file: File = { devices: [], codes: [] };
  #stamp = "";
  #failed = 0;

  constructor(path: string) {
    this.path = path;
  }

  #read(): File {
    let stamp = "missing";
    try {
      const st = statSync(this.path);
      stamp = `${st.mtimeMs}:${st.size}`;
    } catch {
      // no devices yet
    }
    if (stamp !== this.#stamp) {
      this.#stamp = stamp;
      try {
        const parsed = JSON.parse(readFileSync(this.path, "utf8")) as Partial<File> | unknown[];
        // Before pairing, devices.json was a bare list of APNs registrations: those devices pair again.
        this.#file = Array.isArray(parsed) ? { devices: [], codes: [] } : { devices: parsed.devices ?? [], codes: parsed.codes ?? [] };
      } catch {
        this.#file = { devices: [], codes: [] };
      }
    }
    return this.#file;
  }

  #write(file: File): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(file, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
    this.#file = file;
    const st = statSync(this.path);
    this.#stamp = `${st.mtimeMs}:${st.size}`;
  }

  list(): Device[] {
    return this.#read().devices;
  }

  /** A new one-time pairing code (`K7Q4-9XM2`), valid for 10 minutes. */
  createCode(): { code: string; expires: Date } {
    const raw = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    const expires = new Date(Date.now() + CODE_TTL_MS);
    const file = this.#read();
    const now = new Date().toISOString();
    this.#write({ ...file, codes: [...file.codes.filter((c) => c.expires > now), { hash: hash(raw), expires: expires.toISOString() }] });
    return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, expires };
  }

  /** Trade a pairing code for a new device and its token (shown once). */
  pair(code: string, name: string): { device: Device; token: string } {
    const file = this.#read();
    const now = new Date().toISOString();
    const codeHash = hash(normalizeCode(code));
    const match = file.codes.find((c) => c.hash === codeHash && c.expires > now);
    if (!match) {
      // Too many wrong guesses: every open code stops working.
      if (++this.#failed >= MAX_FAILED_PAIRS) {
        this.#failed = 0;
        this.#write({ ...file, codes: [] });
      }
      throw new PairingError("That pairing code is wrong or has expired. Run `dabloons pair` for a new one.");
    }
    const token = randomBytes(32).toString("base64url");
    const device: Device = {
      id: randomBytes(4).toString("hex"),
      name: name.trim().slice(0, 80) || "Device",
      paired_at: now,
      last_seen: now,
      token_hash: hash(token),
    };
    this.#write({ devices: [...file.devices, device], codes: file.codes.filter((c) => c !== match) });
    return { device, token };
  }

  /** The device a bearer token belongs to, or null. */
  authenticate(token: string | undefined): Device | null {
    if (!token) return null;
    const tokenHash = hash(token);
    const device = this.#read().devices.find((d) => d.token_hash === tokenHash) ?? null;
    // Last seen, written at most every 10 minutes.
    if (device && (!device.last_seen || Date.now() - Date.parse(device.last_seen) > 10 * 60_000)) {
      this.#update(device.id, (d) => ({ ...d, last_seen: new Date().toISOString() }));
    }
    return device;
  }

  /** Remove a device by ID or name; returns the removed devices. */
  revoke(idOrName: string): Device[] {
    const file = this.#read();
    const removed = file.devices.filter((d) => d.id === idOrName || d.name === idOrName);
    if (removed.length) this.#write({ ...file, devices: file.devices.filter((d) => !removed.includes(d)) });
    return removed;
  }

  /** One device per APNs token: a phone paired again takes it from its old entry, so pushes do not come twice. */
  setPush(id: string, push: Device["push"]): void {
    const file = this.#read();
    const others = push ? file.devices.filter((d) => d.id !== id && d.push?.token === push.token) : [];
    if (others.length) this.#write({ ...file, devices: file.devices.map((d) => (others.includes(d) ? { ...d, push: undefined } : d)) });
    this.#update(id, (d) => ({ ...d, push }));
  }

  /** Push targets for the Notifier. */
  pushTargets(): { token: string; environment: PushEnvironment }[] {
    return this.list().flatMap((d) => (d.push ? [d.push] : []));
  }

  /** Forget APNs tokens Apple says are gone. */
  dropPushTokens(tokens: Set<string>): void {
    const file = this.#read();
    if (!file.devices.some((d) => d.push && tokens.has(d.push.token))) return;
    this.#write({ ...file, devices: file.devices.map((d) => (d.push && tokens.has(d.push.token) ? { ...d, push: undefined } : d)) });
  }

  #update(id: string, change: (device: Device) => Device): void {
    const file = this.#read();
    this.#write({ ...file, devices: file.devices.map((d) => (d.id === id ? change(d) : d)) });
  }
}
