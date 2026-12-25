/** Server-only check-ins. Read operator configuration from watchers.json, never
 * from the client or an agent tool. Output is a regular chat and an APNs alert. */
import { createHash } from "node:crypto";
import { readFileSync, unwatchFile, watchFile } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Agent } from "./agent.ts";
import { appPrompt } from "./instructions.ts";
import type { Ledger, Snapshot } from "./ledger/ledger.ts";
import type { Notifier } from "./push.ts";
import { log } from "./log.ts";
import { watcherValues } from "./watcher-query.ts";
import { baseRule, defaults, evaluator, evidence, hasDefaultPrompt, isQuiet, periodLabel, periodStart, schedule, shift,
  validatePolicy, validateRule, WatcherError, type Config, type Finding, type Policy, type Rule } from "./watcher-rules.ts";

const HOUR = 3600000;
const localDay = (date: Date, policy: Policy) => date.toLocaleDateString("sv", { timeZone: policy.timezone || undefined });
const localTime = (date: Date, policy: Policy) => date.toLocaleTimeString("en-GB", { timeZone: policy.timezone || undefined, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const explicit = (rule: Rule) => rule.metric === "balance" || rule.metric === "spending" || rule.metric === "query";
type Check = { at: number; status: string; reason: string; chat: string | null; period: string; level: number; stamp: string };

export function parseWatchers(text: string): Config {
  let input: Partial<Config>;
  try { input = JSON.parse(text); } catch { throw new WatcherError("Invalid JSON"); }
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => key !== "rules" && key !== "policy")) {
    throw new WatcherError("Expected an object with policy and rules");
  }
  if (input.policy !== undefined && (!input.policy || typeof input.policy !== "object" || Array.isArray(input.policy) ||
    Object.keys(input.policy).some((key) => !Object.hasOwn(defaults.policy, key)))) throw new WatcherError("Invalid policy");
  const policy = validatePolicy({ ...defaults.policy, ...input.policy });
  const source = input.rules === undefined ? defaults.rules : input.rules;
  if (!Array.isArray(source) || source.length > 100) throw new WatcherError("Expected at most 100 rules");
  const rules = source.map((item, i) => {
    try { return validateRule({ ...baseRule, ...(item?.metric === "budget" ? { cooldownHours: 0 } : {}), ...item }); }
    catch (error) { throw new WatcherError(`Rule ${i + 1}: ${(error as Error).message}`); }
  });
  if (new Set(rules.map((rule) => rule.id)).size !== rules.length) throw new WatcherError("Duplicate watcher IDs");
  return { policy, rules };
}

/** One threshold alert per period, plus material deterioration. Scheduled reviews
 * have one opportunity per slot even if several share a monthly conversation. */
function decision(rule: Rule, day: string, finding: Finding, last?: Pick<Check, "level" | "period">) {
  const period = `${rule.period}:${periodStart(day, rule.period)}`;
  if (rule.metric === "budget") return { period: `budget:${finding.budget?.start ?? day}`, level: 0, eligible: finding.match };
  if (rule.metric === "review") return { period, level: 0, eligible: finding.match };
  const level = rule.metric === "query" ? ((finding.value ?? 0) - rule.threshold) / Math.max(1, Math.abs(rule.threshold))
    : rule.metric === "balance" ? (rule.threshold - (finding.value ?? 0)) / Math.max(1, Math.abs(rule.threshold))
    : (finding.ratio ?? 0) / (rule.metric === "spending" ? 1 : rule.threshold / 100);
  const escalated = last && level >= last.level + Math.max(0.25, last.level * 0.25);
  return { period, level, eligible: finding.match && (last?.period !== period || !!escalated) };
}

/** Replay daily closing values locally. No model, chat, checkpoint or notification. */
export async function previewWatcher(snapshot: Snapshot, rule: Rule, policy: Policy) {
  const today = localDay(new Date(), policy);
  const sample = Array.from({ length: 60 }, (_, i) => shift(today, i - 59));
  const results = rule.metric === "query" ? await watcherValues(snapshot, rule.query, sample) : undefined;
  const db = snapshot.connect();
  try {
    const evaluate = evaluator(db, rule, today, results);
    let previous: { period: string; level: number; at: number } | undefined;
    const dates: string[] = [];
    for (const day of sample) {
      if (rule.trigger === "weekly" && new Date(day).getUTCDay() !== rule.weekday) continue;
      const at = Date.parse(day);
      const result = decision(rule, day, evaluate(day), previous);
      if (!result.eligible || (previous && at - previous.at < rule.cooldownHours * HOUR)) continue;
      dates.push(day);
      previous = { ...result, at };
    }
    return { dates, today: evaluate(today) };
  } finally { db.close(); }
}

/** No amounts, rule names, payees or generated text on the lock screen. */
function notification(rule: Rule) {
  switch (rule.metric) {
    case "spending": return "You’ve crossed a spending limit.";
    case "balance": return "A balance has dropped below your chosen floor.";
    case "pace": return "You’re spending faster than usual this month.";
    case "spike": return "Spending picked up over the past seven days.";
    case "query": return "One of your financial rules has triggered.";
    case "budget": return "Your budget has a new update.";
    case "review": return rule.trigger === "weekly" ? "Your weekly financial review is ready." : "Your agent has a new financial check-in.";
  }
}

function budgetTitle({ start, endExclusive }: NonNullable<Finding["budget"]>, name: string) {
  const date = new Date(start);
  const monthly = start.endsWith("-01") && new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString().startsWith(endExclusive);
  const period = monthly ? date.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
    : `${start} – ${shift(endExclusive, -1)}`;
  return `${period} · ${name}`;
}

function exactMessage(rule: Rule, finding: Finding, currency: string) {
  const money = (value: number) => `${currency}${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (rule.metric === "query") return `The result is **${finding.value}**, above your threshold of ${rule.threshold}.`;
  if (rule.metric === "balance") return `Your balance is **${money(finding.value!)}**, below your ${money(rule.threshold)} floor.`;
  return `You’ve spent **${money(finding.value!)}** this ${rule.period}, **${money(finding.value! - rule.threshold)}** over your ${money(rule.threshold)} limit.`;
}

export function watcherStatus(data: string, config: Config) {
  const db = new DatabaseSync(join(data, "watchers.sqlite"), { readOnly: true });
  try {
    const last = db.prepare("SELECT at, status, reason, chat FROM checks WHERE watcher=? ORDER BY id DESC LIMIT 1");
    return config.rules.map(({ id, enabled, snoozeUntil }) => ({ id, enabled, snoozeUntil, last: last.get(id) ?? null }));
  } finally { db.close(); }
}

export class Watchers {
  readonly #db: DatabaseSync;
  readonly #path: string;
  readonly #ledger: Ledger;
  readonly #agent: Agent;
  readonly #notifier: Notifier;
  #config?: Config;
  #source?: string;
  #timer?: NodeJS.Timeout;
  #abort = new AbortController();
  #sweep?: Promise<void>;
  #again = false;

  constructor(path: string, data: string, ledger: Ledger, agent: Agent, notifier: Notifier) {
    this.#path = path;
    this.#ledger = ledger;
    this.#agent = agent;
    this.#notifier = notifier;
    this.#db = new DatabaseSync(join(data, "watchers.sqlite"));
    this.#db.exec(`CREATE TABLE IF NOT EXISTS checks (
      id INTEGER PRIMARY KEY, watcher TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL,
      period TEXT NOT NULL, level REAL NOT NULL, stamp TEXT NOT NULL, chat TEXT);
      CREATE INDEX IF NOT EXISTS checks_by_watcher ON checks(watcher, id DESC);`);
  }

  start() {
    watchFile(this.#path, { interval: 2500, persistent: false }, this.#wake);
    this.#ledger.onChange(this.#wake);
    this.#timer = setInterval(this.#wake, 60_000);
    this.#timer.unref();
    this.#wake();
  }

  async stop() {
    unwatchFile(this.#path, this.#wake);
    clearInterval(this.#timer);
    this.#abort.abort();
    await this.#sweep;
    this.#db.close();
  }

  // Fail closed on a missing or invalid file. Invalidate any in-flight analysis
  // before publishing; a disabled or removed rule must not get a final push.
  #reload() {
    let text: string | undefined;
    try { text = readFileSync(this.#path, "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") log.warn(`Cannot read ${this.#path}; watchers paused`);
    }
    if (this.#source === text) return;
    this.#source = text;
    this.#config = undefined;
    this.#abort.abort();
    this.#abort = new AbortController();
    if (text === undefined) return;
    try { this.#config = parseWatchers(text); }
    catch (error) { log.warn(`Watchers paused: ${error}`); }
  }

  #wake = () => {
    if (this.#abort.signal.aborted) return;
    this.#reload();
    if (!this.#config?.policy.enabled) return;
    if (this.#sweep) { this.#again = true; return; }
    this.#sweep = this.#tick(this.#config).catch((error) => log.warn(`Watchers: ${error}`)).finally(() => {
      this.#sweep = undefined;
      if (this.#again) { this.#again = false; this.#wake(); }
    });
  };

  #last(id: string, reported = false): Check | undefined {
    return this.#db.prepare(`SELECT * FROM checks WHERE watcher=? ${reported ? "AND status='sent'" : ""} ORDER BY id DESC LIMIT 1`).get(id) as Check | undefined;
  }

  async #tick(config: Config) {
    const { rules, policy } = config;
    if (isQuiet(policy, localTime(new Date(), policy))) return;
    const snapshot = await this.#ledger.current();
    if (!snapshot || this.#ledger.error) return;
    for (const rule of rules) {
      if (this.#abort.signal.aborted || config !== this.#config) return;
      const now = new Date();
      const time = localTime(now, policy);
      if (!rule.enabled || isQuiet(policy, time) || (rule.snoozeUntil && Date.parse(rule.snoozeUntil) > +now)) continue;
      if (!explicit(rule) && policy.level === "quiet") continue;
      const today = localDay(now, policy);
      if (policy.level === "balanced" && rule.id === "advisor" && rules.some((other) => other.id === "weekly" &&
          other.enabled && other.trigger === "weekly" && other.weekday === new Date(today).getUTCDay() &&
          (!other.snoozeUntil || Date.parse(other.snoozeUntil) <= +now))) continue;
      const slot = schedule(rule, today, time);
      // A slot in quiet hours may be delivered the following morning, not a week late.
      if (slot !== today && !(slot === shift(today, -1) && rule.time >= policy.quietStart && policy.quietStart > policy.quietEnd)) continue;
      const revision = createHash("sha256").update(JSON.stringify(rule)).digest("hex").slice(0, 12);
      const stamp = `${slot}:${revision}:${rule.trigger === "ledger" ? snapshot.version : rule.time}`;
      const last = this.#last(rule.id);
      if (last?.stamp === stamp && last.status !== "retry") continue;
      if (last?.status === "retry" && last.stamp === stamp && +now - last.at < HOUR) continue;
      const throttle = !explicit(rule) && rule.metric !== "budget";
      if (last && throttle && rule.trigger === "ledger" && last.status === "quiet" && +now - last.at < HOUR * 6) continue;
      const sent = this.#last(rule.id, true);
      if (sent && +now - sent.at < HOUR * rule.cooldownHours) continue;
      if (throttle && policy.level === "balanced") {
        const recent = this.#db.prepare("SELECT 1 FROM checks WHERE status='sent' AND at>=? LIMIT 1").get(+now - 6 * HOUR);
        if (recent) continue;
      }
      await this.#check(rule, snapshot, slot, stamp, policy);
    }
  }

  async #check(rule: Rule, snapshot: Snapshot, day: string, stamp: string, policy: Policy) {
    const { id } = rule;
    const { signal } = this.#abort;
    let period = `${rule.period}:${periodStart(day, rule.period)}`;
    let level = 0;
    const record = (status: string, reason: string, chat?: string) => {
      if (signal.aborted) return;
      this.#db.prepare(`INSERT INTO checks(watcher,at,status,reason,period,level,stamp,chat) VALUES(?,?,?,?,?,?,?,?)`)
        .run(id, Date.now(), status, reason, period, level, stamp, chat ?? null);
      this.#db.prepare(`DELETE FROM checks WHERE watcher=? AND status!='sent' AND id NOT IN
        (SELECT id FROM checks WHERE watcher=? ORDER BY id DESC LIMIT 100)`).run(id, id);
    };
    try {
      const results = rule.metric === "query" ? await watcherValues(snapshot, rule.query, [day]) : undefined;
      const db = snapshot.connect();
      let finding: Finding;
      let facts: ReturnType<typeof evidence> | undefined;
      let event: string;
      try {
        finding = evaluator(db, rule, day, results)(day);
        const result = decision(rule, day, finding, this.#last(id, true));
        period = result.period;
        level = result.level;
        if (!result.eligible) return record("skipped", finding.match ? "Already reported this period" : finding.reason);
        const key = rule.metric === "budget" ? snapshot.version : rule.metric === "review" ? day : Math.round(level * 10000);
        event = `${id}:${period}:${key}`;
        const prior = await this.#agent.priorAdvice(id, period, event);
        if (prior === "busy") return record("retry", "Waiting for the conversation to finish");
        if (prior === "deleted") return record("skipped", "You deleted this period’s chat");
        if (prior === "duplicate") return record("skipped", "Already shared this check-in");
        if (this.#agent.configured) facts = evidence(db, day);
      } finally { db.close(); }
      const currency = snapshot.meta.currency;
      // Operator-defined thresholds are explicit alerts. AI-only reports default to silent.
      let notify = explicit(rule);
      let message = notify ? exactMessage(rule, finding, currency) : "";
      if (facts && !signal.aborted) {
        // Resolve at check time, not at init: an operator override wins over the live Markdown.
        const instructions = rule.instructions || (hasDefaultPrompt(rule) ? appPrompt(`Watcher: ${rule.metric === "budget" ? "budget" : id}`) : "");
        const review = await this.#agent.assess({ day, currency, rule: { ...rule, instructions }, finding, evidence: facts,
          previousReports: await this.#agent.recentAdvice(), alreadyShown: message || undefined }, AbortSignal.any([signal, AbortSignal.timeout(75_000)]))
          .catch((error) => { if (!message) throw error; return undefined; });
        if (!message && review?.skipped) return record("quiet", review.skipped);
        if (review?.message) {
          notify ||= review.notify;
          message = message ? `${message}\n\n${review.message}` : review.message;
        }
      }
      if (!message) return record("retry", "Configure the AI agent to run this review");
      if ((await this.#ledger.current())?.version !== snapshot.version) return record("retry", "Ledger changed during analysis");
      if (signal.aborted || this.#ledger.error || isQuiet(policy, localTime(new Date(), policy))) return record("retry", "Check deferred");
      const title = finding.budget ? budgetTitle(finding.budget, rule.name) : `${rule.name} · ${periodLabel(day, rule.period)}`;
      const posted = await this.#agent.publishAdvice(id, period, event, title, message);
      if (posted.status === "busy") return record("retry", "Waiting for the conversation to finish");
      if (posted.status === "deleted") return record("skipped", "You deleted this period’s chat");
      if (posted.status === "duplicate") return record("skipped", "Already shared this check-in", posted.id);
      record("sent", finding.reason, posted.id);
      if (notify && !signal.aborted && !isQuiet(policy, localTime(new Date(), policy))) {
        await this.#notifier.send({ title: "dabloons", body: notification(rule), url: `dabloons://chat/${posted.id}`, threadId: "watchers" })
          .catch((error) => log.warn(`Watcher push failed: ${error}`));
      }
    } catch (error) {
      if (signal.aborted) return;
      log.warn(`Watcher ${id} could not complete: ${error instanceof Error ? error.name : "error"}`);
      record("retry", error instanceof WatcherError ? error.message : "Check failed. Verify the AI configuration.");
    }
  }
}
