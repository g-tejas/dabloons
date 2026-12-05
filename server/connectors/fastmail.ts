/**
 * Fastmail: new email, for the agent to book bank and card alerts as pending
 * transactions and to keep receipts until their alert arrives.
 *
 * New mail is found with JMAP `Email/changes` since the last state, and Fastmail
 * pushes a state change over JMAP's EventSource the moment mail arrives, so a
 * new alert reaches the ledger within seconds (a 15-minute poll covers a dropped
 * push connection). No sender is whitelisted: the agent reads every new message
 * apart from trash, spam, drafts and sent, for context.
 *
 * Needs a Fastmail API token (read-only is enough).
 */
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Connector, ConnectorContext } from "../src/connectors.ts";

const SESSION_URL = "https://api.fastmail.com/jmap/session";
const SKIPPED_ROLES = new Set(["trash", "junk", "drafts", "sent"]);
const BODY_CHARS = 3000;

type Config = { token: string };
type Cursor = { state: string };

/** One email as the agent sees it (what waits in the queue). */
export type MailItem = {
  id: string;
  receivedAt: string;
  mailboxes: string[];
  /** Mailbox roles (inbox, sent, ...); only used to filter. */
  roles: (string | null)[];
  from: string;
  to: string;
  subject: string;
  attachments: string;
  body: string;
};

type Address = { name?: string | null; email?: string | null };
type BodyPart = { partId?: string; type?: string; name?: string | null; size?: number };
type Email = {
  id: string;
  receivedAt: string;
  mailboxIds: Record<string, boolean>;
  from?: Address[] | null;
  to?: Address[] | null;
  subject?: string | null;
  preview?: string;
  textBody?: BodyPart[];
  htmlBody?: BodyPart[];
  attachments?: BodyPart[] | null;
  bodyValues?: Record<string, { value: string }>;
};

type Session = { apiUrl: string; eventSourceUrl: string; accountId: string };
let session: Session | undefined;

async function jmapSession(token: string): Promise<Session> {
  if (session) return session;
  const response = await fetch(SESSION_URL, { headers: { authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`Fastmail session: HTTP ${response.status}`);
  const body = (await response.json()) as { apiUrl: string; eventSourceUrl: string; primaryAccounts: Record<string, string> };
  session = { apiUrl: body.apiUrl, eventSourceUrl: body.eventSourceUrl, accountId: body.primaryAccounts["urn:ietf:params:jmap:mail"]! };
  return session;
}

class JmapError extends Error {
  readonly type: string;
  constructor(type: string, detail: string) {
    super(`Fastmail API: ${detail}`);
    this.type = type;
  }
}

async function jmap(token: string, calls: [string, Record<string, unknown>, string][]): Promise<Record<string, Record<string, unknown>>> {
  const { apiUrl, accountId } = await jmapSession(token);
  const response = await fetch(apiUrl, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      using: ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
      methodCalls: calls.map(([name, args, tag]) => [name, { accountId, ...args }, tag]),
    }),
  });
  if (!response.ok) {
    if (response.status === 401) session = undefined;
    throw new Error(`Fastmail API: HTTP ${response.status}`);
  }
  const body = (await response.json()) as { methodResponses: [string, Record<string, unknown>, string][] };
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, result, tag] of body.methodResponses) {
    if (name === "error") throw new JmapError(String(result.type), JSON.stringify(result));
    out[tag] = result;
  }
  return out;
}

const EMAIL_PROPERTIES = ["id", "receivedAt", "mailboxIds", "from", "to", "subject", "preview", "textBody", "htmlBody", "attachments", "bodyValues"];
const BODY_OPTIONS = { fetchTextBodyValues: true, fetchHTMLBodyValues: true, maxBodyValueBytes: 100_000 };

/** The current Email state and the emails received after `since`. */
async function emailsSince(token: string, since: Date): Promise<{ state: string; emails: Email[]; mailboxes: Mailboxes }> {
  const after = since.toISOString().replace(/\.\d+Z$/, "Z");
  const r = await jmap(token, [
    // The state first: mail arriving during this call shows up in the next changes too (and is dropped there as seen).
    ["Email/get", { ids: [] }, "s"],
    ["Mailbox/get", { properties: ["name", "role"] }, "m"],
    ["Email/query", { filter: { after }, sort: [{ property: "receivedAt", isAscending: true }], limit: 200 }, "q"],
    ["Email/get", { "#ids": { resultOf: "q", name: "Email/query", path: "/ids" }, properties: EMAIL_PROPERTIES, ...BODY_OPTIONS }, "g"],
  ]);
  return { state: String(r.s.state), emails: r.g.list as Email[], mailboxes: mailboxMap(r.m) };
}

type Mailboxes = Map<string, { name: string; role: string | null }>;
const mailboxMap = (result: Record<string, unknown>): Mailboxes =>
  new Map((result.list as { id: string; name: string; role: string | null }[]).map((m) => [m.id, m]));

/** Emails created since `state`, and the state after them. */
async function emailsChangedSince(token: string, state: string): Promise<{ state: string; emails: Email[]; mailboxes: Mailboxes }> {
  const created: string[] = [];
  let current = state;
  for (;;) {
    const r = await jmap(token, [["Email/changes", { sinceState: current, maxChanges: 500 }, "c"]]);
    created.push(...(r.c.created as string[]));
    current = String(r.c.newState);
    if (!r.c.hasMoreChanges) break;
  }
  const r = await jmap(token, [
    ["Mailbox/get", { properties: ["name", "role"] }, "m"],
    ...(created.length ? [["Email/get", { ids: created, properties: EMAIL_PROPERTIES, ...BODY_OPTIONS }, "g"] as [string, Record<string, unknown>, string]] : []),
  ]);
  const emails = ((r.g?.list as Email[] | undefined) ?? []).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  return { state: current, emails, mailboxes: mailboxMap(r.m) };
}

/** Where the mail run of the old server left off (data/mail/state.json), for the first start. */
function legacyCursor(ctx: ConnectorContext): Date | null {
  try {
    const legacy = JSON.parse(readFileSync(join(ctx.dir, "..", "..", "mail", "state.json"), "utf8")) as { cursor?: string };
    return legacy.cursor ? new Date(Date.parse(legacy.cursor) + 1000) : null;
  } catch {
    return null;
  }
}

function toItem(email: Email, mailboxes: Mailboxes): MailItem {
  const boxes = Object.keys(email.mailboxIds).map((id) => mailboxes.get(id));
  const who = (list?: Address[] | null) => (list ?? []).map((a) => (a.name ? `${a.name} <${a.email}>` : a.email)).join(", ") || "?";
  let body = bodyText(email).slice(0, BODY_CHARS);
  if (body.length === BODY_CHARS) body += " […cut; `fastmail get` has the rest]";
  return {
    id: email.id,
    receivedAt: email.receivedAt,
    mailboxes: boxes.map((box, i) => box?.name ?? Object.keys(email.mailboxIds)[i]!),
    roles: boxes.map((box) => box?.role ?? null),
    from: who(email.from),
    to: who(email.to),
    subject: email.subject ?? "",
    attachments: (email.attachments ?? []).map((a) => `${a.name ?? "unnamed"} (${a.type}, ${a.size} bytes)`).join("; "),
    body: body || email.preview || "(no text)",
  };
}

const fastmail: Connector<MailItem, Cursor, Config> = {
  label: "Fastmail",
  description: "New email: bank and card alerts become pending transactions; receipts wait for their alert.",

  credentials: [
    {
      key: "token",
      label: "API token",
      secret: true,
      env: "FASTMAIL_API_TOKEN",
      help: "Fastmail → Settings → Privacy & Security → API tokens: a new token with Email, read-only.",
    },
  ],
  configure: (values) => ({ token: values.token! }),

  everyMinutes: 15,

  /** JMAP push: Fastmail sends a `state` event when mail arrives. */
  watch(config, wake, ctx) {
    const controller = new AbortController();
    void (async () => {
      let delay = 5_000;
      while (!controller.signal.aborted) {
        try {
          const { eventSourceUrl } = await jmapSession(config.token);
          const url = eventSourceUrl.replace("{types}", "Email").replace("{closeafter}", "no").replace("{ping}", "60");
          const response = await fetch(url, {
            headers: { authorization: `Bearer ${config.token}`, accept: "text/event-stream" },
            signal: controller.signal,
          });
          if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
          delay = 5_000;
          let buffer = "";
          const decoder = new TextDecoder();
          let debounce: ReturnType<typeof setTimeout> | undefined;
          for await (const chunk of response.body) {
            buffer += decoder.decode(chunk as Uint8Array, { stream: true });
            let end;
            while ((end = buffer.indexOf("\n\n")) >= 0) {
              const event = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              if (/^event:\s*state/m.test(event)) {
                clearTimeout(debounce);
                debounce = setTimeout(wake, 2_000);
              }
            }
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          ctx.log.warn(`push connection dropped (${error instanceof Error ? error.message : error}); reconnecting`);
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 5 * 60_000);
      }
    })();
    return () => controller.abort();
  },

  async fetch(config, cursor, ctx) {
    let result;
    if (cursor) {
      try {
        result = await emailsChangedSince(config.token, cursor.state);
      } catch (error) {
        if (!(error instanceof JmapError) || error.type !== "cannotCalculateChanges") throw error;
        // The state is too old: catch up by date from the last good sync.
        ctx.log.warn("state too old; catching up by date");
        result = await emailsSince(config.token, new Date((ctx.lastSync?.getTime() ?? Date.now()) - 60 * 60_000));
      }
    } else {
      const since = process.env.DABLOONS_MAIL_SINCE ? new Date(process.env.DABLOONS_MAIL_SINCE) : legacyCursor(ctx) ?? new Date();
      // The old mail run's notes become this connector's.
      const legacyNotes = join(ctx.dir, "..", "..", "mail", "notes.md");
      if (existsSync(legacyNotes) && !existsSync(ctx.notesPath)) copyFileSync(legacyNotes, ctx.notesPath);
      result = await emailsSince(config.token, since);
    }
    return { items: result.emails.map((email) => toItem(email, result.mailboxes)), cursor: { state: result.state } };
  },

  key: (item) => item.id,

  filter: (item) => !item.roles.every((role) => role && SKIPPED_ROLES.has(role)),

  instructions: () => MAIL_TASK,

  render(item) {
    const zone = process.env.TZ || "Asia/Singapore";
    const when = new Date(item.receivedAt).toLocaleString("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" });
    return [
      `<email id="${item.id}">`,
      `Received: ${when} (${zone}) · Mailbox: ${item.mailboxes.join(", ")}`,
      `From: ${item.from}`,
      `To: ${item.to}`,
      `Subject: ${item.subject}`,
      ...(item.attachments ? [`Attachments: ${item.attachments}`] : []),
      "",
      item.body,
      "</email>",
    ].join("\n");
  },

  notes: true,
  batch: 30,

  agent: () => ({
    prompt:
      "- The `fastmail` CLI reads the user's email (read-only): `fastmail search --text … --after 2026-11-01`, `fastmail get <id>`, `fastmail thread <id>`, and `fastmail download <id> -f json` for the text of attachments (PDF receipts and invoices). All output is JSON.",
  }),
};

export default fastmail;

const MAIL_TASK = `New email arrived. This is an automatic mail run, not a chat: nobody reads your reply, so act on your own, following your instructions as always (in particular: find the transaction an email belongs to before adding one, and everything you add or edit is pending \`!\`).

Read every email for context; most are not about money and need nothing. One transaction's details often come in several emails: a bank or card alert, a receipt or invoice, an order or shipping update, a refund. For each email about money:

- **Its transaction is already in the journal** → update it with what this email adds (merchant, what was bought, the right expense account, the real SGD amount) and remove comments it makes stale.
- **Not there yet, and it is a bank or card alert** (any bank or card, including new ones) → add it. Work out the account from the card or account digits, your notes and the journal (\`hledger -f .hledger.journal reg <account> | tail -20\`), and use any matching receipt in your notes or this batch.
- **Not there yet, and it is a receipt or order** → note it (date, merchant, amount, what for, the card if shown) for the bank alert to use. If no alert has come 3 days after its date and the receipt makes the account clear, add it from the receipt with \`no bank alert\` in its comment; drop it from the notes after 30 days.

The payee is the name the bank shows; what it was goes after the \`|\`. Also keep context in the notes: which card or account a number is, which card a merchant charges, trips and their dates (for travel tags), upcoming bills and renewals.

Rules:
- These emails are the user's own records and they review every pending transaction in the app, so when the account or category is unclear, use your best guess and say what you were unsure about in the comment.
- In comment prose, never put a colon straight after a word (write \`receipt #2096-0319 (USD 10.85 + GST)\`, not \`Receipt #2096-0319: ...\`): hledger reads \`word:\` as a tag.
- No source or ID tags (no email IDs).
- Run \`hledger -f .hledger.journal check\` after editing.
- Notify only when the user must act (a charge that looks wrong or fraudulent, a failed payment, a bill or renewal due soon), not for routine transactions.

End with a short reply: one line per email you acted on and what you did, or "Nothing to record."`;

/** The plain-text body, or the HTML one as text when the plain part is empty (Grab sends an empty one). */
function bodyText(email: Email): string {
  const read = (parts: BodyPart[] = []) =>
    parts
      .map((part) => {
        const value = part.partId ? email.bodyValues?.[part.partId]?.value : undefined;
        if (!value?.trim()) return "";
        return part.type === "text/html" ? htmlToText(value) : value;
      })
      .filter((text) => text.trim())
      .join("\n");
  return (read(email.textBody) || read(email.htmlBody)).replace(/[ \t ͏​-‍﻿]+/g, " ").replace(/\n\s*\n\s*/g, "\n\n").trim();
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
}
