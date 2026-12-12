import type { MonthSpend } from '@/lib/ledger-db';
import CategoriesWidget from '@/widgets/expense-categories-widget';
import { buildExpenseWidgets } from '@/widgets/expense-widget-data';
import ExpensesWidget from '@/widgets/expenses-widget';

/** Every expense widget, from `spend` (loadMonthSpend, SQL over finance.sqlite). */
export function syncExpensesWidget(spend: MonthSpend) {
  const { pace, categories } = buildExpenseWidgets(spend);
  // Each on its own: one failing must not stop the other. The ledger stays usable
  // if WidgetKit or the shared app group is unavailable.
  for (const update of [
    () => ExpensesWidget.updateSnapshot(pace),
    () => CategoriesWidget.updateSnapshot(categories),
  ]) {
    try {
      update();
    } catch {}
  }
}
