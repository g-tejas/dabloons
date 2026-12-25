/** Pure calendar/ledger checks. Calendar keys use the same local day as the ledger.
 * Advance date-only strings in UTC, not by adding 24 hours to a local timestamp. */
import type { DatabaseSync } from "node:sqlite";

export type Period = "day" | "week" | "month";
export type Rule = {
  id: string; name: string; enabled: boolean; snoozeUntil: string | null;
  metric: "spending" | "balance" | "spike" | "pace" | "review" | "query" | "budget";
  account: string; payee: string; threshold: number; query: string;
  trigger: "ledger" | "daily" | "weekly"; time: string; weekday: number;
  period: Period; cooldownHours: number; instructions: string;
};
export type Policy = { enabled: boolean; level: "quiet" | "balanced" | "proactive"; quietStart: string; quietEnd: string; timezone: string };
export type Config = { policy: Policy; rules: Rule[] };
export class WatcherError extends Error { readonly status = 422; }

export const baseRule: Rule = {
  id: "", name: "", enabled: true, snoozeUntil: null, metric: "spending", account: "", payee: "", threshold: 0,
  trigger: "ledger", time: "19:00", weekday: 0, period: "month", cooldownHours: 24, instructions: "", query: "",
};
export const defaults: Config = {
  policy: { enabled: false, level: "balanced", quietStart: "23:00", quietEnd: "08:00", timezone: "" },
  rules: [
    { ...baseRule, id: "spike", name: "Going ham", metric: "spike", threshold: 150, period: "week", cooldownHours: 72 },
    { ...baseRule, id: "pace", name: "Monthly spending pace", metric: "pace", threshold: 120, cooldownHours: 72 },
    { ...baseRule, id: "weekly", name: "Weekly financial review", metric: "review", trigger: "weekly", period: "week", cooldownHours: 144 },
    { ...baseRule, id: "advisor", name: "Anything I should know?", metric: "review", trigger: "daily", time: "18:00", cooldownHours: 20 },
  ],
};

export function hasDefaultPrompt(rule: Rule) {
  return rule.metric === "budget" || defaults.rules.some(({ id, metric }) => id === rule.id && metric === rule.metric);
}

function check(ok: unknown, message: string): asserts ok { if (!ok) throw new WatcherError(message); }
const clock = (s: string) => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export function validatePolicy(p: Policy) {
  check(p && typeof p.enabled === "boolean" && ["quiet", "balanced", "proactive"].includes(p.level), "Invalid proactivity settings");
  check(clock(p.quietStart) && clock(p.quietEnd), "Quiet hours must use HH:MM");
  p.timezone ??= "";
  check(typeof p.timezone === "string", "Invalid timezone");
  try { new Intl.DateTimeFormat("en", { timeZone: p.timezone || undefined }); }
  catch { throw new WatcherError("Choose an IANA timezone"); }
  return p;
}
export function validateRule(r: Rule): Rule {
  check(r && typeof r.id === "string" && /^[\w-]{1,64}$/.test(r.id), "Invalid watcher ID");
  for (const key of Object.keys(r)) check(Object.hasOwn(baseRule, key), `Unknown watcher setting: ${key}`);
  for (const key of ["name", "account", "payee", "instructions"] as const) {
    check(typeof r[key] === "string" && r[key].length <= (key === "instructions" ? 2000 : key === "name" ? 70 : 200), `Invalid ${key}`);
    r[key] = r[key].trim();
  }
  check(r.name && !/[\r\n]/.test(r.name) && typeof r.enabled === "boolean", "Give the watcher a name");
  check(["spending", "balance", "spike", "pace", "review", "query", "budget"].includes(r.metric), "Unknown metric");
  check(typeof r.query === "string" && r.query.length <= 4000, "Limit SQL to 4000 characters");
  check(["day", "week", "month"].includes(r.period) && ["ledger", "daily", "weekly"].includes(r.trigger), "Invalid period or trigger");
  check(clock(r.time) && Number.isInteger(r.weekday) && r.weekday >= 0 && r.weekday < 7, "Choose a weekday and time (HH:MM)");
  check(Number.isFinite(r.cooldownHours) && r.cooldownHours >= 0 && r.cooldownHours <= 8760, "Cooldown must be 0–8760 hours");
  check(r.snoozeUntil === null || (typeof r.snoozeUntil === "string" && Number.isFinite(Date.parse(r.snoozeUntil))), "Invalid snooze date");
  check(Number.isFinite(r.threshold) && Math.abs(r.threshold) < 1e15, "Enter a valid threshold");
  if (r.metric === "query") {
    r.query = r.query.trim().replace(/;$/, "");
    check(/^select\s/i.test(r.query) && /:today\b/.test(r.query) && !r.query.includes(";"), "Use one SELECT returning a number, with :today for the check date");
  } else if (r.metric === "budget") {
    check(r.trigger === "ledger" && !r.threshold && !r.account && !r.payee, "Overall budgets come from budgets.journal and run on ledger changes");
  } else if (r.metric === "review") {
    check(r.trigger !== "ledger" && (r.instructions || hasDefaultPrompt(r)), "Give your review instructions and a daily or weekly schedule");
  } else if (r.metric === "balance") {
    check(/^(assets|liabilities)(:|$)/.test(r.account), "Choose an asset or liability account");
  } else {
    check(!r.account || /^expenses(:|$)/.test(r.account), "Use an expenses account or leave the account blank");
    check(r.threshold >= 0.000001 && r.threshold > (r.metric === "spending" ? 0 : 100), r.metric === "spending" ? "Enter a positive limit" : "Choose a percentage above 100%");
  }
  return r;
}

export function shift(day: string, days: number) {
  return new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
}
export function periodStart(day: string, period: Period) {
  if (period === "month") return `${day.slice(0, 7)}-01`;
  return period === "week" ? shift(day, -((new Date(day).getUTCDay() + 6) % 7)) : day;
}
export function periodLabel(day: string, period: Period) {
  const start = periodStart(day, period);
  const date = new Date(start).toLocaleDateString("en-GB", { timeZone: "UTC", day: period === "month" ? undefined : "numeric", month: "short", year: "numeric" });
  return period === "week" ? `Week of ${date}` : date;
}
export function isQuiet(policy: Policy, time: string) {
  const { quietStart: a, quietEnd: b } = policy;
  return a > b ? time >= a || time < b : time >= a && time < b;
}
/** Most recent scheduled slot. Catch a missed evening check the following morning. */
export function schedule(r: Rule, day: string, time: string) {
  if (r.trigger === "ledger") return day;
  const due = time < r.time ? shift(day, -1) : day;
  if (r.trigger === "weekly") return shift(due, -((new Date(due).getUTCDay() - r.weekday + 7) % 7));
  return due;
}

const median = (values: number[]) => {
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
};
const round = (n: number) => Math.round(n * 100) / 100;
export type Finding = { match: boolean; reason: string; value?: number; baseline?: number; actual?: number; limit?: number; ratio?: number;
  budget?: { start: string; endExclusive: string; remaining: number; remainingPerDay: number; targetToDate: number } };

/** Compile once for a historical replay. Like Home, net expenses include pending
 * postings and refunds; never use a future journal entry or a missing balance as zero. */
export function evaluator(db: DatabaseSync, r: Rule, today: string, results?: Map<string, number>) {
  if (r.metric === "query") return (day: string): Finding => {
    const value = results?.get(day);
    if (value === undefined) throw new WatcherError("No value for that date");
    return { match: value > r.threshold, value, limit: r.threshold, reason: value > r.threshold ? "Query threshold exceeded" : "Below query threshold" };
  };
  if (r.metric === "budget") {
    // The journal sets both the limit and the reset date. The model, not a
    // percentage threshold, decides whether a change is worth reporting.
    const budget = db.prepare(`SELECT start,end,amount,coalesce((SELECT sum(amount) FROM postings
      WHERE acct1='expenses' AND date BETWEEN b.start AND :day),0) AS spent
      FROM budgets b WHERE start<=:day AND end>:day`);
    return (day: string): Finding => {
      const row = budget.get({ day }) as { start: string; end: string; amount: number; spent: number } | undefined;
      if (!row) return { match: false, reason: "No active budget" };
      const { start, end, amount, spent } = row;
      const left = (Date.parse(end) - Date.parse(day)) / 86400000;
      const length = (Date.parse(end) - Date.parse(start)) / 86400000;
      const remaining = round(amount - spent);
      return { match: true, reason: "Budget check-in", actual: round(spent), limit: amount,
        budget: { start, endExclusive: end, remaining, remainingPerDay: round(Math.max(0, remaining) / left),
          targetToDate: round(amount * (length - left + 1) / length) } };
    };
  }
  const first = (db.prepare("SELECT min(date) AS day FROM postings").get() as { day: string | null }).day;
  const days = new Map<string, number>();
  if (r.metric !== "review" && r.metric !== "balance") {
    const rows = db.prepare(`SELECT date, sum(amount) AS total FROM postings WHERE acct1='expenses'
      AND date BETWEEN date(?, 'start of month', '-9 months') AND ?
      AND (?='' OR account=? OR instr(account, ? || ':')=1)
      AND (?='' OR instr(lower(payee),lower(?))>0) GROUP BY date`)
      .all(today, today, r.account, r.account, r.account, r.payee, r.payee) as { date: string; total: number }[];
    for (const row of rows) days.set(row.date, row.total);
  }
  const spend = (from: string, to: string) => {
    let total = 0;
    for (let d = from; d <= to; d = shift(d, 1)) total += days.get(d) ?? 0;
    return round(total);
  };
  return (day: string): Finding => {
    if (r.metric === "review") return { match: !!first && first <= day, reason: first && first <= day ? "Scheduled review" : "No ledger history yet" };
    if (r.metric === "balance") {
      const row = db.prepare(`SELECT sum(amount) AS balance FROM balances_daily WHERE date=(SELECT max(date) FROM balances_daily WHERE date<=?)
        AND (account=? OR instr(account, ? || ':')=1)`).get(day, r.account, r.account) as { balance: number | null };
      if (row.balance === null) return { match: false, reason: "No balance for this account" };
      const value = round(row.balance);
      return { match: value < r.threshold, reason: value < r.threshold ? "Balance below floor" : "Above the balance floor", value, limit: r.threshold };
    }
    if (r.metric === "spending") {
      const value = spend(periodStart(day, r.period), day);
      return { match: value > r.threshold, reason: value > r.threshold ? "Spending limit exceeded" : "Within the limit", value, limit: r.threshold, ratio: value / r.threshold };
    }
    const week = r.metric === "spike";
    const baseline: number[] = [];
    const remainder: number[] = [];
    const actual = spend(week ? shift(day, -6) : periodStart(day, "month"), day);
    if (week) {
      for (let i = 1; i <= 8; i++) {
        const end = shift(day, -7 * i);
        if (first && shift(end, -6) >= first) baseline.push(spend(shift(end, -6), end));
      }
    } else {
      if (Number(day.slice(8)) < 5) return { match: false, reason: "Waiting for five days of this month" };
      let start = periodStart(day, "month");
      for (let i = 0; i < 6; i++) {
        const last = shift(start, -1);
        start = periodStart(last, "month");
        if (!first || start < first) break;
        baseline.push(spend(start, last));
        remainder.push(spend(shift(start, Number(day.slice(8))), last));
      }
    }
    if (baseline.length < 3 || median(baseline) <= 0) return { match: false, reason: "Need at least three comparable periods and a positive baseline" };
    const usual = round(median(baseline));
    const value = week ? actual : round(actual + median(remainder));
    const ratio = value / usual;
    return { match: ratio * 100 >= r.threshold, reason: ratio * 100 >= r.threshold ? "Above usual pace" : "Within usual range", value, actual, baseline: usual, ratio };
  };
}

/** Bounded evidence for a tool-free inference. No raw journals, credentials, or arbitrary model SQL. */
export function evidence(db: DatabaseSync, day: string) {
  return {
    through: day, basis: "Home currency. Includes pending and refunds; no future postings. Totals below cover all accounts, not just the rule's filter.",
    totals: db.prepare(`SELECT substr(date,1,7) AS month, round(sum(CASE WHEN acct1='expenses' THEN amount ELSE 0 END),2) AS spent,
      round(-sum(CASE WHEN acct1 IN ('income','revenues') THEN amount ELSE 0 END),2) AS income FROM postings
      WHERE date BETWEEN date(?, 'start of month','-6 months') AND ? GROUP BY month ORDER BY month`).all(day, day),
    categories: db.prepare(`SELECT acct2 AS category, round(sum(CASE WHEN date>=date(?,'-6 days') THEN amount ELSE 0 END),2) AS last7,
      round(sum(CASE WHEN date<date(?,'-6 days') THEN amount ELSE 0 END)/8,2) AS priorWeeklyMean
      FROM postings WHERE acct1='expenses' AND date BETWEEN date(?,'-62 days') AND ? GROUP BY acct2 ORDER BY last7 DESC LIMIT 20`).all(day, day, day, day),
    monthByCategory: db.prepare(`SELECT acct2 AS category, round(sum(amount),2) AS spent FROM postings
      WHERE acct1='expenses' AND date BETWEEN date(?, 'start of month') AND ? GROUP BY acct2 ORDER BY spent DESC LIMIT 20`).all(day, day),
    recent: db.prepare(`SELECT date, substr(payee,1,70) AS payee,account,round(amount,2) AS amount,trip_name FROM postings WHERE acct1='expenses'
      AND date BETWEEN date(?,'-6 days') AND ? ORDER BY abs(amount) DESC LIMIT 24`).all(day, day),
    biggestThisMonth: db.prepare(`SELECT date,substr(payee,1,70) AS payee,account,round(amount,2) AS amount,trip_name FROM postings
      WHERE acct1='expenses' AND date BETWEEN date(?,'start of month') AND ? ORDER BY abs(amount) DESC LIMIT 8`).all(day, day),
    balances: db.prepare(`SELECT grp, round(sum(balance),2) AS balance FROM accounts WHERE grp IS NOT NULL GROUP BY grp`).all(),
    subscriptions: db.prepare(`SELECT name,next_due,last_value,status FROM subscriptions WHERE status='missed' OR next_due BETWEEN ? AND date(?,'+14 days') ORDER BY next_due LIMIT 15`).all(day, day),
  };
}
