/**
 * Yahoo Finance: daily closing prices for what no other connector prices (a
 * coin, a fund held elsewhere), appended to the ledger's price files. A plain
 * scheduled job: no credentials (Yahoo's public chart API) and no agent run.
 *
 * List what to fetch in SYMBOLS below: Yahoo's symbol, the commodity as the
 * ledger writes it, and its price file. The file must exist and be included in
 * the journal; only days after its last price are added, and never today (its
 * close is not final yet).
 */
import { appendPrices, type Connector, type Price } from "dabloons/connector";

const SYMBOLS: { yahoo: string; commodity: string; file: string; quote?: string }[] = [
  // { yahoo: "BTC-USD", commodity: "BTC", file: "prices-btc.journal" },
  // { yahoo: "SGD=X", commodity: "USD", file: "prices-usd-sgd.journal", quote: "S$" },
];

/** Days fetched each time, so a few missed runs still fill in. */
const DAYS = 10;

type Chart = {
  chart: {
    result?: {
      meta: { currency?: string; gmtoffset?: number };
      timestamp?: number[];
      indicators: { quote: { close?: (number | null)[] }[] };
    }[];
    error?: { description?: string } | null;
  };
};

async function daily(symbol: string): Promise<{ date: string; close: number }[] & { currency?: string }> {
  const now = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${now - DAYS * 86_400}&period2=${now}&interval=1d`;
  const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!response.ok) throw new Error(`Yahoo ${symbol}: HTTP ${response.status}`);
  const data = (await response.json()) as Chart;
  const result = data.chart.result?.[0];
  if (!result) throw new Error(`Yahoo ${symbol}: ${data.chart.error?.description ?? "no data"}`);
  const offset = (result.meta.gmtoffset ?? 0) * 1000;
  const today = new Date(Date.now() + offset).toISOString().slice(0, 10);
  const closes = result.indicators.quote[0]?.close ?? [];
  const out = (result.timestamp ?? [])
    .map((time, i) => ({ date: new Date(time * 1000 + offset).toISOString().slice(0, 10), close: closes[i] }))
    .filter((row): row is { date: string; close: number } => typeof row.close === "number" && row.date < today);
  return Object.assign(out, { currency: result.meta.currency });
}

const yahoo: Connector<never, { at: string }, Record<string, string>> = {
  label: "Yahoo Finance prices",
  description: "Daily closing prices from Yahoo Finance into the ledger's price files (the symbols are listed in the connector).",
  credentials: [],

  // Prices settle once a day; a few looks a day catch it soon after.
  everyMinutes: 6 * 60,

  async fetch(_config, _cursor, ctx) {
    const failed: string[] = [];
    for (const symbol of SYMBOLS) {
      try {
        const rows = await daily(symbol.yahoo);
        const quote = symbol.quote ?? rows.currency ?? "USD";
        const prices: Price[] = rows.map((row) => ({ date: row.date, commodity: symbol.commodity, price: String(row.close), quote }));
        appendPrices(ctx, symbol.file, prices);
      } catch (error) {
        failed.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (failed.length) throw new Error(failed.join("; "));
    // Nothing for the agent: prices are written above.
    return { items: [], cursor: { at: new Date().toISOString() } };
  },

  key: () => "",
  instructions: () => "",
  render: () => "",
};

export default yahoo;
