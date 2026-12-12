import type { MonthSpend } from '@/lib/ledger-db';
import BudgetWidget from '@/widgets/expense-budget-widget';
import CategoriesWidget from '@/widgets/expense-categories-widget';
import DailyWidget from '@/widgets/expense-daily-widget';
import { buildExpenseWidgets } from '@/widgets/expense-widget-data';
import ExpensesWidget from '@/widgets/expenses-widget';

/** Every expense widget, from `spend` (loadMonthSpend, SQL over finance.sqlite). */
export function syncExpensesWidget(spend: MonthSpend) {
  const { pace, categories, daily, budget } = buildExpenseWidgets(spend);
  // Each on its own: one failing must not stop the rest. The ledger stays usable
  // if WidgetKit or the shared app group is unavailable.
  for (const update of [
    () => ExpensesWidget.updateSnapshot(pace),
    () => CategoriesWidget.updateSnapshot(categories),
    () => DailyWidget.updateSnapshot(daily),
    () => BudgetWidget.updateSnapshot(budget),
  ]) {
    try {
      update();
    } catch {}
  }
}
