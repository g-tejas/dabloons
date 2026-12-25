/**
 * Files sent with a chat message (photos of receipts, statements as PDF, ...).
 * Each is saved in the data directory (`attachments/`), outside the ledger, so
 * the agent can read it with its tools and the app can show it again; images
 * also go to the model as images. The message carries one line per file,
 * which `parseAttachmentNote` turns back into the attachment for the app.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";

import type { ImageContent, TextContent } from "@earendil-works/pi-ai";

export type Attachment = {
  /** The saved file's name in the attachments directory (GET /v1/chat/attachments/:id). */
  id: string;
  name: string;
  mimeType: string;
  size: number;
};

/** What the app uploads: the file as base64. */
export type AttachmentUpload = { name?: unknown; mimeType?: unknown; data?: unknown };

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_FILES = 10;
/** A whole message as uploaded (base64 is a third larger than the files). */
export const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;
/** Image types the model reads directly. */
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const ID = /^\d{4}-\d{2}-\d{2}-[a-f0-9]{8}-[\w.-]+$/;

export class AttachmentError extends Error {
  readonly status = 422;
}

export function attachmentsDir(dataDir: string): string {
  return join(dataDir, "attachments");
}

const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".pdf": "application/pdf",
  ".csv": "text/csv",
  ".txt": "text/plain",
};

/** The saved file for an id from the app (and its type), or null for an unknown or invalid one. */
export function attachmentFile(dataDir: string, id: string): { path: string; type: string } | null {
  const path = join(attachmentsDir(dataDir), id);
  if (!ID.test(id) || !existsSync(path)) return null;
  return { path, type: TYPES[extname(id).toLowerCase()] ?? "application/octet-stream" };
}

/** Save the uploads; returns them and the message parts that tell the model about them. */
export function saveAttachments(dataDir: string, uploads: unknown): { attachments: Attachment[]; parts: (TextContent | ImageContent)[] } {
  if (uploads === undefined || uploads === null) return { attachments: [], parts: [] };
  if (!Array.isArray(uploads)) throw new AttachmentError("attachments must be a list");
  if (uploads.length > MAX_FILES) throw new AttachmentError(`At most ${MAX_FILES} attachments per message`);
  const dir = attachmentsDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const attachments: Attachment[] = [];
  const parts: (TextContent | ImageContent)[] = [];
  const writes: { path: string; bytes: Buffer }[] = [];
  // Validate the entire batch before creating any files.
  for (const upload of uploads as AttachmentUpload[]) {
    if (typeof upload?.data !== "string" || !upload.data) throw new AttachmentError("An attachment has no data");
    const name = (typeof upload.name === "string" && upload.name.trim() ? upload.name.trim() : "file").replace(/[\r\n]/g, " ").slice(0, 120);
    const mimeType = typeof upload.mimeType === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(upload.mimeType) ? upload.mimeType : "application/octet-stream";
    const bytes = Buffer.from(upload.data, "base64");
    if (!bytes.length) throw new AttachmentError(`${name} is empty`);
    if (bytes.length > MAX_FILE_BYTES) throw new AttachmentError(`${name} is larger than ${MAX_FILE_BYTES >> 20} MB`);
    const stem = name.replace(extname(name), "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "file";
    const id = `${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString("hex")}-${stem}${extname(name).replace(/[^\w.]/g, "").slice(0, 10)}`;
    writes.push({ path: join(dir, id), bytes });
    const attachment = { id, name, mimeType, size: bytes.length };
    attachments.push(attachment);
    parts.push({ type: "text", text: attachmentNote(attachment, join(dir, id)) });
    if (IMAGE_TYPES.has(mimeType)) parts.push({ type: "image", data: upload.data, mimeType });
  }
  const saved: string[] = [];
  try {
    for (const { path, bytes } of writes) {
      writeFileSync(path, bytes, { mode: 0o600, flag: "wx" });
      saved.push(path);
    }
    return { attachments, parts };
  } catch (error) {
    for (const path of saved) rmSync(path, { force: true });
    throw error;
  }
}

function attachmentNote(attachment: Attachment, path: string): string {
  return `[attachment ${attachment.id}] ${attachment.name} (${attachment.mimeType}, ${attachment.size} bytes) at ${path}`;
}

const NOTE = /^\[attachment ([\w.-]+)\] (.*) \(([\w.+-]+\/[\w.+-]+), (\d+) bytes\) at \S.*$/;

/** The attachment a note line stands for, or null for ordinary text. */
export function parseAttachmentNote(text: string): Attachment | null {
  const match = NOTE.exec(text.trim());
  return match ? { id: match[1]!, name: match[2]!, mimeType: match[3]!, size: Number(match[4]) } : null;
}
