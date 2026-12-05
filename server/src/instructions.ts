/**
 * The agent's instructions: server/agent.md, one file. The general rules are
 * versioned with the server; a user's own rules are their local edits to it
 * (from the app, by hand, or by the agent when told a rule to keep). The agent
 * reads it on every run, so an edit applies to the next one.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const INSTRUCTIONS_PATH = fileURLToPath(new URL("../agent.md", import.meta.url));

export type Instructions = {
  text: string;
  /** A hash of the text: saving checks it, so nobody overwrites an edit they have not seen. */
  version: string;
  /** When the file last changed (ISO). */
  modified: string;
};

export class InstructionsConflict extends Error {}

export function readInstructions(): Instructions {
  const text = readFileSync(INSTRUCTIONS_PATH, "utf8");
  return { text, version: versionOf(text), modified: statSync(INSTRUCTIONS_PATH).mtime.toISOString() };
}

/** Replace the file, if it is still at `version`. */
export function writeInstructions(text: string, version: string): Instructions {
  if (readInstructions().version !== version) throw new InstructionsConflict("The instructions changed since you opened them");
  const body = text.replace(/\r\n?/g, "\n").replace(/\s*$/, "\n");
  writeFileSync(INSTRUCTIONS_PATH, body);
  return readInstructions();
}

function versionOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}
