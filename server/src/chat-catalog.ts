/** Only conversations registered here are user chats. Mail, connectors and review tasks
 * share pi-durable's database but must never appear in history or be deletable from it. */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { CURRENT_SQLITE_SCHEMA_VERSION, type SqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite";

import { attachmentFile, type Attachment } from "./attachments.ts";
import { log } from "./log.ts";

export class AgentError extends Error {}
export type ChatEdit = { title?: string; pinned?: boolean };
export type ChatSummary = { id: string; title: string; empty: boolean; pinned: boolean; running: boolean };

export function chatTitle(content: string, files: Attachment[]) {
  const first = content.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, " ") || files[0]?.name || "New chat";
  const chars = Array.from(first);
  return chars.length > 70 ? `${chars.slice(0, 69).join("").replace(/\s+\S*$/, "")}…` : first;
}

export class ChatCatalog {
  readonly db: SqliteDatabase;
  readonly dataDir: string;

  constructor(db: SqliteDatabase, dataDir: string) {
    this.db = db;
    this.dataDir = dataDir;
  }

  async init(legacy: (id: string) => Promise<{ title: string; files: Attachment[] }>) {
    const path = join(this.dataDir, "chat.json");
    const first = !(await this.db.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dabloons_chats'"));
    // Import exactly the old visible chat once, never a cleared one or a background job.
    const id = first && existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).conversation : undefined;
    const old = id ? await legacy(id) : undefined;
    await this.db.transaction(async (tx) => {
      await tx.exec(`
        CREATE TABLE IF NOT EXISTS dabloons_chats (
          id INTEGER PRIMARY KEY, title TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS dabloons_selection (device TEXT PRIMARY KEY, chat INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS dabloons_files (file TEXT PRIMARY KEY, chat INTEGER);
        CREATE TABLE IF NOT EXISTS dabloons_shortcuts (request TEXT PRIMARY KEY, chat INTEGER);
        CREATE INDEX IF NOT EXISTS shortcuts_by_chat ON dabloons_shortcuts(chat);
        CREATE TABLE IF NOT EXISTS dabloons_watch_threads (
          watcher TEXT NOT NULL, period TEXT NOT NULL, chat INTEGER UNIQUE, event TEXT, PRIMARY KEY (watcher, period));`);
      if (old) {
        await tx.run("INSERT INTO dabloons_chats(id, title, updated) VALUES (?, ?, ?)", id, old.title, Date.now());
        for (const file of old.files) await tx.run("INSERT OR IGNORE INTO dabloons_files VALUES (?, ?)", file.id, id);
      }
      // Start with existing history read. Future replies are durable even when no phone is online.
      if (!await tx.get("SELECT 1 FROM pragma_table_info('dabloons_chats') WHERE name='read_through'")) {
        await tx.exec(`ALTER TABLE dabloons_chats ADD COLUMN read_through INTEGER NOT NULL DEFAULT 0;
          UPDATE dabloons_chats SET read_through = coalesce((SELECT max(id) FROM entries WHERE conversation_id=dabloons_chats.id), 0);`);
      }
    });
    await this.cleanup();
  }

  /** Latest visible assistant entry per unread chat, never tool calls or connector runs. */
  async unread(): Promise<Record<string, string>> {
    const rows = await this.db.all<{ id: number; latest: number }>(`
      SELECT c.id, max(e.id) AS latest FROM dabloons_chats c
      JOIN entries e ON e.conversation_id=c.id AND e.id>c.read_through
      WHERE json_extract(e.record,'$.kind') IN ('dabloons.advice','dabloons.post','pi.assistant')
        AND CASE json_type(e.record,'$.model[0].content')
          WHEN 'text' THEN trim(json_extract(e.record,'$.model[0].content'))!=''
          WHEN 'array' THEN EXISTS (SELECT 1 FROM json_each(e.record,'$.model[0].content') part
            WHERE part.type='object' AND json_extract(part.value,'$.type')='text' AND trim(json_extract(part.value,'$.text'))!='')
        END
      GROUP BY c.id`);
    return Object.fromEntries(rows.map(({ id, latest }) => [String(id), String(latest)]));
  }

  async markRead(id: string, entry: string) {
    // A delayed acknowledgement must never clear a newer reply.
    await this.db.run(`UPDATE dabloons_chats SET read_through=? WHERE id=? AND read_through<?
      AND EXISTS (SELECT 1 FROM entries WHERE conversation_id=? AND id=?)`, entry, id, entry, id, entry);
  }

  async list(): Promise<ChatSummary[]> {
    const rows = await this.db.all<{ id: number; title: string; pinned: number; running: number }>(`
      SELECT c.id, c.title, c.pinned, EXISTS (
        SELECT 1 FROM tasks WHERE conversation_id = c.id AND status != 'terminal'
      ) AS running FROM dabloons_chats c ORDER BY c.updated DESC, c.id DESC`);
    return rows.map(({ id, title, pinned, running }) => ({
      id: String(id), title: title || "New chat", empty: !title && !pinned, pinned: !!pinned, running: !!running,
    }));
  }

  async require(id: string) {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) || !(await this.db.get("SELECT 1 FROM dabloons_chats WHERE id = ?", id))) {
      throw new AgentError("This chat no longer exists");
    }
  }

  async current(device: string) {
    const row = await this.db.get<{ chat: number }>("SELECT chat FROM dabloons_selection WHERE device = ?", device);
    if (row) return String(row.chat);
    // A new device shouldn't open somebody else's blank composer.
    const recent = await this.db.get<{ id: number }>(`SELECT c.id FROM dabloons_chats c WHERE (title != '' OR pinned)
      AND NOT EXISTS (SELECT 1 FROM dabloons_watch_threads w WHERE w.chat=c.id)
      AND NOT EXISTS (SELECT 1 FROM dabloons_shortcuts s WHERE s.chat=c.id) ORDER BY updated DESC, id DESC LIMIT 1`);
    if (recent) {
      await this.select(device, String(recent.id));
      return String(recent.id);
    }
  }

  async select(device: string, id: string) {
    await this.require(id);
    await this.db.run("INSERT OR REPLACE INTO dabloons_selection VALUES (?, ?)", device, id);
  }

  /** Reuse only an abandoned, untouched composer. A stale hint must never make
   * New open a chat that has since acquired messages or another viewer. */
  async vacant(id: string) {
    return /^[1-9]\d*$/.test(id) && !!await this.db.get(`SELECT 1 FROM dabloons_chats c
      WHERE c.id = ? AND c.title = '' AND NOT c.pinned
        AND NOT EXISTS (SELECT 1 FROM dabloons_selection WHERE chat = c.id)
        AND NOT EXISTS (SELECT 1 FROM submissions WHERE conversation_id = c.id)`, id);
  }

  async create(device: string, id: number) {
    await this.db.transaction(async (tx) => {
      await tx.run("INSERT INTO dabloons_chats(id, updated) VALUES (?, ?)", id, Date.now());
      await tx.run("INSERT OR REPLACE INTO dabloons_selection VALUES (?, ?)", device, id);
    });
  }

  /** Automations share one chat. Each spoken question gets its own isolated chat,
   * so overlapping requests can't read each other's replies. Both keep tombstones. */
  async shortcut(request: string, create: () => Promise<number>, question?: string): Promise<number | null> {
    const prior = await this.db.get<{ chat: number | null }>("SELECT chat FROM dabloons_shortcuts WHERE request=?", request);
    if (prior) return prior.chat;
    const thread = question ? undefined : await this.db.get<{ chat: number }>(
      "SELECT chat FROM dabloons_shortcuts WHERE chat IS NOT NULL AND request NOT LIKE 'ask:%' LIMIT 1");
    const id = thread?.chat ?? await create();
    const title = question ? `Siri · ${chatTitle(question, [])}` : 'Shortcuts';
    await this.db.transaction(async (tx) => {
      if (!thread) await tx.run("INSERT INTO dabloons_chats(id,title,updated) VALUES (?,?,?)", id, title, Date.now());
      await tx.run("INSERT INTO dabloons_shortcuts(request,chat) VALUES (?,?)", request, id);
    });
    return id;
  }

  /** Register a passive post without selecting the chat or overwriting a renamed title. */
  async published(id: string, title: string, event?: string) {
    await this.db.transaction(async (tx) => {
      await tx.run(`INSERT INTO dabloons_chats(id,title,updated) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated`, id, title, Date.now());
      if (event) await tx.run("UPDATE dabloons_watch_threads SET event=? WHERE chat=?", event, id);
    });
  }

  async edit(id: string, edit: ChatEdit) {
    await this.require(id);
    await this.db.run("UPDATE dabloons_chats SET title = coalesce(?, title), pinned = coalesce(?, pinned) WHERE id = ?",
      edit.title ?? null, edit.pinned === undefined ? null : Number(edit.pinned), id);
  }

  async attachment(id: string) {
    if (!await this.db.get("SELECT 1 FROM dabloons_files WHERE file = ? AND chat IS NOT NULL", id)) return null;
    return attachmentFile(this.dataDir, id);
  }

  async sent(id: number, text: string, files: Attachment[]) {
    await this.db.transaction(async (tx) => {
      await tx.run("UPDATE dabloons_chats SET updated = ?, title = coalesce(nullif(title, ''), ?) WHERE id = ?", Date.now(), chatTitle(text, files), id);
      for (const file of files) await tx.run("INSERT INTO dabloons_files VALUES (?, ?)", file.id, id);
    });
  }

  /** pi-durable 1.7 has no conversation delete. Use its serialized connection, only for
   * idle standalone chats, and fail closed if its schema changes. Never rewind the ID
   * allocator: an old client or an in-memory handle must never resolve to another chat. */
  async delete(id: string) {
    await this.require(id);
    if (CURRENT_SQLITE_SCHEMA_VERSION !== 2) throw new AgentError("Unsupported chat database version");
    const devices = await this.db.transaction(async (tx) => {
      if (await tx.get("SELECT 1 FROM tasks WHERE conversation_id = ? AND status != 'terminal'", id)) {
        throw new AgentError("Stop the response before deleting this chat");
      }
      if (await tx.get("SELECT 1 FROM conversations WHERE owner_conversation_id = ? OR owner_task_id IN (SELECT id FROM tasks WHERE conversation_id = ?)", id, id)) {
        throw new AgentError("This chat has dependent tasks");
      }
      const selected = await tx.all<{ device: string }>("SELECT device FROM dabloons_selection WHERE chat = ?", id);
      await tx.run("DELETE FROM dabloons_selection WHERE chat = ?", id);
      await tx.run("UPDATE dabloons_files SET chat = NULL WHERE chat = ?", id);
      // A delayed retry must not resurrect deleted content or book it again.
      await tx.run("UPDATE dabloons_shortcuts SET chat = NULL WHERE chat = ?", id);
      // Keep only a period tombstone so this watcher cannot recreate the deleted thread.
      await tx.run("UPDATE dabloons_watch_threads SET chat=NULL, event=NULL WHERE chat=?", id);
      await tx.run("DELETE FROM dabloons_chats WHERE id = ?", id);
      const docs = `SELECT id FROM documents WHERE (scope_kind = 'conversation' AND owner_id = ?)
        OR (scope_kind = 'task' AND owner_id IN (SELECT id FROM tasks WHERE conversation_id = ?))`;
      await tx.run(`DELETE FROM document_revisions WHERE document_id IN (${docs})`, id, id);
      await tx.run(`DELETE FROM record_ids WHERE id IN (${docs})`, id, id);
      await tx.run(`DELETE FROM documents WHERE id IN (${docs})`, id, id);
      for (const table of ["submissions", "entries", "tasks"]) {
        await tx.run(`DELETE FROM record_ids WHERE id IN (SELECT id FROM ${table} WHERE conversation_id = ?)`, id);
        await tx.run(`DELETE FROM ${table} WHERE conversation_id = ?`, id);
      }
      await tx.run("DELETE FROM conversations WHERE id = ?", id);
      await tx.run("DELETE FROM record_ids WHERE id = ?", id);
      return selected.map((row) => row.device);
    });
    await this.cleanup();
    return devices;
  }

  // File removal cannot participate in the SQLite transaction. Retry interrupted unlinks
  // on startup. Only use generated filenames, never arbitrary paths from message text.
  private async cleanup() {
    for (const { file } of await this.db.all<{ file: string }>("SELECT file FROM dabloons_files WHERE chat IS NULL")) {
      try {
        const saved = attachmentFile(this.dataDir, file);
        if (saved) rmSync(saved.path, { force: true });
        await this.db.run("DELETE FROM dabloons_files WHERE file = ? AND chat IS NULL", file);
      } catch (error) {
        log.warn(`Could not remove a deleted chat's attachment; will retry: ${error}`);
      }
    }
  }
}
