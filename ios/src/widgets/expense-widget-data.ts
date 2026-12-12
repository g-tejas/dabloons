import { formatCompactMoney } from '@/lib/format';
import type { MonthSpend } from '@/lib/ledger-db';
import { hiddenMoney } from '@/lib/privacy';
import type { CategoriesWidgetProps } from '@/widgets/expense-categories-widget';
import type { ExpensesWidgetProps } from '@/widgets/expenses-widget';

/** Muted categorical colours on the Pearl palette (as the Home donut); "other" is grey. */
const CATEGORY_COLORS = ['#E6E0D6', '#D2A56E', '#8FB69B', '#B7A2C8', '#E58A7A'];
const OTHER_COLOR = '#5A554E';
const TOP_CATEGORIES = 4;

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

function cumulative(values: number[]) {
  let total = 0;
  return values.map((value) => (total += value));
}

function monthName(offset = 0) {
  const date = new Date();
  date.setDate(1);
  date.setMonth(date.getMonth() + offset);
  return new Intl.DateTimeFormat(undefined, { month: 'long' }).format(date);
}

/** Every expense widget's props, from loadMonthSpend; amounts as dots (percentages stay) when `hidden` (the eye). */
export function buildExpenseWidgets(spend: MonthSpend, hidden = false) {
  const compact = (value: number) => (hidden ? hiddenMoney() : formatCompactMoney(value));
  const total = sum(spend.thisMonth);
  const month = monthName();
  // A usual month: the last 3 averaged, day by day their running totals.
  const runs = spend.previous.map(cumulative).filter((run) => run.length > 0);
  const usual = Array.from({ length: spend.daysInMonth }, (_, i) =>
    runs.length ? sum(runs.map((run) => run[Math.min(i, run.length - 1)])) / runs.length : 0,
  );

  // Pace: this month's running total against a usual month's, day by day.
  const now = cumulative(spend.thisMonth);
  const usualSoFar = usual[spend.day - 1] || 0;
  const scale = Math.max(total, usual.at(-1) || 0, 1);
  const paceChange = total - usualSoFar;
  const paceDirection = Math.abs(paceChange) < 0.5 ? 'flat' : paceChange > 0 ? 'up' : 'down';
  const pace: ExpensesWidgetProps = {
    current: now.map((value) => value / scale),
    ghost: usual.map((value) => value / scale),
    monthLabel: month,
    paceDirection,
    paceLabel:
      usualSoFar <= 0
        ? 'No history yet'
        : paceDirection === 'flat'
          ? 'On a usual pace'
          : `${hidden ? `${Math.round((Math.abs(paceChange) / usualSoFar) * 100)}%` : compact(Math.abs(paceChange))} ${paceChange > 0 ? 'over' : 'under'} usual`,
    totalCompactLabel: compact(total),
  };

  // Categories: the largest ones this month, the rest as "other".
  const head = spend.categories.slice(0, TOP_CATEGORIES);
  const rest = sum(spend.categories.slice(TOP_CATEGORIES).map((category) => category.amount));
  const slices = [
    ...head.map((category, index) => ({
      // Short names are acronyms (ai → AI); the rest are capitalised.
      name: category.name.length <= 2 ? category.name.toUpperCase() : category.name.charAt(0).toUpperCase() + category.name.slice(1),
      amount: category.amount,
      color: CATEGORY_COLORS[index % CATEGORY_COLORS.length],
    })),
    ...(rest > 0 ? [{ name: 'Other', amount: rest, color: OTHER_COLOR }] : []),
  ];
  const categories: CategoriesWidgetProps = {
    monthLabel: month,
    slices: slices.map((slice) => {
      const shareLabel = total > 0 ? `${Math.round((slice.amount / total) * 100)}%` : '';
      return { ...slice, amountLabel: hidden ? shareLabel : compact(slice.amount), shareLabel };
    }),
    totalCompactLabel: compact(total),
  };

  return { pace, categories };
}
