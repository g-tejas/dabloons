import { formatCompactMoney, formatMoney } from '@/lib/format';
import type { MonthSpend } from '@/lib/ledger-db';
import type { BudgetWidgetProps } from '@/widgets/expense-budget-widget';
import type { CategoriesWidgetProps } from '@/widgets/expense-categories-widget';
import type { DailyWidgetProps } from '@/widgets/expense-daily-widget';
import type { ExpensesWidgetProps } from '@/widgets/expenses-widget';

/** Muted categorical colours on the Pearl palette (as the Home donut); "other" is grey. */
const CATEGORY_COLORS = ['#E6E0D6', '#D2A56E', '#8FB69B', '#B7A2C8', '#E58A7A'];
const OTHER_COLOR = '#5A554E';
const TOP_CATEGORIES = 4;
/** Segments in the budget meter. */
const SEGMENTS = 24;

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const money = (value: number) => formatMoney(value, undefined, 0);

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

/** Every expense widget's props, from loadMonthSpend. */
export function buildExpenseWidgets(spend: MonthSpend) {
  const total = sum(spend.thisMonth);
  const month = monthName();
  // A usual month: the last 3 averaged (their totals, and day by day their running totals).
  const average = spend.previous.length ? sum(spend.previous.map(sum)) / spend.previous.length : 0;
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
          : `${formatCompactMoney(Math.abs(paceChange))} ${paceChange > 0 ? 'over' : 'under'} usual`,
    totalCompactLabel: formatCompactMoney(total),
    totalLabel: money(total),
    usualLabel: usualSoFar > 0 ? `Usually ${formatCompactMoney(usualSoFar)} by now` : '',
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
    slices: slices.map((slice) => ({
      ...slice,
      amountLabel: formatCompactMoney(slice.amount),
      shareLabel: total > 0 ? `${Math.round((slice.amount / total) * 100)}%` : '',
    })),
    totalCompactLabel: formatCompactMoney(total),
  };

  // Daily: a bar per day of the month, today highlighted, the rest of the month as stubs.
  const peak = Math.max(...spend.thisMonth, 1);
  const todaySpend = spend.thisMonth[spend.day - 1] || 0;
  const biggest = spend.thisMonth.reduce((best, value, index) => (value > spend.thisMonth[best] ? index : best), 0);
  const daily: DailyWidgetProps = {
    // Square root, so one big day does not flatten the rest.
    bars: Array.from({ length: spend.daysInMonth }, (_, i) => (i < spend.day ? Math.sqrt(spend.thisMonth[i] / peak) : -1)),
    biggestLabel:
      total > 0 ? `Biggest: ${biggest + 1} ${month.slice(0, 3)} · ${formatCompactMoney(spend.thisMonth[biggest])}` : '',
    dayIndex: spend.day - 1,
    averageLabel: `Average ${formatCompactMoney(total / spend.day)} a day`,
    monthLabel: month,
    todayLabel: `Today ${formatCompactMoney(todaySpend)}`,
    totalCompactLabel: formatCompactMoney(total),
    totalLabel: money(total),
  };

  // Budget: the month against the average of the last 3 full months.
  const target = average;
  const daysLeft = spend.daysInMonth - spend.day;
  const left = target - total;
  const budget: BudgetWidgetProps = {
    filled: target > 0 ? Math.min(SEGMENTS, Math.round((total / target) * SEGMENTS)) : 0,
    hasTarget: target > 0,
    leftLabel:
      target <= 0
        ? 'Needs 3 months of history'
        : left >= 0
          ? `${formatCompactMoney(left)} left`
          : `${formatCompactMoney(-left)} over`,
    over: target > 0 && total > target,
    // Where an even spread would put you today.
    paceSegment: Math.min(SEGMENTS - 1, Math.floor((spend.day / spend.daysInMonth) * SEGMENTS)),
    perDayLabel:
      target > 0 && left > 0 && daysLeft > 0 ? `${formatCompactMoney(left / daysLeft)} a day for ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}` : '',
    segments: SEGMENTS,
    targetLabel: `of ${money(target)}`,
    targetNote: 'Your 3-month average',
    totalCompactLabel: formatCompactMoney(total),
    totalLabel: money(total),
  };

  return { pace, categories, daily, budget };
}
