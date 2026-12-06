/**
 * Market prices from the connectors (IBKR, Yahoo), written into the ledger as
 * `P` lines in the month file of their date (2026/2026-12.journal), in date
 * order with the transactions: after the last entry on or before that day.
 *
 * Only days after a commodity's last price anywhere in the journal are added,
 * so fetching the same days again adds nothing and history is never
 * rewritten. A missing month file is started when its year file exists (it
 * includes the year's month files by a glob).
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ConnectorContext } from "./connectors.ts";
import { withFileLock } from "./journal-lock.ts";
import { hledger } from "./ledger/build.ts";

export type Price = {
  /** YYYY-MM-DD */
  date: string;
  /** The commodity priced, as the ledger writes it (VWRA, BTC, USD). */
  commodity: string;
  /** Its price, as a plain number string ("183.2"). */
  price: string;
  /** What the price is in (USD, S$). */
  quote: string;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const P_LINE = /^P\s+(\d{4}-\d{2}-\d{2})(?:\s+\d{2}:\d{2}(?::\d{2})?)?\s+("[^"]+"|\S+)/;
/** The first line of an entry: a transaction or a price, with its date. */
const ENTRY = /^(?:P\s+)?(\d{4}-\d{2}-\d{2})/;

/** Add the prices newer than each commodity's last one; returns how many were written. */
export async function appendPrices(ctx: ConnectorContext, prices: Price[]): Promise<number> {
  const last = await lastPrices(ctx);
  const fresh = new Map<string, Price>();
  for (const price of prices) {
    if (!DATE.test(price.date) || !Number.isFinite(Number(price.price)) || !price.commodity || !price.quote) continue;
    if (price.date > (last.get(price.commodity) ?? "")) fresh.set(`${price.commodity} ${price.date}`, price);
  }
  const byMonth = new Map<string, Price[]>();
  for (const price of fresh.values()) {
    const month = `${price.date.slice(0, 4)}/${price.date.slice(0, 7)}.journal`;
    byMonth.set(month, [...(byMonth.get(month) ?? []), price]);
  }
  let written = 0;
  for (const [file, list] of byMonth) {
    const path = join(ctx.ledger.root, file);
    if (!existsSync(path) && !existsSync(join(ctx.ledger.root, `${file.slice(0, 4)}.journal`))) {
      ctx.log.warn(`no ${file.slice(0, 4)}.journal in the ledger; skipped ${list.length} price(s) for ${file}`);
      continue;
    }
    await withFileLock(path, () => {
      const before = existsSync(path) ? readFileSync(path, "utf8") : "";
      writeFileSync(`${path}.tmp`, insertPrices(before, list));
      renameSync(`${path}.tmp`, path);
    });
    written += list.length;
    const dates = list.map((p) => p.date).sort();
    ctx.log.info(`${file}: ${list.length} price(s) from ${dates[0]} to ${dates.at(-1)}`);
  }
  return written;
}

/** The newest `P` date of each commodity in the journal's files. */
async function lastPrices(ctx: ConnectorContext): Promise<Map<string, string>> {
  const files = (await hledger(ctx.ledger.bin, ctx.ledger.journal, ["files"])).split("\n").filter((line) => line.trim());
  const last = new Map<string, string>();
  for (const file of files) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const match = P_LINE.exec(line);
      if (match && match[1]! > (last.get(match[2]!) ?? "")) last.set(match[2]!, match[1]!);
    }
  }
  return last;
}

export function priceLine(price: Price): string {
  return `P ${price.date} ${price.commodity} ${price.price} ${price.quote}`;
}

/**
 * `text` with a `P` line for each price, each after the last entry dated on or
 * before its day (prices of one day together, before the next day's entries).
 */
export function insertPrices(text: string, prices: Price[]): string {
  const lines = text.replace(/\s+$/, "").split("\n");
  if (lines.length === 1 && lines[0] === "") lines.length = 0;
  const sorted = [...prices].sort((a, b) => a.date.localeCompare(b.date) || a.commodity.localeCompare(b.commodity));
  for (const price of sorted) {
    const line = priceLine(price);
    // The first entry dated after the price, with the comment lines just above it.
    let at = lines.findIndex((text) => (ENTRY.exec(text)?.[1] ?? "") > price.date);
    if (at === -1) {
      if (lines.length && !P_LINE.test(lines.at(-1)!)) lines.push("");
      lines.push(line);
      continue;
    }
    while (at > 0 && /^[;#]/.test(lines[at - 1]!)) at--;
    if (at >= 2 && lines[at - 1] === "" && P_LINE.test(lines[at - 2]!)) lines.splice(at - 1, 0, line);
    else if (at > 0 && lines[at - 1] !== "") lines.splice(at, 0, "", line, "");
    else lines.splice(at, 0, line, "");
  }
  return lines.length ? `${lines.join("\n")}\n` : "";
}
