/**
 * The ledger agent: a pi-durable harness with full access to the money checkout.
 *
 * It runs with the coding tools (read, write, edit, bash) in the checkout, plus
 * tools to query the ledger database and send push notifications, and whatever
 * the configured connectors add (connectors/). Conversations
 * are durable (stored in agent.sqlite): a run survives a restart or a dropped
 * request and finishes anyway. The iOS AI tab is one chat: one conversation,
 * whose ID is kept in chat.json (pi-durable compacts it as it grows).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { createRegistry, defineExtension, defineTool, Harness, section, wrapTool, type Conversation, type Extension, type Registry, type ToolRegistration } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { num, obj, opt, str } from "@earendil-works/pi-schema";

import { type Attachment, parseAttachmentNote } from "./attachments.ts";
import type { CredentialStore } from "./credentials.ts";
import { instructionsPath, readInstructions } from "./instructions.ts";
import { withFileLock } from "./journal-lock.ts";
import { changeJournal } from "./ledger/change.ts";
import type { Ledger } from "./ledger/ledger.ts";
import { log } from "./log.ts";
import type { Notifier } from "./push.ts";
import { runQuery } from "./query.ts";
import { readSettings, settingsPath } from "./settings.ts";

const context = BACKGROUND_CONTEXT;

export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; created_at: string; attachments?: Attachment[] };
export type ChatSession = {
  /** The conversation; it changes when the chat is cleared. */
  id: string;
  /** True while the agent is still working on the last message. */
  running: boolean;
  messages: ChatMessage[];
};

const PREAMBLE = `You are the ledger agent for a personal hledger ledger. Your working directory is the git checkout that holds it; the hledger journals there are the single source of truth, and you have full access to them and a full shell.

- Follow the ledger instructions below; that file (its path is given with them) is also your memory between runs. When the user gives you a lasting rule or preference ("from now on…", what a payee or account is for), add it under This ledger, short and in their words. Keep what is in progress (expected payments, receipts waiting for their bank alert, questions for the user) under Open items, and remove an item as soon as it is closed.
- Mark new and edited transactions pending (\`!\`). Change journals only with edit/write, never from the shell. Invalid changes are rejected before saving; correct the reported error and retry. Never change the validation hooks.
- Journal changes are committed and pushed automatically within a minute; do not commit or push yourself.
- The user can attach photos and files to a message (a receipt, a statement). Each comes as an \`[attachment …]\` line with its path (saved outside the ledger; never copy it into the checkout); photos also come as images. Read the rest with your tools (pdftotext for a PDF).
- Use query_ledger for numbers (balances, spending, history) and notify to reach the user's phone, for example when they asked to be told or when something needs their attention.
- The user reads your replies in the app on a phone, rendered as markdown in a column about 340px wide. Write them to be read at a glance:
  - Answer in the first sentence and bold the number that answers it. No preamble, no recap of what you looked up, no closing offer to do more.
  - Amounts in {currency} with thousands separators; drop the cents above 1,000 unless they matter.
  - A list for up to 4 items. A table only for exact figures read row by row (a list of transactions, fees by date): at most 3 columns (4 if all are short), short headers, one amount per cell with nothing after it (a note goes in its own column or below the table), and a last row labelled Total when the rows add up.
  - Account names shortened to the part that differs (food, not expenses:food); say the shared parent once, in a header or the sentence above.
  - ### headings only to split a long answer, never on a short one.
  - Never paste tool or hledger output: turn it into a sentence, a list or a table.
- The user's settings (home currency, which asset accounts are investments, retirement or receivables, account display names (an account's emoji is the start of its name), the salary account, your own model) are in {settings}: JSON with only what differs from the defaults. Change them there when the user asks; the app shows the change within seconds.
- Show, don't only tell. When an answer is numbers that change over time, compare, make up a whole or look ahead, put a chart in it without being asked, and keep the text to the takeaway. Never ask whether the user wants one. Pick the chart by the question:
  - A trend (spending by month, a balance or net worth over time): bars for amounts per period, a line for a balance.
  - A projection (when will I reach…, how much will I have by…, what if I save or spend…): the history as a solid line, the projection dashed from today on, the goal as a horizontal line marked with the date it is reached, and the assumption it rests on in the sentence above (e.g. at your last 6 months' average saving of {currency}2,100). Work it out from the ledger, not guesses; when the outcome is uncertain, show a low and a high case.
  - A comparison or breakdown (where did my money go, this month against last, what grew): horizontal bars, largest first, at most 8 (the rest as Other); two periods as paired bars.
  - A share of a whole (allocation, spending split): horizontal bars of percentages; a donut only for 5 parts or fewer.
  - Progress against a budget or goal: one bar, filled to the share reached.
  No chart for a single number, a yes or no, one transaction, a journal edit, or fewer than 4 data points: a sentence does it. Never a chart and a table of the same numbers.
  Make the point visible: what answers the question in var(--accent) (this month, the goal, the biggest category), the rest muted with var(--text-3) or a quieter series colour; key values labelled on the chart rather than in a legend; no legend for one series; tooltips showing the amount in {currency}.
- How to draw a chart: get the numbers with query_ledger, then put the chart in the reply as a fenced \`\`\`html block under its one-line takeaway; the app renders it inline in a web view the width of the chat. One chart per block. Write only a body fragment (no <html>/<head>), self-contained, with the data embedded; load at most one charting library from https://cdn.jsdelivr.net/npm/ with a pinned version (e.g. chart.js@4.4.1/dist/chart.umd.min.js, echarts@5.5.1/dist/echarts.min.js, d3@7.9.0/dist/d3.min.js), or draw SVG yourself. No other network requests. Make it responsive (maintainAspectRatio off) and give the chart's container \`height: var(--chart-height)\`: the user can open a chart full screen, where that height grows. The page reports its own height.
  The page defines the app's design as CSS variables, and the same values in JavaScript as \`palette\` for libraries that take colours in code: var(--text) (palette.text), var(--text-2) secondary, var(--text-3) muted, var(--border) for grid lines and borders, var(--accent) for a single series, var(--positive), var(--warning) and var(--danger) for good, watch and bad, and var(--c1) to var(--c6) for several series, in that order (palette.series). The background is set; keep the chart's transparent. Font var(--font) (palette.font), 11-13px for axes and labels. Keep it calm: thin lines, a subtle grid, no 3D, shadows or gradients beyond a faint area fill; money in {currency} with thousands separators; labels shortened as in tables.`;

/** The agent's own settings, set from the app like a connector's credentials (scope `agent`). */
export const AGENT_SETTINGS = [
  { key: "openrouterApiKey", label: "OpenRouter API key", secret: true, env: "OPENROUTER_API_KEY", help: "openrouter.ai → Keys. The agent's model runs through OpenRouter." },
];

/**
 * Today's date, as the ledger build counts days. Without it a model takes the
 * ledger's last date for today, and the journals reach into the coming months
 * (costs spread from a prepayment). Changes once a day, so the prompt cache holds.
 */
function today(): string {
  const now = new Date();
  const long = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return `Today is ${long} (${now.toLocaleDateString("sv")}). "Now", "this month", "this year" and "the last 30 days" count from today, not from the last date in the journals, which holds some entries dated later.`;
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
  readonly #chatFile: string;
  #chatId: string | undefined;
  /** The conversation before the last clear, for undo. */
  #previousId: string | undefined;
  readonly #credentials: CredentialStore;
  readonly #cwd: string;

  private constructor(harness: Harness, registry: Registry, chatFile: string, credentials: CredentialStore, cwd: string) {
    this.harness = harness;
    this.registry = registry;
    this.#chatFile = chatFile;
    try {
      const saved = JSON.parse(readFileSync(chatFile, "utf8")) as { conversation?: string; previous?: string };
      this.#chatId = saved.conversation;
      this.#previousId = saved.previous;
    } catch {
      // no chat yet: created with the first message
    }
    this.#credentials = credentials;
    this.#cwd = cwd;
  }

  /** The model (settings `model`), read on every use so a change applies to the next request. */
  get #model(): { provider: string; modelId: string } {
    return { provider: "openrouter", modelId: readSettings().model };
  }

  /** Whether the model key is set (without it the agent cannot answer). */
  get configured(): boolean {
    return this.#credentials.isSet("agent", "openrouterApiKey", "OPENROUTER_API_KEY");
  }

  static async open(options: {
    dataDir: string;
    ledger: Ledger;
    notifier: Notifier;
    credentials: CredentialStore;
    /** More tools, prompt sections and hooks (connectors add theirs later through `registry`). */
    extensions?: Extension[];
  }) {
    const { dataDir, ledger, notifier, credentials } = options;
    // The OpenRouter key: set in the app (the credential store), else OPENROUTER_API_KEY.
    const models = createModels({
      authContext: {
        // Secret environment variables live in the credential store (moved out of the shell's reach).
        env: async (name) => (name === "OPENROUTER_API_KEY" ? credentials.get("agent", "openrouterApiKey", name) : credentials.get("env", name, name)),
        fileExists: async () => false,
      },
    });
    models.setProvider(openrouterProvider());

    const queryLedger = defineTool({
      name: "query_ledger",
      description:
        "Run one read-only SQLite query on the ledger database (built from the journals within seconds of any change). " +
        "Tables: transactions, transaction_postings, postings, balances_daily, accounts, holdings, prices, subscriptions, meta; amounts in the home currency (meta currency). " +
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
              if (String(api.conversationId) !== agent.#chatId) return undefined;
              const chat = await harness.conversation(api.conversationId, context);
              if (!chat) return undefined;
              const entries = await chat.entries({ order: "descending" }, 100, undefined, context);
              const message = entries.items.find((entry) => entry.kind === "pi.user")?.model?.[0];
              return message ? userContent(message.content).text : undefined;
            });
          },
        })),
      );
    const LedgerExtension = defineExtension({
      name: "ledger",
      tools: [queryLedger, notify],
      wraps: lockedWrites,
      sections: [
        section("preamble", () => PREAMBLE.replaceAll("{currency}", readSettings().currency).replace("{settings}", settingsPath() || "(no settings file configured)"), { tag: false }),
        section("today", today, { tag: false }),
        section("cwd", (input) => input.env?.cwd),
        section("ledger-instructions", instructions),
      ],
    });

    const registry = createRegistry();
    registry.install(CodingTools);
    registry.install(LedgerExtension);
    for (const extension of options.extensions ?? []) registry.install(extension);

    const storage = await openNodeSqliteStorage(join(dataDir, "agent.sqlite"));
    const harness = await Harness.open(
      storage,
      {
        models,
        registry,
        env: ({ cwd }: { readonly cwd?: string }) => new NodeExecutionEnv({ cwd: cwd ?? ledger.root }),
        settings: { retry: { maxRetries: 3 } },
        onReport: (report) => log.warn(`agent: ${report.kind}: ${report.error instanceof Error ? report.error.message : String(report.error)}`),
      },
      context,
    );
    const agent = new Agent(harness, registry, join(dataDir, "chat.json"), credentials, ledger.root);
    harness.resume(); // finish runs a previous process left unfinished
    return agent;
  }

  /** The one chat's conversation, created on first use. */
  async #conversation(): Promise<Conversation> {
    if (this.#chatId) {
      const existing = await this.harness.conversation(this.#chatId as never, context);
      if (existing) return existing;
    }
    const conversation = await this.harness.createConversation(
      { ownership: { kind: "ownerless" }, agent: { model: this.#model, cwd: this.#cwd } },
      context,
    );
    this.#chatId = String(conversation.id);
    this.#saveChat();
    return conversation;
  }

  #saveChat(): void {
    writeFileSync(this.#chatFile, JSON.stringify({ conversation: this.#chatId, previous: this.#previousId }));
  }

  /** Start over: a new, empty conversation. The old one is kept for `undoClear`. */
  async clear(): Promise<ChatSession> {
    if ((await this.chat()).running) throw new AgentError("The agent is still answering");
    this.#previousId = this.#chatId;
    this.#chatId = undefined;
    await this.#conversation();
    return this.chat();
  }

  /** Go back to the conversation before the last clear. */
  async undoClear(): Promise<ChatSession> {
    if (!this.#previousId) throw new AgentError("Nothing to undo");
    this.#chatId = this.#previousId;
    this.#previousId = undefined;
    this.#saveChat();
    return this.chat();
  }

  /**
   * Submit a message, with the parts for its attachments (attachments.ts); the
   * answer arrives on `stream()` (or by reading the chat again).
   */
  async send(content: string, attachments: (TextContent | ImageContent)[] = []): Promise<ChatSession> {
    const conversation = await this.#conversation();
    // Always on the current model, also when the chat started on an older one.
    const agent = await conversation.agent(context);
    if (agent.model?.provider !== this.#model.provider || agent.model?.modelId !== this.#model.modelId) {
      await conversation.configure({ model: this.#model }, context);
    }
    const input = attachments.length ? [...(content ? [{ type: "text" as const, text: content }] : []), ...attachments] : content;
    await conversation.submit({ type: "input", content: input }, context);
    return this.chat();
  }

  /**
   * Live frames for the chat until `signal` aborts: the session (messages,
   * running) and what the agent is doing right now (the answer as it streams,
   * tool calls, a retry or a failure). Sends the current frame at once, then
   * one per change, at most every 150 ms.
   */
  async stream(onFrame: (frame: ChatFrame) => void, signal: AbortSignal): Promise<void> {
    const conversation = await this.#conversation();
    let messages = await this.#messages(conversation);
    let lastEntry: unknown;
    let pending: ViewValue | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let sending = false;

    const emit = async () => {
      timer = null;
      if (!pending || sending || signal.aborted) return;
      const value = pending;
      pending = null;
      sending = true;
      try {
        const newest = value.entries.at(-1)?.id;
        if (newest !== lastEntry) {
          lastEntry = newest;
          messages = await this.#messages(conversation);
        }
        const live = liveFrame(value);
        const shown = [...messages];
        if (live.failure && !live.running && shown.at(-1)?.role === "user") {
          shown.push({ id: "failure", role: "assistant", content: `Could not answer: ${live.failure}`, created_at: new Date().toISOString() });
        }
        onFrame({ session: { id: String(conversation.id), running: live.running, messages: shown }, live });
      } finally {
        sending = false;
        if (pending && !timer) timer = setTimeout(() => void emit(), 150);
      }
    };
    const schedule = (value: ViewValue) => {
      pending = value;
      timer ??= setTimeout(() => void emit(), 150);
    };

    const watch = await conversation.watch(context);
    pending = watch.value as ViewValue;
    await emit();
    watch.start(async (call) => {
      if (call.kind === "value") schedule(call.value as ViewValue);
    });
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener("abort", () => resolve(), { once: true });
    });
    if (timer) clearTimeout(timer);
    await watch.stop();
  }

  async #messages(conversation: Conversation): Promise<ChatMessage[]> {
    const messages: ChatMessage[] = [];
    let cursor;
    do {
      const page = await conversation.entries({ order: "ascending" }, 500, cursor, context);
      for (const entry of page.items) {
        const message = entry.model?.[0] as { role?: string; content?: unknown; timestamp?: number } | undefined;
        if (!message || (entry.kind !== "pi.user" && entry.kind !== "pi.assistant")) continue;
        const { text, attachments } = entry.kind === "pi.user" ? userContent(message.content) : { text: messageText(message.content), attachments: [] };
        if (!text && !attachments.length) continue; // tool-call-only turns
        messages.push({
          id: String(entry.id),
          role: entry.kind === "pi.user" ? "user" : "assistant",
          content: text,
          created_at: new Date(message.timestamp ?? Date.now()).toISOString(),
          ...(attachments.length ? { attachments } : {}),
        });
      }
      cursor = page.next;
    } while (cursor);
    return messages;
  }

  /** Whether a run is going, and why the last run ended without an answer, if it did. */
  async #live(conversation: Conversation): Promise<{ running: boolean; failure?: string }> {
    const watch = await conversation.watch(context, { min: 1, max: 2 });
    try {
      type Live = { run?: unknown; runFailure?: { reason?: string; detail?: string } };
      const live = (watch.value as { docs?: Record<string, Live | undefined> }).docs?.["pi.live"];
      const failure = live?.runFailure ? live.runFailure.detail ?? live.runFailure.reason : undefined;
      return { running: Boolean(live?.run), failure };
    } finally {
      await watch.stop();
    }
  }

  async chat(): Promise<ChatSession> {
    const conversation = await this.#conversation();
    const { running, failure } = await this.#live(conversation);
    const messages = await this.#messages(conversation);
    // A run that failed after the last message: show why, in place of the answer.
    if (failure && !running && messages.at(-1)?.role === "user") {
      messages.push({ id: "failure", role: "assistant", content: `Could not answer: ${failure}`, created_at: new Date().toISOString() });
    }
    return { id: String(conversation.id), running, messages };
  }

  /**
   * Start a background task (the mail run) in a fresh conversation that is not
   * a chat, so the app does not list it. Returns its ID for `finishTask`.
   */
  async startTask(content: string): Promise<string> {
    const conversation = await this.harness.createConversation(
      { ownership: { kind: "ownerless" }, agent: { model: this.#model, cwd: this.#cwd } },
      context,
    );
    await conversation.submit({ type: "input", content }, context);
    return String(conversation.id);
  }

  /** Wait for a task to finish (also one a previous process started) and return its last reply or why it failed. */
  async finishTask(id: string): Promise<{ reply: string; failure?: string }> {
    const conversation = await this.harness.conversation(id as never, context);
    if (!conversation) return { reply: "", failure: `No conversation ${id}` };
    await conversation.waitForIdle(context);
    const { failure } = await this.#live(conversation);
    const last = (await this.#messages(conversation)).at(-1);
    return last?.role === "assistant" ? { reply: last.content, failure } : { reply: "", failure: failure ?? "No answer" };
  }

  async close(): Promise<void> {
    await this.harness.close(context);
  }
}

/** A chat request that cannot be done right now (HTTP 409). */
export class AgentError extends Error {}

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

type ViewEntry = { id: unknown; kind: string; model?: { content?: unknown }[] };
type ViewValue = {
  entries: readonly ViewEntry[];
  docs?: {
    "pi.live"?: {
      run?: unknown;
      generation?: { message?: { content?: unknown }; retry?: { error: string } };
      tools?: { callId: string; name: string; status: string }[];
      runFailure?: { reason?: string; detail?: string };
    };
  };
};

function liveFrame(value: ViewValue): LiveFrame {
  const live = value.docs?.["pi.live"];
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
    failure: live?.runFailure ? live.runFailure.detail ?? live.runFailure.reason : undefined,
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
