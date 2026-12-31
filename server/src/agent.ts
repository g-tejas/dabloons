/**
 * The ledger agent: a pi-durable harness with full access to the money checkout.
 *
 * It runs with the coding tools (read, write, edit, bash) in the checkout, plus
 * tools to query the ledger database and send push notifications, and whatever
 * the configured connectors add (connectors/). Conversations
 * are durable (stored in agent.sqlite): a run survives a restart or a dropped
 * request and finishes anyway. The AI tab's chat catalog shares that database;
 * each paired device follows its own selection.
 */
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels, type Models } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import {
  createRegistry, defineExtension, defineTool, Harness, LiveDoc, section, wrapTool,
  type Conversation, type ConversationId, type ConversationView, type EntryId, type Extension,
  type InboxState, type LiveState, type Registry, type ToolRegistration,
} from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { bool, num, obj, opt, str } from "@earendil-works/pi-schema";

import { type Attachment, parseAttachmentNote, saveAttachments } from "./attachments.ts";
import { AgentError, ChatCatalog, chatTitle, type ChatEdit } from "./chat-catalog.ts";
import type { ChatGPTStore } from "./chatgpt.ts";
import type { CredentialStore } from "./credentials.ts";
import { appPrompt, instructionsPath, readInstructions } from "./instructions.ts";
import { withFileLock } from "./journal-lock.ts";
import { changeJournal } from "./ledger/change.ts";
import type { Ledger } from "./ledger/ledger.ts";
import { log } from "./log.ts";
import type { Notifier } from "./push.ts";
import { runQuery } from "./query.ts";
import { DEFAULTS, readSettings, settingsPath } from "./settings.ts";

const context = BACKGROUND_CONTEXT;

type ShortcutInput = { source: string; capturedAt: string; instructions: string };

export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; created_at: string; attachments?: Attachment[] };
export type ChatSession = {
  /** The conversation selected on this device. */
  id: string;
  /** Order snapshots taken for HTTP and the stream, not their network arrival. */
  revision: number;
  running: boolean;
  paused: boolean;
  queued: ChatMessage[];
  messages: ChatMessage[];
};

/** The agent's own settings, set from the app like a connector's credentials (scope `agent`). */
export const AGENT_SETTINGS = [
  { key: "anthropicApiKey", label: "Anthropic API key", secret: true, env: "ANTHROPIC_API_KEY", help: "Claude API usage is billed by Anthropic." },
  { key: "openrouterApiKey", label: "OpenRouter API key", secret: true, env: "OPENROUTER_API_KEY", help: "Manage keys at openrouter.ai/keys. OpenRouter bills API usage separately." },
];

/**
 * Today's date, as the ledger build counts days. Without it a model takes the
 * ledger's last date for today, and the journals reach into the coming months
 * (costs spread from a prepayment). Changes once a day, so the prompt cache holds.
 */
function today(): string {
  const now = new Date();
  const long = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return appPrompt("Today", { date: `${long} (${now.toLocaleDateString("sv")})` });
}

/** The instructions (instructions.ts), read on every run so an edit applies at once. */
function instructions(): string {
  try {
    return `From ${instructionsPath()} (the user can read and edit it in the app):\n\n${readInstructions().text.trim()}`;
  } catch {
    return `(${instructionsPath()} is missing.)`;
  }
}

export class Agent {
  readonly harness: Harness;
  /** Install or replace extensions while running (connectors add theirs). */
  readonly registry: Registry;
  readonly #chats: ChatCatalog;
  readonly #models: Models;
  #revision = Date.now() * 1000;
  readonly #streams = new Map<string, AbortController>();
  readonly #credentials: CredentialStore;
  readonly #cwd: string;

  private constructor(harness: Harness, registry: Registry, chats: ChatCatalog, credentials: CredentialStore, cwd: string, models: Models) {
    this.#models = models;
    this.harness = harness;
    this.registry = registry;
    this.#chats = chats;
    this.#credentials = credentials;
    this.#cwd = cwd;
  }

  /** A saved choice is authoritative, even if its credentials stop working. */
  get provider() {
    return this.#credentials.get("agent", "provider") ?? (this.#models.getProvider("openai") ? "chatgpt" : "openrouter");
  }

  get providers() {
    const setting = readSettings().model;
    return [
      { id: "chatgpt", label: "ChatGPT", ready: !!this.#models.getProvider("openai") },
      { id: "anthropic", label: "Claude", ready: this.#credentials.isSet("agent", "anthropicApiKey", "ANTHROPIC_API_KEY") },
      { id: "openrouter", label: "OpenRouter", ready: this.#credentials.isSet("agent", "openrouterApiKey", "OPENROUTER_API_KEY") },
    ].map((option) => {
      const { provider, modelId } = this.#modelFor(option.id, setting);
      const name = this.#models.getModel(provider, modelId)?.name ?? modelId;
      return { ...option, selected: option.id === this.provider, model: { id: modelId, name } };
    });
  }

  get configured(): boolean {
    return this.providers.some((p) => p.selected && p.ready);
  }

  // A provider-specific choice overrides the operator's shared default without
  // rewriting the ledger's settings or changing any other provider's model.
  #modelFor(id: string, setting = readSettings().model) {
    const fallback = this.#defaultModel(id, setting);
    return { provider: fallback.provider, modelId: this.#credentials.get("agent", `${id}Model`) ?? fallback.modelId };
  }

  #defaultModel(provider: string, model: string) {
    if (provider === "anthropic") {
      const claude = model.replace(/^anthropic\//, "").replaceAll(".", "-");
      return { provider, modelId: claude.startsWith("claude-") ? claude : "claude-sonnet-5-5" };
    }
    if (provider === "chatgpt") {
      const openai = /^(openai\/|gpt-|o[1-9]|chat-)/.test(model) ? model : DEFAULTS.model;
      return { provider: "openai", modelId: openai.replace(/^openai\//, "") };
    }
    return { provider: "openrouter", modelId: model.includes("/") ? model : `openai/${model}` };
  }

  get #model() {
    return this.#modelFor(this.provider);
  }

  /** Existing chats remember their last model, including when paused. */
  async #syncModel(conversation: Conversation) {
    const { model } = await conversation.agent(context);
    const selected = this.#model;
    if (model?.provider !== selected.provider || model?.modelId !== selected.modelId) {
      await conversation.configure({ model: selected }, context);
    }
  }

  modelsFor(id: string) {
    if (!this.providers.some((p) => p.id === id)) throw new AgentError("Unknown AI provider");
    const { provider, modelId } = this.#defaultModel(id, readSettings().model);
    return this.#models.getModels(provider)
      .filter((model) => !model.id.endsWith(":batch"))
      .map((model) => ({ id: model.id, name: model.name, isDefault: model.id === modelId }));
  }

  selectModel(id: string, modelId: string) {
    const model = this.modelsFor(id).find((model) => model.id === modelId);
    if (!model) throw new AgentError("This model is not available for that provider");
    this.#credentials.set("agent", { [`${id}Model`]: model.isDefault ? "" : model.id });
  }

  selectProvider(id: string) {
    const option = this.providers.find((p) => p.id === id);
    if (!option?.ready) throw new AgentError("Connect this provider before selecting it");
    const { provider, modelId } = this.#modelFor(id);
    if (!this.#models.getModel(provider, modelId)) throw new AgentError(`${option.label} does not support the configured model`);
    this.#credentials.set("agent", { provider: id });
  }

  static async open(options: {
    dataDir: string;
    ledger: Ledger;
    notifier: Notifier;
    credentials: CredentialStore;
    chatGPT?: ChatGPTStore;
    /** More tools, prompt sections and hooks (connectors add theirs later through `registry`). */
    extensions?: Extension[];
  }) {
    const { dataDir, ledger, notifier, credentials, chatGPT } = options;
    // Keep auth separate. Model requests target one explicit provider, never a fallback.
    const models = createModels({
      credentials: chatGPT,
      authContext: {
        env: async (name) => {
          const spec = AGENT_SETTINGS.find((setting) => setting.env === name);
          return spec ? credentials.get("agent", spec.key, name) : undefined;
        },
        fileExists: async () => false,
      },
    });
    models.setProvider(anthropicProvider());
    models.setProvider(openrouterProvider());
    if (chatGPT) models.setProvider(openaiProvider());

    const queryLedger = defineTool({
      name: "query_ledger",
      description:
        "Run one read-only SQLite query on the ledger database (built from the journals within seconds of any change). " +
        "Tables: transactions, transaction_postings, postings, balances_daily, accounts, holdings, prices, subscriptions, budgets, budget_status, meta; amounts in the home currency (meta currency). " +
        "SELECT sql FROM sqlite_master shows the schema with comments.",
      parameters: obj({ sql: str(), limit: opt(num()) }),
      execute: async (args) => {
        const snapshot = await ledger.current();
        if (!snapshot) throw new Error(ledger.error ?? "The ledger has not been built yet");
        const result = runQuery(snapshot, args.sql, Math.min(args.limit ?? 200, 2000));
        return { output: [{ type: "text", text: JSON.stringify(result) }] };
      },
    });
    const notify = defineTool({
      name: "notify",
      description: "Send a push notification to the user's phone. `url` may be a dabloons:// deep link (dabloons://queue opens the review queue).",
      parameters: obj({ title: str(), body: str(), url: opt(str()) }),
      execute: async (args) => {
        const delivered = await notifier.send({ title: args.title, body: args.body, url: args.url });
        return { output: [{ type: "text", text: delivered ? `Delivered to ${delivered} device(s).` : "No device received it." }] };
      },
    });
    const listChats = defineTool({
      name: "list_chats",
      description: "Find recent user-visible chats by title. Returns up to 30 IDs, titles and busy states, not private background runs.",
      parameters: obj({ search: opt(str()) }),
      execute: async ({ search }) => {
        const needle = search?.trim().toLowerCase() ?? "";
        const rows = (await agent.chats()).filter((row) => !row.empty && row.title.toLowerCase().includes(needle));
        return { output: [{ type: "text", text: JSON.stringify(rows.slice(0, 30).map(({ id, title, running }) => ({ id, title, running }))) }] };
      },
    });
    const post = async (args: { id?: string; title?: string; message: string; notify?: boolean }, requestId: string) => {
      const result = await agent.#postChat(args, requestId);
      if (result.status === "busy") throw new AgentError("The chat is busy. Don't interrupt it.");
      if (args.notify && result.status === "sent") {
        await notifier.send({ title: "dabloons", body: "You have a new message.", url: `dabloons://chat/${result.id}`, threadId: `chat-${result.id}` })
          .catch((error) => log.warn(`Chat push failed: ${error}`));
      }
      return { output: [{ type: "text" as const, text: `Posted to chat ${result.id}.` }] };
    };
    const createChat = defineTool({
      name: "create_chat",
      description: "Start a user-visible chat with an assistant message. Set notify=true for a push. Does not switch chats or start another run.",
      parameters: obj({ title: str(), message: str(), notify: opt(bool()) }),
      execute: (args, api) => post(args, `post:${api.conversationId}:${api.callId}`),
    });
    const appendChat = defineTool({
      name: "append_chat",
      description: "Add an assistant message to an idle chat from list_chats. Set notify=true for a push.",
      parameters: obj({ id: str(), message: str(), notify: opt(bool()) }),
      execute: (args, api) => post(args, `post:${api.conversationId}:${api.callId}`),
    });
    // Only actual app messages can authorise an edit, never a connector job or a tool result.
    const lockedWrites = (CodingTools.tools ?? [])
      .filter((tool) => tool.name === "edit" || tool.name === "write")
      .map((tool) =>
        wrapTool(tool as ToolRegistration, (base) => ({
          ...base,
          execute: (args, api, ctx) => {
            const path = (args as { path?: unknown }).path;
            if (typeof path !== "string") return base.execute(args, api, ctx);
            const file = resolve(ledger.root, path);
            if (ledger.hooksDir && file.startsWith(`${ledger.hooksDir}/`)) throw new Error("Hooks are operator-managed");
            if (!file.endsWith(".journal")) return withFileLock(file, () => base.execute(args, api, ctx));
            return changeJournal(ledger, file, async (candidate) => {
              const result = await base.execute({ ...(args as object), path: candidate }, api, ctx);
              if ("kind" in result) throw new Error("Journal edit did not complete");
              return { ...result, output: [{ type: "text" as const, text: `Updated ${path}` }] };
            }, async () => {
              const chat = await harness.conversation(api.conversationId, context);
              if (!chat) return undefined;
              const entries = await chat.entries({ order: "descending" }, 100, undefined, context);
              const last = entries.items.find((entry) => entry.kind === "dabloons.user" || entry.kind === "pi.user" || entry.kind === "dabloons.shortcut");
              const message = last?.model?.[0];
              return last?.kind === "dabloons.user" && message ? userContent(message.content).text : undefined;
            });
          },
        })),
      );
    // A Siri conversation selects just this extension, not the shell, connector
    // tools, private instructions, or the normal agent's write-capable prompt.
    const queryExtension = defineExtension({ name: "ledger-query", tools: [queryLedger] });
    const LedgerExtension = defineExtension({
      name: "ledger",
      tools: [notify, listChats, createChat, appendChat],
      wraps: lockedWrites,
      sections: [
        section("preamble", () => appPrompt("Ledger agent", {
          currency: readSettings().currency,
          settings: settingsPath() || "(no settings file configured)",
        }), { tag: false }),
        section("interactive-replies", () => appPrompt("Interactive replies"), { tag: false }),
        section("today", today, { tag: false }),
        section("cwd", (input) => input.env?.cwd),
        section("ledger-instructions", instructions),
      ],
    });

    const registry = createRegistry();
    registry.install(CodingTools);
    registry.install(queryExtension);
    registry.install(LedgerExtension);
    for (const extension of options.extensions ?? []) registry.install(extension);

    const db = await openNodeSqliteDatabase(join(dataDir, "agent.sqlite"));
    await db.exec("PRAGMA secure_delete = ON");
    const storage = await SqliteStorage.open(db);
    const harness = await Harness.open(
      storage,
      {
        models,
        registry,
        env: ({ cwd }: { readonly cwd?: string }) => new NodeExecutionEnv({ cwd: cwd ?? ledger.root }),
        settings: { retry: { maxRetries: 3 }, steeringMode: "all" },
        onReport: (report) => log.warn(`agent: ${report.kind}: ${report.error instanceof Error ? report.error.message : String(report.error)}`),
      },
      context,
    );
    const chats = new ChatCatalog(db, dataDir);
    const agent = new Agent(harness, registry, chats, credentials, ledger.root, models);
    await chats.init(async (id) => {
      const chat = await agent.#session(await agent.#conversation(id));
      const messages = [...chat.messages, ...chat.queued].filter((message) => message.role === "user");
      const files = messages.flatMap((message) => message.attachments ?? []);
      return { title: messages.length ? chatTitle(messages[0].content, files) : "", files };
    });
    harness.resume(); // finish runs a previous process left unfinished
    for (const row of await chats.list()) {
      if (row.running) agent.#followReply(await agent.#conversation(row.id));
    }
    return agent;
  }

  /** Serialize selection changes with admissions, never the model's work. */
  #locked<T>(work: () => Promise<T>) {
    return withFileLock(join(this.#chats.dataDir, "agent.sqlite"), work);
  }

  #withChat<T>(device: string, work: (conversation: Conversation) => Promise<T>, sessionId?: string) {
    return this.#locked(async () => {
      const id = await this.#chats.current(device);
      if (sessionId && sessionId !== id) throw new AgentError("The chat has changed");
      return work(id ? await this.#conversation(id) : await this.#create(device));
    });
  }

  async #conversation(id: string) {
    const chat = await this.harness.conversation(Number(id) as ConversationId, context);
    if (!chat) throw new AgentError("This chat no longer exists");
    return chat;
  }

  #newConversation() {
    return this.harness.createConversation(
      { ownership: { kind: "ownerless" }, agent: { model: this.#model, cwd: this.#cwd } }, context,
    );
  }

  async #create(device: string) {
    const chat = await this.#newConversation();
    await this.#chats.create(device, chat.id);
    return chat;
  }

  #detach(device: string) {
    this.#streams.get(device)?.abort();
    this.#streams.delete(device);
  }

  chats() {
    return this.#locked(() => this.#chats.list());
  }

  onUnread?: (unread: Record<string, string>) => void;

  unread() {
    return this.#chats.unread();
  }

  async markRead(id: string, entry: string) {
    await this.#chats.markRead(id, entry);
    await this.#announce();
  }

  async #announce() {
    this.onUnread?.(await this.unread());
  }

  // The selected chat's SSE connection may be gone by the time a reply finishes.
  #followReply(chat: Conversation) {
    void chat.waitForIdle(context).then(() => this.#announce()).catch((error) => log.warn(`Chat update: ${error}`));
  }

  attachment(id: string) {
    return this.#chats.attachment(id);
  }

  /** Don't pay for a review that can't be posted. Rechecked under the chat lock at publication. */
  async priorAdvice(watcher: string, period: string, event: string) {
    const row = await this.#chats.db.get<{ chat: number | null; event: string | null }>(
      "SELECT chat,event FROM dabloons_watch_threads WHERE watcher=? AND period=?", watcher, period);
    if (row?.chat === null) return "deleted";
    if (row?.event === event) return "duplicate";
    if (row?.chat && (await this.harness.snapshot(LiveDoc, row.chat as ConversationId, context))?.run) return "busy";
  }

  /** Read previous check-ins from the actual chats, never copy their text to the scheduler. */
  recentAdvice() {
    return this.#chats.db.all(`SELECT json_extract(e.record,'$.model[0].timestamp') AS at,
      substr(json_extract(e.record,'$.model[0].content[0].text'),1,500) AS message
      FROM entries e JOIN dabloons_watch_threads w ON w.chat=e.conversation_id
      WHERE json_extract(e.record,'$.kind')='dabloons.advice' AND json_extract(e.record,'$.model[0].timestamp')>=?
      ORDER BY e.id DESC LIMIT 6`, Date.now() - 7 * 86400000);
  }

  /** Deliberately not a harness run. No shell, journal, connector, notify, or other
   * tools are registered with this model request, even if a receipt asks for them. */
  async assess(facts: unknown, signal: AbortSignal) {
    const model = this.#models.getModel(this.#model.provider, this.#model.modelId);
    if (!model || !this.configured) throw new AgentError("Configure the AI agent to run this review");
    const result = await this.#models.completeSimple(model, {
      systemPrompt: appPrompt("Financial watcher", { instructions: instructions() }),
      messages: [{ role: "user", content: JSON.stringify(facts), timestamp: Date.now() }],
    }, { signal, maxTokens: 1800 });
    const text = messageText(result.content);
    if (result.stopReason !== "stop" || !text || /```|<\/?[a-z][^>]*>/i.test(text)) throw new AgentError("The advisor could not complete this check");
    if (/^SKIP\b/i.test(text)) return { skipped: text.replace(/^SKIP[: ]*/i, "").slice(0, 200) || "Nothing material" };
    const message = text.replace(/^PUSH:\s*/i, "").slice(0, 2400);
    if (!message) throw new AgentError("The advisor returned an empty check-in");
    return { message, notify: /^PUSH:/i.test(text) };
  }

  /** A passive entry, not a user input. No new run or selection change. */
  async #writePost(id: string, requestId: string, content: string, source: "agent" | "watcher") {
    const conversation = await this.#conversation(id);
    const view = await this.#view(conversation);
    if (liveState(view).run || queuedMessages(view).length) return false;
    await conversation.submit({ type: "write", requestId, entry: {
      kind: source === "watcher" ? "dabloons.advice" : "dabloons.post",
      model: [{ role: "assistant", content: [{ type: "text", text: content }], timestamp: Date.now(), stopReason: "stop",
        provider: "dabloons", api: source, model: source,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } }],
    } }, context);
    return true;
  }

  #postChat(input: { id?: string; title?: string; message: string }, requestId: string) {
    return this.#locked(async () => {
      const message = input.message.trim();
      const title = input.title?.trim().replace(/\s+/g, " ");
      if (!message || message.length > 12000) throw new AgentError("Write a message of 1–12000 characters");
      if (input.id === undefined && (!title || title.length > 120)) throw new AgentError("Give the chat a short title");
      const db = this.#chats.db;
      // A durable tool invocation can resume after the entry was already committed.
      const prior = await db.get<{ conversation_id: number }>("SELECT conversation_id FROM submissions WHERE request_id=?", JSON.stringify(requestId));
      if (input.id !== undefined) {
        await this.#chats.require(input.id);
        if (!await db.get("SELECT 1 FROM dabloons_chats WHERE id=? AND title!=''", input.id)) throw new AgentError("Choose a non-empty chat");
      }
      const id = String(prior?.conversation_id ?? input.id ?? (await this.#newConversation()).id);
      if (!prior && !await this.#writePost(id, requestId, message, "agent")) return { status: "busy" as const };
      await this.#chats.published(id, title ?? "");
      await this.#announce();
      return { status: prior ? "duplicate" as const : "sent" as const, id };
    });
  }

  publishAdvice(watcher: string, period: string, event: string, title: string, content: string) {
    return this.#locked(async () => {
      const db = this.#chats.db;
      let thread = await db.get<{ chat: number | null; event: string | null }>(
        "SELECT chat,event FROM dabloons_watch_threads WHERE watcher=? AND period=?", watcher, period);
      if (!thread) {
        const created = await this.#newConversation();
        thread = { chat: created.id, event: null };
        await db.run("INSERT INTO dabloons_watch_threads(watcher,period,chat) VALUES(?,?,?)", watcher, period, created.id);
      }
      if (!thread.chat) return { status: "deleted" as const };
      const id = String(thread.chat);
      if (thread.event === event) return { status: "duplicate" as const, id };
      if (!await this.#writePost(id, `advice:${event}`, content, "watcher")) return { status: "busy" as const };
      await this.#chats.published(id, title, event);
      await this.#announce();
      return { status: "sent" as const, id };
    });
  }

  openChat(device: string, options: { select?: string; reuse?: string }) {
    return this.#locked(async () => {
      const { select, reuse } = options;
      const id = select ?? (reuse && await this.#chats.vacant(reuse) ? reuse : undefined);
      if (id) await this.#chats.select(device, id);
      const chat = id ? await this.#conversation(id) : await this.#create(device);
      this.#detach(device);
      return this.#session(chat);
    });
  }

  editChat(id: string, edit: ChatEdit) {
    return this.#locked(async () => {
      await this.#chats.edit(id, edit);
      return this.#chats.list();
    });
  }

  deleteChat(device: string, id: string) {
    return this.#locked(async () => {
      await this.#chats.require(id);
      if ((await this.harness.snapshot(LiveDoc, Number(id) as ConversationId, context))?.run) {
        throw new AgentError("Stop the response before deleting this chat");
      }
      const affected = await this.#chats.delete(id);
      await this.#announce();
      for (const viewer of affected) this.#detach(viewer);
      const current = await this.#chats.current(device);
      return this.#session(current ? await this.#conversation(current) : await this.#create(device));
    });
  }

  /**
   * Submit a message, with the parts for its attachments (attachments.ts); the
   * answer arrives on `stream()` (or by reading the chat again).
   */
  send(device: string, content: string, uploads: unknown, sessionId?: string, requestId: string = randomUUID()): Promise<ChatSession> {
    return this.#withChat(device, async (conversation) => {
      await this.#submit(conversation, requestId, content, uploads);
      return this.#session(conversation);
    }, sessionId);
  }

  /** Admit once under the catalog lock, but never hold it while Siri waits for the model. */
  ask(device: string, id: string, question: string) {
    return this.#locked(async () => {
      if (!this.configured) throw new AgentError("Configure the AI agent before asking a question");
      const request = `ask:${device}:${id}`;
      const query = this.registry.snapshot().extension("ledger-query");
      if (!query) throw new AgentError("Ledger queries unavailable");
      const chat = await this.#chats.shortcut(request, async () => {
        const conversation = await this.harness.createConversation({
          ownership: { kind: "ownerless" },
          agent: { model: this.#model, extensions: [query], maxTurns: 6,
            instructions: appPrompt("Siri", { today: today(), currency: readSettings().currency }) },
        }, context);
        return conversation.id;
      }, question);
      if (chat === null) throw new AgentError("This question was deleted");
      const conversation = await this.#conversation(String(chat));
      if (await conversation.commit((tx) => tx.submissionByRequest(conversation.id, request), context)) return null;
      await conversation.submit({ type: "input", content: question, requestId: request,
        entry: { kind: "dabloons.shortcut", data: question } }, context);
      this.#followReply(conversation);
      return { id: String(chat), answer: this.#spokenReply(conversation) };
    });
  }

  async #spokenReply(conversation: Conversation) {
    await conversation.waitForIdle(context);
    const view = await this.#view(conversation);
    const last = view.entries.at(-1);
    if (liveState(view).runFailure || last?.kind !== "pi.assistant") return null;
    // Never read a subsequent in-app turn, a tool result or a partial failure out loud.
    const messages = await this.#messages(conversation, last.id);
    if (messages.filter((m) => m.role === "user").length !== 1) return null;
    const answer = messageText(last.model?.[0]?.content);
    return answer && answer.length <= 600 && !/```|https?:\/\/|<[^>]+>/.test(answer) ? answer : null;
  }

  sendShortcut(device: string, id: string, content: string, uploads: unknown, shortcut: ShortcutInput) {
    return this.#locked(async () => {
      if (!this.configured) throw new AgentError("Configure the AI agent before sending shortcuts");
      const request = `${device}:${id}`;
      const chat = await this.#chats.shortcut(request, async () => (await this.#newConversation()).id);
      if (chat !== null) await this.#submit(await this.#conversation(String(chat)), request, content, uploads, shortcut);
    });
  }

  async #submit(conversation: Conversation, requestId: string, content: string, uploads: unknown, shortcut?: ShortcutInput) {
    // Check before saving any files: a retry must not leave a duplicate upload.
    const key = `${shortcut ? "shortcut" : "chat"}:${requestId}`;
    if (await conversation.commit((tx) => tx.submissionByRequest(conversation.id, key), context)) return;
    await this.#syncModel(conversation);
    const text = shortcut ? appPrompt("Shortcut", { payload: JSON.stringify({ ...shortcut, input: content }) }) : content;
    const { attachments, parts } = saveAttachments(this.#chats.dataDir, uploads);
    const input = parts.length ? [...(text ? [{ type: "text" as const, text }] : []), ...parts] : text;
    await this.#chats.sent(conversation.id, content, attachments);
    const entry = shortcut
      ? { kind: "dabloons.shortcut", data: [shortcut.source || "Shortcuts", shortcut.instructions, content].filter(Boolean).join("\n") }
      : { kind: "dabloons.user", data: requestId };
    await conversation.submit({
      type: "input", content: input, whenBusy: shortcut ? "followUp" : "steer", onAbort: "keep", requestId: key, entry,
    }, context);
    this.#followReply(conversation);
  }

  /** Pause keeps queued steers. Continue uses the existing context, never resubmits a message. */
  control(device: string, sessionId: string, action: "pause" | "resume" | "force", messageId?: string): Promise<ChatSession> {
    return this.#withChat(device, async (conversation) => {
      const value = await this.#view(conversation);
      const { run, runFailure } = liveState(value);
      if (action === "pause") {
        if (run) await conversation.abort(context);
      } else if (action === "resume") {
        if (!run && runFailure?.reason === "aborted") {
          await this.#syncModel(conversation);
          await conversation.submit({ type: "continue" }, context);
        }
      } else if (queuedMessages(value).some((message) => message.id === messageId)) {
        // Target only the generation we saw. If the steer just landed at a tool
        // boundary, the next generation is already answering it: leave it alone.
        if (run) {
          await this.harness.abortTask(run.taskId, context);
          await this.harness.waitForTask(run.taskId, context);
        }
        const next = await this.#view(conversation);
        if (!liveState(next).run && queuedMessages(next).some((message) => message.id === messageId)) {
          await this.#syncModel(conversation);
          await conversation.submit({ type: "continue" }, context);
        }
      }
      if (action !== "pause") this.#followReply(conversation);
      return this.#session(conversation);
    }, sessionId);
  }

  /**
   * Live frames for the chat until `signal` aborts: the session (messages,
   * running) and what the agent is doing right now (the answer as it streams,
   * tool calls, a retry or a failure). Sends the current frame at once, then
   * one per change, at most every 150 ms.
   */
  async stream(device: string, onFrame: (frame: ChatFrame) => void, signal: AbortSignal): Promise<void> {
    const { conversation, watch } = await this.#withChat(device, async (conversation) => {
      const selection = this.#streams.get(device) ?? new AbortController();
      this.#streams.set(device, selection);
      signal = AbortSignal.any([signal, selection.signal]);
      return { conversation, watch: await conversation.watch(context) };
    });
    let messages: ChatMessage[] = [];
    let lastEntry: EntryId | undefined;
    const emit = async (value: ConversationView) => {
      const revision = ++this.#revision;
      const newest = value.entries.at(-1)?.id;
      if (newest !== lastEntry) {
        messages = await this.#messages(conversation, newest);
        lastEntry = newest;
      }
      if (!signal.aborted) onFrame({ session: chatSession(value, revision, messages), live: liveFrame(value) });
    };
    const stop = () => void watch.stop();
    signal.addEventListener("abort", stop, { once: true });
    try {
      if (signal.aborted) return;
      await emit(watch.value);
      if (signal.aborted) return;
      // The watch folds changes while its listener is busy, including the last
      // (idle) frame. End the HTTP stream too if the watch ever fails or closes.
      watch.start(async (call) => {
        if (call.kind === "value") await emit(call.value);
        await delay(150);
      });
      await watch.closed;
    } finally {
      signal.removeEventListener("abort", stop);
      await watch.stop();
    }
  }

  async #messages(conversation: Conversation, maxEntryId?: EntryId): Promise<ChatMessage[]> {
    const messages: ChatMessage[] = [];
    let cursor;
    do {
      const page = await conversation.entries({ order: "ascending", maxEntryId }, 500, cursor, context);
      for (const entry of page.items) {
        const message = entry.model?.[0];
        const user = entry.kind === "pi.user" || entry.kind === "dabloons.user" || entry.kind === "dabloons.shortcut";
        if (!message || (!user && entry.kind !== "pi.assistant" && entry.kind !== "dabloons.advice" && entry.kind !== "dabloons.post")) continue;
        const { text, attachments } = user ? userContent(message.content) : { text: messageText(message.content), attachments: [] };
        if (!text && !attachments.length) continue; // tool-call-only turns
        messages.push({
          id: entry.kind === "dabloons.user" && typeof entry.data === "string" ? entry.data : String(entry.id),
          role: user ? "user" : "assistant",
          content: entry.kind === "dabloons.shortcut" && typeof entry.data === "string" ? entry.data : text,
          created_at: new Date(message.timestamp ?? Date.now()).toISOString(),
          ...(attachments.length ? { attachments } : {}),
        });
      }
      cursor = page.next;
    } while (cursor);
    return messages;
  }

  async #view(conversation: Conversation): Promise<ConversationView> {
    const watch = await conversation.watch(context, { min: 1 });
    const value = watch.value;
    await watch.stop();
    return value;
  }

  async #session(conversation: Conversation): Promise<ChatSession> {
    const revision = ++this.#revision;
    const value = await this.#view(conversation);
    const newest = value.entries.at(-1)?.id;
    return chatSession(value, revision, newest ? await this.#messages(conversation, newest) : []);
  }

  chat(device: string): Promise<ChatSession> {
    return this.#withChat(device, (conversation) => this.#session(conversation));
  }

  /**
   * Start a background task (the mail run) in a fresh conversation that is not
   * a chat, so the app does not list it. Returns its ID for `finishTask`.
   */
  async startTask(content: string): Promise<string> {
    const conversation = await this.#newConversation();
    await conversation.submit({ type: "input", content }, context);
    return String(conversation.id);
  }

  /** Wait for a task to finish (also one a previous process started) and return its last reply or why it failed. */
  async finishTask(id: string): Promise<{ reply: string; failure?: string }> {
    const conversation = await this.harness.conversation(Number(id) as ConversationId, context);
    if (!conversation) return { reply: "", failure: `No conversation ${id}` };
    await conversation.waitForIdle(context);
    const { runFailure } = (await this.harness.snapshot(LiveDoc, conversation.id, context)) ?? {};
    const failure = runFailure?.detail ?? runFailure?.reason;
    const last = (await this.#messages(conversation)).at(-1);
    return last?.role === "assistant" ? { reply: last.content, failure } : { reply: "", failure: failure ?? "No answer" };
  }

  async close(): Promise<void> {
    await this.harness.close(context);
  }
}

export type LiveTool = { id: string; name: string; status: string; detail?: string };
export type LiveFrame = {
  running: boolean;
  /** The answer so far, while the model is writing it. */
  text: string;
  /** This round's tool calls: name, status (pending, running, done, ...) and the gist of the arguments. */
  tools: LiveTool[];
  /** Waiting to retry after a model error. */
  retry?: string;
  /** Why the last run ended without an answer. */
  failure?: string;
};
export type ChatFrame = { session: ChatSession; live: LiveFrame };

function liveState(value: ConversationView): LiveState {
  return (value.docs["pi.live"] ?? {}) as LiveState;
}

function queuedMessages(value: ConversationView): ChatMessage[] {
  const inbox = value.docs["pi.inbox"] as InboxState | undefined;
  return (inbox?.items ?? []).flatMap((item) => {
    if (item.mode === "write") return [];
    const { text, attachments } = userContent(item.content);
    const data = item.entry?.data;
    const id = item.entry?.kind === "dabloons.user" && typeof data === "string" ? data : `queued_${item.id}`;
    const content = item.entry?.kind === "dabloons.shortcut" && typeof data === "string" ? data : text;
    return [{ id, role: "user" as const, content, attachments, created_at: "" }];
  });
}

function chatSession(value: ConversationView, revision: number, messages: ChatMessage[]): ChatSession {
  const { run, runFailure } = liveState(value);
  const paused = !run && runFailure?.reason === "aborted";
  if (runFailure && !run && !paused && messages.at(-1)?.role === "user") {
    const content = `Could not answer: ${runFailure.detail ?? runFailure.reason}`;
    messages = [...messages, { id: "failure", role: "assistant", content, created_at: new Date().toISOString() }];
  }
  return { id: String(value.conversation.id), revision, running: Boolean(run), paused, queued: queuedMessages(value), messages };
}

function liveFrame(value: ConversationView): LiveFrame {
  const live = liveState(value);
  // Arguments of the tool calls, from the assistant entries in the window.
  const args = new Map<string, Record<string, unknown>>();
  for (const entry of value.entries) {
    if (entry.kind !== "pi.assistant") continue;
    const content = entry.model?.[0]?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content as { type?: string; id?: string; arguments?: Record<string, unknown> }[]) {
      if (block?.type === "toolCall" && block.id) args.set(block.id, block.arguments ?? {});
    }
  }
  const gist = (a: Record<string, unknown> | undefined) => {
    const value = a?.command ?? a?.path ?? a?.sql ?? a?.title;
    return typeof value === "string" ? value.replace(/\s+/g, " ").slice(0, 120) : undefined;
  };
  return {
    running: Boolean(live?.run),
    text: messageText(live?.generation?.message?.content),
    tools: (live?.tools ?? []).map((t) => ({ id: t.callId, name: t.name, status: t.status, detail: gist(args.get(t.callId)) })),
    retry: live?.generation?.retry?.error,
    failure: live.runFailure?.reason === "aborted" ? undefined : live.runFailure?.detail ?? live.runFailure?.reason,
  };
}

/** A user message's text and its attachments (their note lines, not shown as text). */
function userContent(content: unknown): { text: string; attachments: Attachment[] } {
  if (!Array.isArray(content)) return { text: messageText(content), attachments: [] };
  const attachments: Attachment[] = [];
  const text: string[] = [];
  for (const part of content as { type?: string; text?: unknown }[]) {
    if (part?.type !== "text" || typeof part.text !== "string") continue;
    const attachment = parseAttachmentNote(part.text);
    if (attachment) attachments.push(attachment);
    else text.push(part.text);
  }
  return { text: text.join("\n").trim(), attachments };
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .filter((part): part is { type: "text"; text: string } => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();
}
