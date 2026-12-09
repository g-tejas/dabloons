/**
 * Apple Push Notification service (APNs) delivery to the paired devices.
 *
 * Configured through environment variables so the key never lives in the repo:
 * DABLOONS_APNS_KEY_PATH (the AuthKey_<KEYID>.p8 file), DABLOONS_APNS_KEY_ID,
 * DABLOONS_APNS_TEAM_ID and DABLOONS_APNS_TOPIC (the bundle identifier).
 * Devices send their APNs token, with the environment their build was signed
 * for, in the protocol's hello (devices.ts keeps it).
 */
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, type ClientHttp2Session } from "node:http2";

import type { DeviceRegistry, PushEnvironment } from "./devices.ts";
import { log } from "./log.ts";
export type PushMessage = {
  title: string;
  body: string;
  badge?: number;
  url?: string;
  threadId?: string;
  /** The app's notification category, for its buttons ("review": Approve, Comment…). */
  category?: string;
  /** More top-level payload keys for the app (a review push: the transaction's id and revision). */
  data?: Record<string, string>;
};
type PushResult = { token: string; status: number; reason?: string };

const APNS_HOSTS: Record<PushEnvironment, string> = {
  development: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};
// Apple rejects provider tokens older than an hour and throttles refreshing
// more often than every 20 minutes.
const TOKEN_LIFETIME_MS = 50 * 60 * 1000;

const base64url = (data: Buffer | string) => Buffer.from(data).toString("base64url");

export class Notifier {
  readonly devices: DeviceRegistry;
  #key: KeyObject | null;
  #keyId: string;
  #teamId: string;
  #topic: string;
  #token: { value: string; issued: number } | null = null;

  constructor(devices: DeviceRegistry) {
    this.devices = devices;
    const keyPath = process.env.DABLOONS_APNS_KEY_PATH;
    this.#keyId = process.env.DABLOONS_APNS_KEY_ID ?? "";
    this.#teamId = process.env.DABLOONS_APNS_TEAM_ID ?? "";
    this.#topic = process.env.DABLOONS_APNS_TOPIC ?? "com.gtejas.dabloons";
    this.#key = null;
    if (keyPath && this.#keyId && this.#teamId) {
      try {
        this.#key = createPrivateKey(readFileSync(keyPath, "utf8"));
      } catch (error) {
        log.warn(`could not read the APNs key at ${keyPath}: ${error}`);
      }
    }
  }

  get configured(): boolean {
    return this.#key !== null;
  }

  #providerToken(): string {
    const now = Date.now();
    if (!this.#token || now - this.#token.issued > TOKEN_LIFETIME_MS) {
      const header = base64url(JSON.stringify({ alg: "ES256", kid: this.#keyId }));
      const claims = base64url(JSON.stringify({ iss: this.#teamId, iat: Math.floor(now / 1000) }));
      const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key: this.#key!, dsaEncoding: "ieee-p1363" });
      this.#token = { value: `${header}.${claims}.${base64url(signature)}`, issued: now };
    }
    return this.#token.value;
  }

  static payload(message: PushMessage) {
    const aps: Record<string, unknown> = { alert: { title: message.title, body: message.body }, sound: "default" };
    if (message.badge !== undefined) aps.badge = message.badge;
    if (message.threadId) aps["thread-id"] = message.threadId;
    if (message.category) aps.category = message.category;
    return { aps, ...message.data, ...(message.url ? { url: message.url } : {}) };
  }

  /** Send to every registered device; drops tokens Apple says are gone. Returns how many were delivered. */
  async send(message: PushMessage): Promise<number> {
    const devices = this.devices.pushTargets();
    if (!devices.length) return 0;
    if (!this.#key) {
      log.info(`APNs not configured; skipping notification '${message.title}'`);
      return 0;
    }
    const body = JSON.stringify(Notifier.payload(message));
    const sessions = new Map<PushEnvironment, ClientHttp2Session>();
    const results: PushResult[] = [];
    try {
      for (const device of devices) {
        let session = sessions.get(device.environment);
        if (!session) {
          session = connect(APNS_HOSTS[device.environment]);
          session.on("error", () => {});
          sessions.set(device.environment, session);
        }
        results.push(await this.#post(session, device.token, body));
      }
    } finally {
      for (const session of sessions.values()) session.close();
    }
    // 410: the token is no longer active; BadDeviceToken: wrong environment.
    const stale = results.filter((r) => r.status === 410 || r.reason === "BadDeviceToken" || r.reason === "Unregistered");
    if (stale.length) this.devices.dropPushTokens(new Set(stale.map((r) => r.token)));
    return results.filter((r) => r.status === 200).length;
  }

  #post(session: ClientHttp2Session, token: string, body: string): Promise<PushResult> {
    return new Promise((resolve) => {
      const request = session.request({
        ":method": "POST",
        ":path": `/3/device/${token}`,
        authorization: `bearer ${this.#providerToken()}`,
        "apns-topic": this.#topic,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "content-type": "application/json",
      });
      request.setTimeout(10_000, () => request.close());
      let status = 0;
      let text = "";
      request.on("response", (headers) => {
        status = Number(headers[":status"]);
      });
      request.setEncoding("utf8");
      request.on("data", (chunk) => (text += chunk));
      request.on("end", () => {
        let reason: string | undefined;
        if (status !== 200) {
          try {
            reason = JSON.parse(text).reason;
          } catch {
            reason = text || undefined;
          }
          log.warn(`APNs rejected push: ${status} ${reason}`);
        }
        resolve({ token, status, reason });
      });
      request.on("error", (error) => {
        log.warn(`APNs request failed: ${error}`);
        resolve({ token, status: 0, reason: String(error) });
      });
      request.end(body);
    });
  }
}
