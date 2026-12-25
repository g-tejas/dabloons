/**
 * App prompts live in server/agent.md, never in the editable instructions API.
 * The user's separate file (`--agent-md`, by default ~/.dabloons/agent.md)
 * holds their rules (accounts, payees, habits) and is the agent's memory between
 * runs: lasting facts under "This ledger", work in progress under "Open items".
 * The user edits it in the app or by hand, the agent when told a rule to keep.
 * It is read on every run, so an edit applies to the next one. A missing file
 * starts as a copy of agent.example.md at the repo root.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const TEMPLATE_PATH = fileURLToPath(new URL("../../agent.example.md", import.meta.url));

/** Load just the requested ## section on each run. Substitute once, so user
 * text (e.g. a journal line containing {comment} or $&) stays literal. */
export function appPrompt(heading: string, values: Record<string, string> = {}): string {
  const source = readFileSync(new URL("../agent.md", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const sections = source.split(/^## /m).slice(1).filter((part) => part.startsWith(`${heading}\n`));
  const body = sections[0]?.slice(heading.length).trim();
  if (sections.length !== 1 || !body) throw new Error(`Expected one non-empty '## ${heading}' in server/agent.md`);
  return body.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(values, key) ? values[key] : match);
}

let path = "";

/** Use `file` as the instructions, starting it from the template if it does not exist. Returns whether it was created. */
export function useInstructions(file: string): boolean {
  path = file;
  if (existsSync(file)) return false;
  copyFileSync(TEMPLATE_PATH, file);
  return true;
}

export function instructionsPath(): string {
  return path;
}

export type Instructions = {
  text: string;
  /** A hash of the text: saving checks it, so nobody overwrites an edit they have not seen. */
  version: string;
  /** When the file last changed (ISO). */
  modified: string;
};

export class InstructionsConflict extends Error {}

export function readInstructions(): Instructions {
  const text = readFileSync(path, "utf8");
  return { text, version: versionOf(text), modified: statSync(path).mtime.toISOString() };
}

/** Replace the file, if it is still at `version`. */
export function writeInstructions(text: string, version: string): Instructions {
  if (readInstructions().version !== version) throw new InstructionsConflict("The instructions changed since you opened them");
  const body = text.replace(/\r\n?/g, "\n").replace(/\s*$/, "\n");
  writeFileSync(path, body);
  return readInstructions();
}

function versionOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}
