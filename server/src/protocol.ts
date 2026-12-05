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
 *   sources  [{name, label, ok, lastSync, error, queued, running}]
 *   ack      {}                                     answer to a request
 *   error    {code, message}                        not_found, conflict, invalid, unavailable, unknown_type
 * App → server
 *   hello    {app, version, push?: {token, environment}}   the APNs token for this device
 *   confirm  {id, revision}                         remove the `!`; `revision` must still match
 *
 * The ledger database itself stays a plain HTTP download (GET /v1/snapshot,
 * with an ETag); the socket only says when there is a new one.
 */
import { hostname } from "node:os";

import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";

import type { ConnectorHost } from "./connectors/connector.ts";
import type { Device, DeviceRegistry } from "./devices.ts";
import { approveTransaction, EditError } from "./journal.ts";
import type { Ledger, Snapshot } from "./ledger/ledger.ts";
import { log } from "./log.ts";
import { pendingTransactions } from "./pending.ts";

export const PROTOCOL = 1;

type Envelope = { v?: number; type?: unknown; id?: unknown; re?: string; data?: unknown };

const errorCode = (status: number) =>
  status === 404 ? "not_found" : status === 409 ? "conflict" : status === 503 ? "unavailable" : "invalid";

export class ProtocolHub {
  readonly #clients = new Map<WebSocket, Device>();
  readonly #ledger: Ledger;
  readonly #devices: DeviceRegistry;
  readonly #connectors: ConnectorHost;

  constructor(options: { ledger: Ledger; devices: DeviceRegistry; connectors: ConnectorHost }) {
    this.#ledger = options.ledger;
    this.#devices = options.devices;
    this.#connectors = options.connectors;
    this.#ledger.onChange((_previous, next) => {
      this.broadcast("snapshot", next.summary());
      this.broadcast("pending", this.#pending(next));
    });
    this.#connectors.onChange((sources) => this.broadcast("sources", sources));
    // Keepalive through proxies, and a revoked device is cut off within a minute.
    setInterval(() => this.#sweep(), 30_000).unref();
  }

  get name(): string {
    return process.env.DABLOONS_NAME || hostname();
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
    this.#send(socket, "sources", this.#connectors.sources());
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
        case "confirm": {
          if (typeof data.id !== "string" || typeof data.revision !== "string") throw new EditError("confirm needs id and revision", 422);
          await approveTransaction(this.#ledger, data.id, data.revision);
          reply("ack");
          return;
        }
        default:
          reply("error", { code: "unknown_type", message: `Unknown message type ${String(message.type)}` });
      }
    } catch (error) {
      const status = error instanceof EditError ? error.status : 500;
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
