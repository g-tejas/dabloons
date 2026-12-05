import { formatCompactMoney, formatMoney } from '@/lib/format';
import type { ExpenseSummary } from '@/lib/ledger-db';
import { buildExpenseWidgetData } from '@/widgets/expense-widget-data';
import ExpensesWidget from '@/widgets/expenses-widget';

export function syncExpensesWidget(summary: ExpenseSummary, updatedAt: Date) {
  const data = buildExpenseWidgetData(summary);

  try {
    ExpensesWidget.updateSnapshot({
      expenseCompactLabel: formatCompactMoney(data.currentTotal),
      expenseLabel: formatMoney(data.currentTotal),
      heatmapLevels: data.heatmap.map((cell) => cell.level),
      trendDirection: data.trendDirection,
      trendLabel: data.trendLabel,
      updatedLabel: new Intl.DateTimeFormat(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      }).format(updatedAt),
    });
  } catch {
    // The ledger should remain usable if WidgetKit or the shared app group is unavailable.
  }
}
