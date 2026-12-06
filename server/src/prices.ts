/**
 * Price files for connectors that bring market prices (IBKR, Yahoo): append
 * `P` lines to one of the ledger's price files, e.g. prices-vwra.journal.
 *
 * Only a file that exists is written, since the journal has to include it, and
 * only days after the last one already there, so fetching the same days again
 * adds nothing and history is never rewritten.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { ConnectorContext } from "./connectors.ts";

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

/** Append the prices newer than the file's last one; returns how many were written. */
export function appendPrices(ctx: ConnectorContext, file: string, prices: Price[]): number {
  const path = join(ctx.ledger.root, file);
  if (!existsSync(path)) {
    ctx.log.warn(`no ${file} in the ledger; create it and include it in the journal to get these prices`);
    return 0;
  }
  let last = "";
  for (const match of readFileSync(path, "utf8").matchAll(/^P\s+(\d{4}-\d{2}-\d{2})/gm)) if (match[1]! > last) last = match[1]!;
  const fresh = new Map<string, Price>();
  for (const price of prices) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(price.date) && price.date > last && Number.isFinite(Number(price.price))) fresh.set(price.date, price);
  }
  if (!fresh.size) return 0;
  const lines = [...fresh.values()].sort((a, b) => a.date.localeCompare(b.date)).map((p) => `P ${p.date} 00:00:00 ${p.commodity} ${p.price} ${p.quote}\n`);
  appendFileSync(path, lines.join(""));
  ctx.log.info(`${file}: ${lines.length} price(s) through ${[...fresh.keys()].sort().at(-1)}`);
  return lines.length;
}
