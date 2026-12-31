/**
 * dabloons server.
 *
 * 1. Serves the ledger: finance.sqlite built in memory from the hledger journals
 *    in the money checkout (the only source of truth) whenever they change.
 * 2. Speaks the dabloons protocol (protocol.ts) with every paired device over a
 *    WebSocket: new snapshots, the pending transactions, source status, and
 *    confirms from the app. Devices pair with a one-time code (devices.ts, cli.ts).
 * 3. Hosts the ledger agent (pi-durable), which edits the journals directly;
 *    the app's AI tab talks to it. It never touches git: ops/ledger-sync (a
 *    systemd timer) commits and pushes journal changes every minute.
 * 4. Runs the connectors (connectors/): Fastmail, IBKR, ... hand new data to
 *    the agent, which books it as pending transactions.
 * 5. Sends push notifications: for new pending transactions, when something
 *    breaks (alerts.ts), and on request (POST /v1/notify, the agent's notify tool).
 */
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

import compress from "@fastify/compress";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyReply } from "fastify";

import { Agent } from "./agent.ts";
import { Watchers } from "./watchers.ts";
import { AgentError } from "./chat-catalog.ts";
import { ChatGPTStore } from "./chatgpt.ts";
import { Alerts } from "./alerts.ts";
import { AttachmentError, MAX_MESSAGE_BYTES } from "./attachments.ts";
import { connectorExtension } from "./connector-tools.ts";
import { ConnectorError, ConnectorHost } from "./connectors.ts";
import { CredentialStore } from "./credentials.ts";
import { DeviceRegistry, PairingError, type Device } from "./devices.ts";
import { approveTransaction, EditError } from "./journal.ts";
import { InstructionsConflict, readInstructions, useInstructions, writeInstructions } from "./instructions.ts";
import { Ledger, type Snapshot } from "./ledger/ledger.ts";
import { log } from "./log.ts";
import { printPairing } from "./pairing.ts";
import { dropPrivileges } from "./privileges.ts";
import { pendingTransactions, reviewNotice } from "./pending.ts";
import { PROTOCOL, ProtocolHub } from "./protocol.ts";
import { Notifier } from "./push.ts";
import { runQuery } from "./query.ts";
import { commentOnTransaction } from "./review.ts";
import { readSettings, SettingsError, settingsDoc, settingsPath, useSettings, writeSettings } from "./settings.ts";

declare module "fastify" {
  interface FastifyRequest {
    /** The paired device making the request (set by the auth hook). */
    device: Device | null;
  }
}

export type ServeOptions = {
  host: string;
  port: number;
  /** The URL phones reach the server at (for the pairing QR code). */
  url?: string;
  /** Shown in the app; default the host name. */
  name?: string;
  /** The hledger journal (the ledger's main file). */
  journal: string;
  /** The agent's instructions (instructions.ts); created from agent.example.md if missing. */
  agentMd: string;
  /** The user's settings (settings.ts); only what differs from the defaults. */
  cfg: string;
  watchers: string;
  dataDir: string;
  /** Kept apart from what the agent can read; see credentials.ts. */
  credentialsDir: string;
  connectorsDir: string;
  hooksDir: string;
  hledger?: string;
  /** Also write each build here (for Grafana). */
  publish?: string;
};

export async function serve(options: ServeOptions): Promise<void> {
  const { dataDir, port } = options;

  // Opened before dropping root (in the container): the APNs key, then the
  // credentials (which also take secret-looking variables out of the environment).
  const devices = new DeviceRegistry(`${dataDir}/devices.json`);
  const notifier = new Notifier(devices);
  const credentials = new CredentialStore(options.credentialsDir);
  const chatGPT = await ChatGPTStore.open(options.credentialsDir);
  const ledger = new Ledger(options.journal, { hledger: options.hledger, publish: options.publish, hooksDir: options.hooksDir });
  dropPrivileges();
  useSettings(options.cfg);
  if (useInstructions(options.agentMd)) log.info(`Started the agent's instructions at ${options.agentMd} from agent.example.md`);

  const agent = await Agent.open({ dataDir, ledger, notifier, credentials, chatGPT });
  const watchers = new Watchers(options.watchers, dataDir, ledger, agent, notifier);

  // A push for each transaction the queue gains, in journal order; iOS stacks them.
  // Its buttons (category "review") approve it or comment on it without opening the app.
  ledger.onChange((previous, next) => {
    if (!previous) return;
    const added = pendingTransactions(next).filter((transaction) => !previous.pending.has(transaction.revision));
    if (added.length === 0) return;
    const waiting = next.pending.size;
    const settings = readSettings();
    void (async () => {
      for (const transaction of added) {
        await notifier
          .send({
            ...reviewNotice(transaction, waiting, settings),
            badge: waiting,
            url: "dabloons://queue",
            threadId: "review",
            category: "review",
            data: { id: transaction.id, revision: transaction.revision },
          })
          .catch((error) => log.warn(`push notification failed: ${error}`));
      }
    })();
  });
  // Problems the devices should see: an alert while it lasts, a push when it starts.
  const alerts = new Alerts();
  alerts.onChange((_alerts, raised) => {
    if (!raised) return;
    const body = raised.message.length > 300 ? `${raised.message.slice(0, 299)}…` : raised.message;
    void notifier
      .send({ title: raised.title, body, url: "dabloons://alerts", threadId: "alerts" })
      .catch((error) => log.warn(`push notification failed: ${error}`));
  });
  ledger.onError((error) => {
    if (!error) return alerts.clear("ledger");
    // hledger's own words, without its preamble and with paths relative to the ledger.
    const why = error
      .replace(/^hledger \S+ failed:\s*/, "")
      .replace(/^hledger: Error: /, "")
      .replaceAll(`${ledger.root}/`, "")
      .trim();
    alerts.raise("ledger", "The ledger stopped updating", `${why}\n\nThe app shows the last version that built until this is fixed.`);
  });
  const stopWatch = ledger.watch();

  // Outside data (email, IBKR, ...) → the agent → pending transactions. The agent can write new connectors.
  const connectors = new ConnectorHost(options.connectorsDir, { agent, ledger, notifier, dataDir }, credentials);
  agent.registry.install(connectorExtension(connectors));
  await connectors.start();
  const hub = new ProtocolHub({ ledger, devices, connectors, agent, credentials, alerts, name: options.name });

  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  await app.register(compress, { customTypes: /^application\/(json|vnd\.sqlite3)/, threshold: 1000 });
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });

  class HttpError extends Error {
    readonly status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }

  app.setErrorHandler((error: Error & { statusCode?: number; status?: number }, _request, reply) => {
    const status =
      error instanceof HttpError || error instanceof EditError || error instanceof ConnectorError || error instanceof AttachmentError ? error.status
      : error instanceof PairingError ? 403
      : error instanceof AgentError ? 409
      : error.statusCode ?? 500;
    if (status >= 500) log.error(error.stack ?? String(error));
    void reply.status(status).send({ detail: error.message });
  });

  async function snapshot(): Promise<Snapshot> {
    const current = await ledger.current();
    if (!current) throw new HttpError(503, ledger.error ?? "The ledger has not been built yet");
    return current;
  }

  const text = (value: unknown, name: string, max = 20_000): string => {
    if (typeof value !== "string" || !value.trim()) throw new HttpError(422, `${name} is required`);
    if (value.length > max) throw new HttpError(422, `${name} is too long`);
    return value;
  };

  // --- pairing and auth ---------------------------------------------------------------

  // Everything but these needs a paired device's token.
  const OPEN = new Set(["/v1/health", "/v1/pair"]);
  app.decorateRequest("device", null);
  app.addHook("onRequest", async (request) => {
    if (OPEN.has(request.url.split("?")[0]!)) return;
    const header = request.headers.authorization;
    const device = devices.authenticate(header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined);
    if (!device) throw new HttpError(401, "This device is not paired with this server. Pair it again with `dabloons pair`.");
    request.device = device;
  });

  app.get("/v1/health", async () => ({ status: "ok", server: "dabloons", name: hub.name, protocol: PROTOCOL, push: notifier.configured }));

  // A one-time code from `dabloons pair` → this device's token (shown once).
  app.post<{ Body: { code?: string; name?: string } }>("/v1/pair", async (request) => {
    const { device, token } = devices.pair(text(request.body?.code, "code", 40), typeof request.body?.name === "string" ? request.body.name : "Device");
    log.info(`paired ${device.name} (${device.id})`);
    return { token, device: { id: device.id, name: device.name }, server: { name: hub.name, protocol: PROTOCOL } };
  });

  // --- the protocol -------------------------------------------------------------------

  hub.register(app);

  // --- ledger ---------------------------------------------------------------------

  app.get("/v1/snapshot", async (request, reply: FastifyReply) => {
    const current = await snapshot();
    const etag = `"${current.version}"`;
    reply.headers({ etag, "x-ledger-version": current.version, "cache-control": "no-cache" });
    if (request.headers["if-none-match"] === etag) return reply.status(304).send();
    return reply.type("application/vnd.sqlite3").send(Buffer.from(current.data.buffer, current.data.byteOffset, current.data.byteLength));
  });

  app.get<{ Querystring: { sql?: string } }>("/v1/ledger/query", async (request) => {
    try {
      return runQuery(await snapshot(), text(request.query.sql, "sql"));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, `SQL error: ${(error as Error).message}`);
    }
  });

  // Approve a pending transaction (as the protocol's confirm): for a notification's
  // Approve button, which has seconds in the background, too few to open the socket.
  app.post<{ Body: { id?: string; revision?: string } }>("/v1/transactions/confirm", async (request, reply) => {
    const { id, revision } = request.body ?? {};
    const device = request.device!;
    const approved = await approveTransaction(ledger, text(id, "id"), text(revision, "revision"));
    log.info(`${device.name} (${device.id}) confirmed ${approved.header} (${approved.file}:${approved.line}) from a notification`);
    return reply.status(204).send();
  });

  // A comment from the review: the agent acts on it in the background; answers at once.
  app.post<{ Body: { id?: string; revision?: string; comment?: string } }>("/v1/transactions/comment", async (request, reply) => {
    const { id, revision, comment } = request.body ?? {};
    const run = await commentOnTransaction(agent, ledger, text(id, "id"), text(revision, "revision"), text(comment, "comment", 4000));
    return reply.status(202).send({ run });
  });

  // --- notifications ----------------------------------------------------------------

  app.post<{ Body: { title?: string; body?: string; url?: string } }>("/v1/notify", async (request) => {
    const delivered = await notifier.send({
      title: text(request.body?.title, "title", 200),
      body: text(request.body?.body, "body", 2000),
      url: request.body?.url,
    });
    return { delivered };
  });

  // --- AI tab: shared history, per-device selection ------------------------------------

  // Account credits and per-key spending are different. Keep spend available if
  // the key can't read the account's credits.
  app.get("/v1/agent/openrouter/usage", async (_request, reply) => {
    reply.header("cache-control", "private, no-store");
    const key = credentials.get("agent", "openrouterApiKey", "OPENROUTER_API_KEY");
    if (!key) throw new HttpError(409, "Add an OpenRouter API key first");
    const query = async (resource: "key" | "credits") => {
      const response = await fetch(`https://openrouter.ai/api/v1/${resource}`, {
        headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      // Never forward a provider 401 (the app would unpair), raw errors or key metadata.
      if (response?.status === 401 || response?.status === 403) throw new HttpError(422, "Check your OpenRouter API key");
      if (!response?.ok) throw new HttpError(502, "Could not reach OpenRouter");
      const result = await response.json().catch(() => null) as { data?: Record<string, unknown> } | null;
      return result?.data;
    };
    const [data, credits] = await Promise.all([query("key"), query("credits").catch(() => undefined)]);
    const { total_credits, total_usage } = credits ?? {};
    if (!data || ![data.usage_daily, data.usage_weekly, data.usage_monthly, data.usage].every(Number.isFinite)) {
      throw new HttpError(502, "OpenRouter usage is unavailable");
    }
    return {
      balance: typeof total_credits === "number" && typeof total_usage === "number" ? total_credits - total_usage : null,
      today: data.usage_daily, week: data.usage_weekly, month: data.usage_monthly, total: data.usage,
      monthlyLimit: data.limit_reset === "monthly" && Number.isFinite(data.limit) ? data.limit : null,
      remaining: data.limit_reset === "monthly" && Number.isFinite(data.limit_remaining) ? data.limit_remaining : null,
    };
  });

  // The agent's instructions (--agent-md): read, and save if unchanged since read.
  // Send the catalog only when the picker opens, not with every connector status update.
  app.get<{ Params: { provider: string } }>("/v1/agent/models/:provider", async (request) =>
    agent.modelsFor(request.params.provider));

  app.get("/v1/agent/instructions", async () => readInstructions());
  app.put<{ Body: { text?: string; version?: string } }>("/v1/agent/instructions", async (request) => {
    try {
      return writeInstructions(text(request.body?.text, "text", 200_000), text(request.body?.version, "version", 100));
    } catch (error) {
      if (error instanceof InstructionsConflict) throw new HttpError(409, error.message);
      throw error;
    }
  });

  // The user's settings (--cfg): read, and save if unchanged since read.
  app.get("/v1/settings", async () => settingsDoc());
  app.put<{ Body: { settings?: unknown; version?: string } }>("/v1/settings", async (request) => {
    try {
      const saved = writeSettings(request.body?.settings, text(request.body?.version, "version", 100));
      log.info(`settings updated (${settingsPath()})`);
      await ledger.current();
      return saved;
    } catch (error) {
      if (error instanceof SettingsError) throw new HttpError(error.status, error.message);
      throw error;
    }
  });

  app.get("/v1/chat", async (request) => agent.chat(request.device!.id));
  app.get("/v1/chat/sessions", async () => agent.chats());
  app.post<{ Body: { reuse?: unknown } }>("/v1/chat/sessions", async (request) => {
    const reuse = request.body?.reuse;
    return agent.openChat(request.device!.id, { reuse: reuse === undefined ? undefined : text(reuse, "reuse", 100) });
  });
  type ChatParams = { Params: { id: string } };
  app.post<ChatParams & { Body: { entry?: string } }>("/v1/chat/sessions/:id/read", async (request, reply) => {
    await agent.markRead(request.params.id, text(request.body?.entry, "entry", 32));
    return reply.status(204).send();
  });
  app.post<ChatParams>("/v1/chat/sessions/:id/select", async (request) => agent.openChat(request.device!.id, { select: request.params.id }));
  app.patch<ChatParams & { Body: { title?: unknown; pinned?: unknown } }>("/v1/chat/sessions/:id", async (request) => {
    const { title, pinned } = request.body ?? {};
    if (pinned !== undefined && typeof pinned !== "boolean") throw new HttpError(422, "pinned must be a boolean");
    if (title === undefined && pinned === undefined) throw new HttpError(422, "Set a title or pinned state");
    return agent.editChat(request.params.id, { title: title === undefined ? undefined : text(title, "title", 120).trim().replace(/\s+/g, " "), pinned });
  });
  app.delete<ChatParams>("/v1/chat/sessions/:id", async (request) => agent.deleteChat(request.device!.id, request.params.id));

  // A message with any attachments (base64; attachments.ts saves them for the agent).
  app.post<{ Body: { content?: unknown; attachments?: unknown; sessionId?: unknown; requestId?: unknown } }>(
    "/v1/chat/messages",
    { bodyLimit: MAX_MESSAGE_BYTES },
    async (request) => {
      const { content, attachments, sessionId, requestId } = request.body ?? {};
      const session = sessionId === undefined ? undefined : text(sessionId, "sessionId", 100);
      const id = requestId === undefined ? undefined : text(requestId, "requestId", 100);
      const message = Array.isArray(attachments) && attachments.length && (content === undefined || content === "") ? "" : text(content, "content");
      return agent.send(request.device!.id, message, attachments, session, id);
    },
  );

  // Return only this question's answer to Siri. The durable run outlives the HTTP request.
  app.post<{ Body: { question?: unknown; requestId?: unknown } }>("/v1/chat/ask", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    const { question, requestId } = request.body ?? {};
    const task = await agent.ask(request.device!.id, text(requestId, "requestId", 100), text(question, "question", 2000).trim());
    if (!task) return reply.status(202).send({ accepted: true });
    const answer = await Promise.race([task.answer, delay(7000, undefined, { ref: false })]);
    if (answer === undefined) {
      void task.answer.then(async () => {
        if (!(await agent.unread())[task.id]) return;
        await notifier.send({ title: "dabloons", body: "You have a new message.", url: `dabloons://chat/${task.id}`, threadId: `chat-${task.id}` });
      }).catch(() => log.warn("Could not notify about a Siri reply"));
      return reply.status(202).send({ accepted: true });
    }
    return { answer: answer ?? "Check the Siri chat in dabloons for details." };
  });

  // The intent needs an admission receipt, not the user's transcript or a model round trip.
  app.post<{ Body: Record<string, unknown> }>("/v1/chat/shortcuts", { bodyLimit: MAX_MESSAGE_BYTES }, async (request, reply) => {
    const { content, attachments, requestId, capturedAt, instructions, source } = request.body ?? {};
    const id = text(requestId, "requestId", 100);
    const time = Date.parse(text(capturedAt, "capturedAt", 48));
    if (!Number.isFinite(time)) throw new HttpError(422, "Invalid capture date");
    const input = !content && Array.isArray(attachments) && attachments.length ? "" : text(content, "content");
    await agent.sendShortcut(request.device!.id, id, input, attachments, {
      capturedAt: new Date(time).toISOString(),
      instructions: instructions ? text(instructions, "instructions", 2000).trim() : "",
      source: source ? text(source, "source", 120).trim() : "",
    });
    return reply.status(202).send({ accepted: true });
  });

  app.post<{ Body: { sessionId?: unknown; action?: unknown; messageId?: unknown } }>("/v1/chat/control", async (request) => {
    const { sessionId, action, messageId } = request.body ?? {};
    if (action !== "pause" && action !== "resume" && action !== "force") throw new HttpError(422, "Unknown chat action");
    return agent.control(request.device!.id, text(sessionId, "sessionId", 100), action, action === "force" ? text(messageId, "messageId", 100) : undefined);
  });

  app.get<{ Params: { id: string } }>("/v1/chat/attachments/:id", async (request, reply) => {
    const file = await agent.attachment(request.params.id);
    if (!file) throw new HttpError(404, "No such attachment");
    reply.headers({ "content-type": file.type, "cache-control": "private, no-store" });
    return reply.send(readFileSync(file.path));
  });

  // Older builds offered Undo without confirming. Never interpret that gesture as
  // permission to permanently delete the device's (possibly changed) selection.
  app.post<{ Body: { sessionId?: unknown } }>("/v1/chat/clear", async (request) =>
    agent.deleteChat(request.device!.id, text(request.body?.sessionId, "sessionId", 100)));

  // Server-sent events: one `data:` line per frame (the chat + what the agent is doing).
  const closing = new AbortController();
  app.get("/v1/chat/stream", async (request, reply) => {
    const controller = new AbortController();
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
    res.on("close", () => controller.abort());
    try {
      const signal = AbortSignal.any([controller.signal, closing.signal]);
      await agent.stream(request.device!.id, (frame) => res.write(`data: ${JSON.stringify(frame)}\n\n`), signal);
    } catch (error) {
      res.write(`event: error\ndata: ${JSON.stringify({ detail: (error as Error).message })}\n\n`);
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  });

  // ---------------------------------------------------------------------------------

  const shutdown = async () => {
    stopWatch();
    connectors.stop();
    hub.close();
    closing.abort(); // Otherwise an open chat keeps Fastify waiting for the SSE connection forever.
    await Promise.all([app.close(), watchers.stop()]);
    await agent.close();
    chatGPT?.close();
    credentials.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());

  await app.listen({ host: options.host, port });
  watchers.start();
  log.info(`dabloons listening on ${options.host}:${port}${options.url ? ` (${options.url})` : ""}`);
  if (agent.configured) log.info(`AI agent: ${agent.providers.find((provider) => provider.selected)?.label}`);
  else log.warn("AI agent not configured: run dabloons login or add a provider key in the app");
  // The first device pairs from the server's own output.
  if (!devices.list().length) await printPairing(devices, options.url ?? `http://${options.host === "0.0.0.0" ? "<this-host>" : options.host}:${port}`);
}
