import type { ExpenseSummary } from '@/lib/ledger-db';

export type ExpenseHeatmapCell = {
  date: string;
  level: number;
};

export type ExpenseTrendDirection = 'down' | 'flat' | 'up';

export type ExpenseWidgetData = {
  currentTotal: number;
  heatmap: ExpenseHeatmapCell[];
  previousTotal: number;
  trendDirection: ExpenseTrendDirection;
  trendLabel: string;
};

/** Turns the SQL spending summary (loadExpenseSummary) into widget data. */
export function buildExpenseWidgetData(summary: ExpenseSummary): ExpenseWidgetData {
  const { currentTotal, previousTotal } = summary;
  const change = currentTotal - previousTotal;
  const trendDirection = change > 0.005 ? 'up' : change < -0.005 ? 'down' : 'flat';
  const trendLabel = formatExpenseTrend(change, previousTotal, trendDirection);
  const maximum = Math.max(0, ...summary.heatmap.map((day) => day.value));
  const heatmap = summary.heatmap.map(({ date, value }) => ({ date, level: heatLevel(value, maximum) }));
  return { currentTotal, heatmap, previousTotal, trendDirection, trendLabel };
}

function formatExpenseTrend(
  change: number,
  previousTotal: number,
  direction: ExpenseTrendDirection,
) {
  if (direction === 'flat') return 'No change vs prior 30D';
  if (previousTotal <= 0.005) return `${direction === 'up' ? '↑' : '↓'} New spend this period`;
  const percent = Math.abs((change / previousTotal) * 100);
  const percentLabel = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: percent < 10 ? 1 : 0,
  }).format(percent);
  return `${direction === 'up' ? '↑' : '↓'} ${percentLabel}% vs prior 30D`;
}

function heatLevel(amount: number, maximum: number) {
  if (amount <= 0 || maximum <= 0) return 0;
  return Math.max(1, Math.min(4, Math.ceil((Math.log1p(amount) / Math.log1p(maximum)) * 4)));
}
