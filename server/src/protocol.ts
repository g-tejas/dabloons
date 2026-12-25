/**
 * The dabloons protocol: one WebSocket per paired device (GET /v1/dabloons),
 * JSON messages both ways, every change sent to every connected device.
 *
 * Envelope: { "v": 1, "type": "…", "id"?: "…", "re"?: "…", "data"?: {…} }
 *   `id` marks a request; its answer (`ack` or `error`) carries it as `re`.
 *   Unknown types are ignored (with an `error` when they carry an `id`), so
 *   either side can add messages without breaking the other.
 *
 * Server → app
 *   hello    {server, protocol, name, device: {id, name}, snapshot}   on connect
 *   snapshot {version, loaded_at, size, pending}   a new finance.sqlite: GET /v1/snapshot
 *   pending  {version, transactions: [...]}         every `!` transaction, app-ready
 *   connectors [{name, label, description, enabled, ok, lastSync, error, queued, running,
 *               credentials: [{key, label, secret, optional, help, set, value?}]}]
 *            the AI agent's settings first (name "agent"), then every connector
 *   unread   {chatId: entryId, ...}               latest unseen assistant replies
 *   alerts   [{id, title, message, since}]          problems that last until fixed (id "ledger": the
 *                                                   journal does not build); the whole list, on
 *                                                   connect and on every change ([] when all clear)
 *   ack     {}                                     answer to a request
 *   error    {code, message}                        not_found, conflict, invalid, unavailable, unknown_type
 * App → server
 *   hello    {app, version, push?: {token, environment}}   the APNs token for this device
 *   confirm  {id, revision}                         remove the `!`; `revision` must still match
 *   connector.configure {name, values}              set credentials ("" removes one); secrets are
 *                                                   never sent back, only whether they are set;
 *                                                   setting one turns the connector on
 *   connector.switch {name, on}                     turn a connector on or off
 *   connector.refresh {name}                        run an enabled, opted-in connector now
 *
 * The ledger database itself stays a plain HTTP download (GET /v1/snapshot,
 * with an ETag); the socket only says when there is a new one.
 */
import { hostname } from "node:os";

import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";

import { AGENT_SETTINGS, type Agent } from "./agent.ts";
import { AgentError } from "./chat-catalog.ts";
import type { Alerts } from "./alerts.ts";
import { ConnectorError, type ConnectorHost, type ConnectorStatus } from "./connectors.ts";
import type { CredentialStore } from "./credentials.ts";
import type { Device, DeviceRegistry } from "./devices.ts";
import { approveTransaction, EditError } from "./journal.ts";
import type { Ledger, Snapshot } from "./ledger/ledger.ts";
import { log } from "./log.ts";
import { pendingTransactions } from "./pending.ts";

export const PROTOCOL = 1;

type Envelope = { v?: number; type?: unknown; id?: unknown; re?: string; data?: unknown };

const errorCode = (status: number): string =>
  status === 404 ? "not_found" : status === 409 ? "conflict" : status === 503 ? "unavailable" : "invalid";

export class ProtocolHub {
  readonly #clients = new Map<WebSocket, Device>();
  readonly #ledger: Ledger;
  readonly #devices: DeviceRegistry;
  readonly #connectors: ConnectorHost;
  readonly #agent: Agent;
  readonly #credentials: CredentialStore;
  readonly #alerts: Alerts;
  readonly name: string;

  constructor(options: {
    ledger: Ledger;
    devices: DeviceRegistry;
    connectors: ConnectorHost;
    agent: Agent;
    credentials: CredentialStore;
    alerts: Alerts;
    name?: string;
  }) {
    this.#ledger = options.ledger;
    this.#devices = options.devices;
    this.#connectors = options.connectors;
    this.#agent = options.agent;
    this.#credentials = options.credentials;
    this.#alerts = options.alerts;
    this.name = options.name || hostname();
    this.#alerts.onChange((alerts) => this.broadcast("alerts", alerts));
    this.#agent.onUnread = (unread) => this.broadcast("unread", unread);
    this.#ledger.onChange((_previous, next) => {
      this.broadcast("snapshot", next.summary());
      this.broadcast("pending", this.#pending(next));
    });
    this.#connectors.onChange(() => this.broadcast("connectors", this.#connectorList()));
    // Keepalive through proxies, and a revoked device is cut off within a minute.
    setInterval(() => this.#sweep(), 30_000).unref();
  }

  register(app: FastifyInstance): void {
    app.get("/v1/dabloons", { websocket: true }, (socket: WebSocket, request: FastifyRequest) => {
      const device = request.device!;
      this.#clients.set(socket, device);
      (socket as WebSocket & { alive?: boolean }).alive = true;
      socket.on("pong", () => ((socket as WebSocket & { alive?: boolean }).alive = true));
      socket.on("message", (raw) => void this.#receive(socket, device, String(raw)));
      socket.on("close", () => this.#clients.delete(socket));
      socket.on("error", () => this.#clients.delete(socket));
      void this.#greet(socket, device);
    });
  }

  async #greet(socket: WebSocket, device: Device): Promise<void> {
    const snapshot = await this.#ledger.current().catch(() => null);
    this.#send(socket, "hello", {
      server: "dabloons",
      protocol: PROTOCOL,
      name: this.name,
      device: { id: device.id, name: device.name },
      snapshot: snapshot?.summary() ?? null,
    });
    if (snapshot) this.#send(socket, "pending", this.#pending(snapshot));
    this.#send(socket, "connectors", this.#connectorList());
    this.#send(socket, "alerts", this.#alerts.list());
    this.#send(socket, "unread", await this.#agent.unread());
  }

  /** The agent's settings (as a connector-shaped entry, so the app shows them the same way), then every connector. */
  #connectorList(): ConnectorStatus[] {
    const configured = this.#agent.configured;
    const agent: ConnectorStatus = {
      name: "agent",
      on: true,
      label: "AI agent",
      description: "",
      providers: this.#agent.providers,
      enabled: configured,
      ok: configured,
      lastSync: null,
      error: configured ? null : this.#agent.provider === "chatgpt" ? "Sign in with ChatGPT on the server" : "Add an API key or switch providers",
      queued: 0,
      running: false,
      credentials: AGENT_SETTINGS.map((spec) => ({
        ...spec,
        set: this.#credentials.isSet("agent", spec.key, spec.env),
        value: spec.secret ? undefined : this.#credentials.get("agent", spec.key, spec.env),
      })),
    };
    return [agent, ...this.#connectors.list()];
  }

  #pending(snapshot: Snapshot) {
    return { version: snapshot.version, transactions: pendingTransactions(snapshot) };
  }

  async #receive(socket: WebSocket, device: Device, raw: string): Promise<void> {
    let message: Envelope;
    try {
      message = JSON.parse(raw) as Envelope;
    } catch {
      return;
    }
    const id = typeof message.id === "string" ? message.id : undefined;
    const data = (message.data ?? {}) as Record<string, unknown>;
    const reply = (type: "ack" | "error", body: Record<string, unknown> = {}) => id && this.#send(socket, type, body, id);
    try {
      switch (message.type) {
        case "hello": {
          const push = data.push as { token?: unknown; environment?: unknown } | undefined;
          if (push && typeof push.token === "string") {
            const token = push.token.toLowerCase();
            if (!/^[0-9a-f]{32,200}$/.test(token)) throw new EditError("push.token must be a hex APNs device token", 422);
            const environment = push.environment === "production" ? "production" : "development";
            const current = this.#devices.list().find((d) => d.id === device.id)?.push;
            if (current?.token !== token || current.environment !== environment) this.#devices.setPush(device.id, { token, environment });
          }
          log.info(`device ${device.name} (${device.id}) connected: ${String(data.app ?? "app")} ${String(data.version ?? "")}`.trim());
          reply("ack");
          return;
        }
        case "connector.configure": {
          const name = data.name;
          const values = data.values as Record<string, unknown> | undefined;
          if (typeof name !== "string" || !values || typeof values !== "object") throw new EditError("connector.configure needs name and values", 422);
          if (Object.values(values).some((value) => typeof value !== "string" || value.length > 4000)) throw new EditError("values must be strings", 422);
          const strings = values as Record<string, string>;
          if (name === "agent") {
            if (strings.model !== undefined) {
              if (!strings.provider || Object.keys(strings).length !== 2) throw new EditError("Select a model with its provider only", 422);
              this.#agent.selectModel(strings.provider, strings.model);
            } else if (strings.provider !== undefined) {
              if (Object.keys(strings).length !== 1) throw new EditError("Save credentials before switching providers", 422);
              this.#agent.selectProvider(strings.provider);
            } else {
              const known = new Set(AGENT_SETTINGS.map((spec) => spec.key));
              if (Object.keys(strings).some((key) => !known.has(key))) throw new EditError("Unknown agent setting", 422);
              if (strings.anthropicApiKey && !strings.anthropicApiKey.startsWith("sk-ant-api")) {
                throw new EditError("Enter an Anthropic API key from Claude Console", 422);
              }
              if (strings.openrouterApiKey?.startsWith("sk-ant-")) throw new EditError("That key belongs to Anthropic, not OpenRouter", 422);
              this.#credentials.set("agent", strings);
            }
            log.info(`agent settings updated by ${device.name} (${Object.keys(strings).join(", ")})`);
            this.broadcast("connectors", this.#connectorList());
          } else {
            this.#connectors.configure(name, strings);
          }
          reply("ack");
          return;
        }
        case "connector.refresh": {
          if (typeof data.name !== "string") throw new EditError("connector.refresh needs a name", 422);
          this.#connectors.refresh(data.name);
          reply("ack");
          return;
        }
        case "connector.switch": {
          if (typeof data.name !== "string" || typeof data.on !== "boolean" || data.name === "agent") throw new EditError("connector.switch needs a connector's name and on", 422);
          this.#connectors.switch(data.name, data.on);
          log.info(`${data.name} turned ${data.on ? "on" : "off"} by ${device.name}`);
          reply("ack");
          return;
        }
        case "confirm": {
          if (typeof data.id !== "string" || typeof data.revision !== "string") throw new EditError("confirm needs id and revision", 422);
          const { id, revision } = data;
          try {
            const approved = await approveTransaction(this.#ledger, id, revision);
            log.info(`${device.name} (${device.id}) confirmed ${approved.header} (${approved.file}:${approved.line})`);
          } catch (error) {
            log.warn(`${device.name} (${device.id}) could not confirm ${id}: ${error instanceof Error ? error.message : String(error)}`);
            throw error;
          }
          reply("ack");
          return;
        }
        default:
          reply("error", { code: "unknown_type", message: `Unknown message type ${String(message.type)}` });
      }
    } catch (error) {
      const status = error instanceof EditError || error instanceof ConnectorError ? error.status : error instanceof AgentError ? 409 : 500;
      if (status >= 500 && !(error instanceof EditError)) log.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
      reply("error", { code: errorCode(status), message: error instanceof Error ? error.message : String(error) });
    }
  }

  #send(socket: WebSocket, type: string, data: unknown, re?: string): void {
    if (socket.readyState !== socket.OPEN) return;
    socket.send(JSON.stringify(re ? { v: PROTOCOL, type, re, data } : { v: PROTOCOL, type, data }));
  }

  broadcast(type: string, data: unknown): void {
    for (const socket of this.#clients.keys()) this.#send(socket, type, data);
  }

  #sweep(): void {
    const paired = new Set(this.#devices.list().map((d) => d.id));
    for (const [socket, device] of this.#clients) {
      const live = socket as WebSocket & { alive?: boolean };
      if (!paired.has(device.id)) {
        socket.close(4001, "This device was unpaired");
        this.#clients.delete(socket);
      } else if (!live.alive) {
        socket.terminate();
        this.#clients.delete(socket);
      } else {
        live.alive = false;
        socket.ping();
      }
    }
  }

  close(): void {
    for (const socket of this.#clients.keys()) socket.close(1001, "Server restarting");
  }
}
