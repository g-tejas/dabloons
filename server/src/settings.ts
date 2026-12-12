/**
 * The user's settings: one small JSON file (`--cfg`, default
 * ~/.dabloons/settings.json) holding only what differs from the defaults
 * below. The app reads them from the ledger it downloads (meta `settings`) and
 * changes them through PUT /v1/settings; the agent or the user can edit the
 * file by hand too. A change rebuilds the ledger, since groups and the
 * currency shape it.
 *
 *   currency  the home currency: every value is in it              "S$"
 *   salary    the salary account: pay into an investment account
 *             (CPF) counts as a contribution, not a return            "revenues:salary"
 *   groups    asset accounts (and their sub-accounts) per group:
 *             investments, retirement (both on the Investments page),
 *             receivables; other assets are cash, liabilities theirs
 *   emoji     an emoji per account, by exact name (merged over the defaults)
 *   names     a display name per account, by exact name, for the app and
 *             push notifications; an account without one shows as written
 *   model     the agent's model, an OpenRouter model ID (applies to its
 *             next request)                                           "anthropic/claude-opus-5.5"
 *   connectors  the connectors that are on, by name (file name without
 *             .ts); the rest stay off. Kept apart from the settings above:
 *             the app switches them one at a time (connectorsOn,
 *             setConnectorsOn) and Preferences never sends them.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { log } from "./log.ts";

export const GROUPS = ["investments", "retirement", "receivables"] as const;
export type GroupKey = (typeof GROUPS)[number];

export type Settings = {
  currency: string;
  salary: string;
  groups: Record<GroupKey, string[]>;
  emoji: Record<string, string>;
  names: Record<string, string>;
  model: string;
};

export const DEFAULTS: Settings = {
  currency: "S$",
  salary: "revenues:salary",
  groups: { investments: [], retirement: [], receivables: ["assets:receivables"] },
  emoji: {
    "expenses:food": "🍔",
    "expenses:groceries": "🛒",
    "expenses:transport": "🚕",
    "expenses:subscriptions": "🔁",
    "expenses:shopping": "🛍️",
    "expenses:entertainment": "🎬",
    "expenses:medical": "🩺",
    "expenses:grooming": "💈",
    "expenses:telco": "📱",
    "expenses:clothing": "👕",
    "expenses:travel": "✈️",
    "expenses:rent": "🏠",
    "expenses:utilities": "💡",
    "expenses:insurance": "🛡️",
    "expenses:gifts": "🎁",
    "revenues:salary": "💼",
    "revenues:interest": "🌱",
    "revenues:dividends": "📈",
    "assets:cash": "💵",
    "assets:prepaid": "⏳",
    "assets:receivables": "🤝",
  },
  names: {},
  model: "anthropic/claude-opus-5.5",
};

/** The group names in the ledger (accounts.grp, balances_daily.grp). */
export const GROUP_NAMES: Record<GroupKey | "cash" | "liabilities", string> = {
  investments: "Investments",
  retirement: "Retirement",
  receivables: "Receivables",
  cash: "Cash & bank",
  liabilities: "Liabilities",
};

export class SettingsError extends Error {
  readonly status: number;
  constructor(message: string, status = 422) {
    super(message);
    this.status = status;
  }
}

let path = "";

export function useSettings(file: string): void {
  path = file;
}

export function settingsPath(): string {
  return path;
}

/** The file as written (only what differs from the defaults), `{}` if there is none. */
function readFile(): { text: string; overrides: Partial<Settings>; connectors?: string[] } {
  if (!path || !existsSync(path)) return { text: "", overrides: {} };
  const text = readFileSync(path, "utf8");
  let parsed: unknown;
  try {
    parsed = text.trim() ? JSON.parse(text) : {};
  } catch (error) {
    throw new SettingsError(`${path} is not valid JSON: ${error instanceof Error ? error.message : error}`);
  }
  const { connectors, rest } = splitConnectors(parsed);
  return { text, overrides: validate(rest), connectors };
}

/** Takes `connectors` out of the file's object (validated); the rest is the settings. */
function splitConnectors(value: unknown): { connectors?: string[]; rest: unknown } {
  if (!value || typeof value !== "object" || Array.isArray(value) || !("connectors" in value)) return { rest: value };
  const { connectors, ...rest } = value as Record<string, unknown>;
  if (!Array.isArray(connectors) || connectors.some((name) => typeof name !== "string" || !CONNECTOR.test(name))) {
    throw new SettingsError("connectors must be a list of connector names (their file names without .ts)");
  }
  return { connectors: [...new Set(connectors as string[])].sort(), rest };
}

const CONNECTOR = /^[\w.-]{1,100}$/;

/**
 * The connectors that are on, or undefined when the file has no `connectors`
 * yet (the host then turns on the ones that were running before the list
 * existed). Throws if the file does not parse.
 */
export function connectorsOn(): string[] | undefined {
  return readFile().connectors;
}

/** Save the list of connectors that are on, keeping the rest of the file as it is. */
export function setConnectorsOn(names: string[]): void {
  if (!path) throw new SettingsError("No settings file configured", 500);
  const { text } = readFile();
  const file = text.trim() ? (JSON.parse(text) as Record<string, unknown>) : {};
  write({ ...file, connectors: [...new Set(names)].sort() });
}

/** Write the file atomically, with lists of names on one line so it stays short. */
function write(content: Record<string, unknown>): void {
  const body = `${JSON.stringify(content, null, 2).replace(/\[\s+((?:"(?:[^"\\]|\\.)*",?\s*)+)\]/g, (_, items: string) => `[${items.trim().split(/,\s+/).join(", ")}]`)}\n`;
  writeFileSync(`${path}.tmp`, body);
  renameSync(`${path}.tmp`, path);
}

/** The settings in effect: the file over the defaults. A broken file falls back to the defaults. */
export function readSettings(): Settings {
  try {
    return merge(readFile().overrides);
  } catch (error) {
    log.warn(`settings: ${error instanceof Error ? error.message : error}; using the defaults`);
    return DEFAULTS;
  }
}

export type SettingsDoc = {
  /** In effect: the defaults with the file's values over them. */
  settings: Settings;
  defaults: Settings;
  /** A hash of the file: saving checks it, so nobody overwrites an edit they have not seen. */
  version: string;
};

export function settingsDoc(): SettingsDoc {
  const { text, overrides } = readFile();
  return { settings: merge(overrides), defaults: DEFAULTS, version: versionOf(text) };
}

/**
 * Save `settings` (the whole set, as the app shows it) if the file is still at
 * `version`. Only what differs from the defaults is written.
 */
export function writeSettings(settings: unknown, version: string): SettingsDoc {
  if (!path) throw new SettingsError("No settings file configured", 500);
  const { text, connectors } = readFile();
  if (versionOf(text) !== version) throw new SettingsError("The settings changed since you opened them", 409);
  // `connectors` is not the app's to send here: the file's list stays.
  const full = merge(validate(splitConnectors(settings).rest));
  write({ ...minimal(full), ...(connectors ? { connectors } : {}) });
  return settingsDoc();
}

function merge(overrides: Partial<Settings>): Settings {
  return {
    currency: overrides.currency ?? DEFAULTS.currency,
    salary: overrides.salary ?? DEFAULTS.salary,
    groups: { ...DEFAULTS.groups, ...overrides.groups },
    emoji: Object.fromEntries(Object.entries({ ...DEFAULTS.emoji, ...overrides.emoji }).filter(([, value]) => value)),
    names: Object.fromEntries(Object.entries(overrides.names ?? {}).filter(([, value]) => value)),
    model: overrides.model ?? DEFAULTS.model,
  };
}

/** Only what differs from the defaults; a default emoji turned off is kept as "". */
function minimal(settings: Settings): Partial<Settings> {
  const out: Partial<Settings> = {};
  if (settings.currency !== DEFAULTS.currency) out.currency = settings.currency;
  if (settings.salary !== DEFAULTS.salary) out.salary = settings.salary;
  if (settings.model !== DEFAULTS.model) out.model = settings.model;
  const groups = Object.fromEntries(GROUPS.filter((key) => !same(settings.groups[key], DEFAULTS.groups[key])).map((key) => [key, settings.groups[key]]));
  if (Object.keys(groups).length) out.groups = groups as Settings["groups"];
  const emoji: Record<string, string> = {};
  for (const [account, value] of Object.entries(settings.emoji)) if (DEFAULTS.emoji[account] !== value) emoji[account] = value;
  for (const account of Object.keys(DEFAULTS.emoji)) if (!settings.emoji[account]) emoji[account] = "";
  const names = Object.entries(settings.names ?? {}).filter(([, value]) => value);
  if (names.length) out.names = Object.fromEntries(names.sort(([a], [b]) => a.localeCompare(b)));
  if (Object.keys(emoji).length) out.emoji = Object.fromEntries(Object.entries(emoji).sort(([a], [b]) => a.localeCompare(b)));
  return out;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((value, i) => value === b[i]);

const ACCOUNT = /^[^\s;:][^;]*$/;

function validate(value: unknown): Partial<Settings> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SettingsError("Settings must be a JSON object");
  const input = value as Record<string, unknown>;
  const unknown = Object.keys(input).filter((key) => !["currency", "salary", "groups", "emoji", "names", "model"].includes(key));
  if (unknown.length) throw new SettingsError(`Unknown setting ${unknown.join(", ")}`);
  const out: Partial<Settings> = {};
  if (input.currency !== undefined) {
    if (typeof input.currency !== "string" || !/^\S{1,8}$/.test(input.currency) || /[\d.,;"-]/.test(input.currency)) {
      throw new SettingsError("currency must be a commodity symbol like S$, USD or €");
    }
    out.currency = input.currency;
  }
  if (input.salary !== undefined) {
    if (typeof input.salary !== "string" || !ACCOUNT.test(input.salary.trim())) throw new SettingsError("salary must be an account name");
    out.salary = input.salary.trim();
  }
  if (input.model !== undefined) {
    if (typeof input.model !== "string" || !/^[\w.~/:-]{1,120}$/.test(input.model.trim())) throw new SettingsError("model must be an OpenRouter model ID like anthropic/claude-opus-5.5");
    out.model = input.model.trim();
  }
  if (input.groups !== undefined) {
    const groups = input.groups as Record<string, unknown>;
    if (!groups || typeof groups !== "object" || Array.isArray(groups)) throw new SettingsError("groups must be an object");
    const bad = Object.keys(groups).filter((key) => !GROUPS.includes(key as GroupKey));
    if (bad.length) throw new SettingsError(`Unknown group ${bad.join(", ")} (groups are ${GROUPS.join(", ")})`);
    out.groups = {} as Settings["groups"];
    for (const [key, list] of Object.entries(groups)) {
      if (!Array.isArray(list) || list.some((account) => typeof account !== "string" || !account.startsWith("assets:") || !ACCOUNT.test(account))) {
        throw new SettingsError(`groups.${key} must be a list of asset accounts`);
      }
      out.groups[key as GroupKey] = [...new Set(list as string[])];
    }
  }
  if (input.emoji !== undefined) {
    const emoji = input.emoji as Record<string, unknown>;
    if (!emoji || typeof emoji !== "object" || Array.isArray(emoji)) throw new SettingsError("emoji must be an object");
    for (const [account, icon] of Object.entries(emoji)) {
      if (!ACCOUNT.test(account) || typeof icon !== "string" || [...icon].length > 8) throw new SettingsError(`emoji.${account} must be one emoji (or "" for none)`);
    }
    out.emoji = emoji as Record<string, string>;
  }
  if (input.names !== undefined) {
    const names = input.names as Record<string, unknown>;
    if (!names || typeof names !== "object" || Array.isArray(names)) throw new SettingsError("names must be an object");
    for (const [account, name] of Object.entries(names)) {
      if (!ACCOUNT.test(account) || typeof name !== "string" || name.length > 60) throw new SettingsError(`names.${account} must be a short name (or "" for none)`);
    }
    out.names = Object.fromEntries(Object.entries(names as Record<string, string>).map(([account, name]) => [account, name.trim()]));
  }
  return out;
}

/** The group an asset or liability account belongs to: the longest matching prefix wins. */
export function accountGroup(account: string, settings: Settings): string {
  if (account.startsWith("liabilities")) return GROUP_NAMES.liabilities;
  let best: { key: GroupKey; length: number } | null = null;
  for (const key of GROUPS) {
    for (const prefix of settings.groups[key]) {
      if ((account === prefix || account.startsWith(`${prefix}:`)) && (!best || prefix.length > best.length)) best = { key, length: prefix.length };
    }
  }
  return best ? GROUP_NAMES[best.key] : GROUP_NAMES.cash;
}

function versionOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}
