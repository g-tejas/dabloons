import type { MonthSpend } from '@/lib/ledger-db';
import { amountsHidden, onEyeChange } from '@/lib/privacy';
import CategoriesWidget from '@/widgets/expense-categories-widget';
import { buildExpenseWidgets } from '@/widgets/expense-widget-data';
import ExpensesWidget from '@/widgets/expenses-widget';

let last: MonthSpend | null = null;
onEyeChange(() => last && syncExpensesWidget(last));

/** Every expense widget, from `spend` (loadMonthSpend, SQL over finance.sqlite); sent again when the eye changes. */
export function syncExpensesWidget(spend: MonthSpend) {
  last = spend;
  const { pace, categories } = buildExpenseWidgets(spend, amountsHidden());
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
