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
export function buildExpenseWidgets(spend: MonthSpend, updatedLabel: string) {
  const total = sum(spend.thisMonth);
  const lastMonthTotal = sum(spend.lastMonth);
  const month = monthName();
  const lastMonthName = monthName(-1);

  // Pace: this month's running total against last month's, day by day.
  const now = cumulative(spend.thisMonth);
  const lastRaw = cumulative(spend.lastMonth);
  const last = Array.from({ length: spend.daysInMonth }, (_, i) => lastRaw[Math.min(i, lastRaw.length - 1)] || 0);
  const lastSoFar = last[spend.day - 1] || 0;
  const scale = Math.max(total, last.at(-1) || 0, 1);
  const paceChange = total - lastSoFar;
  const paceDirection = Math.abs(paceChange) < 0.5 ? 'flat' : paceChange > 0 ? 'up' : 'down';
  const pace: ExpensesWidgetProps = {
    current: now.map((value) => value / scale),
    ghost: last.map((value) => value / scale),
    lastMonthLabel: `${lastMonthName} ${money(lastMonthTotal)}`,
    monthLabel: `${month} so far`,
    paceDirection,
    paceLabel:
      lastSoFar <= 0 && total <= 0
        ? 'Nothing spent yet'
        : paceDirection === 'flat'
          ? `Same as ${lastMonthName}`
          : `${formatCompactMoney(Math.abs(paceChange))} ${paceChange > 0 ? 'over' : 'under'} ${lastMonthName}`,
    totalCompactLabel: formatCompactMoney(total),
    totalLabel: money(total),
    updatedLabel,
  };

  // Categories: the largest ones this month, the rest as "other".
  const head = spend.categories.slice(0, TOP_CATEGORIES);
  const rest = sum(spend.categories.slice(TOP_CATEGORIES).map((category) => category.amount));
  const slices = [
    ...head.map((category, index) => ({
      name: category.name.charAt(0).toUpperCase() + category.name.slice(1),
      amount: category.amount,
      color: CATEGORY_COLORS[index % CATEGORY_COLORS.length],
    })),
    ...(rest > 0 ? [{ name: 'Other', amount: rest, color: OTHER_COLOR }] : []),
  ];
  const categories: CategoriesWidgetProps = {
    monthLabel: `${month} so far`,
    slices: slices.map((slice) => ({
      ...slice,
      amountLabel: formatCompactMoney(slice.amount),
      shareLabel: total > 0 ? `${Math.round((slice.amount / total) * 100)}%` : '',
    })),
    totalCompactLabel: formatCompactMoney(total),
    updatedLabel,
  };

  // Daily: a bar per day of the month, today highlighted, the rest of the month as stubs.
  const peak = Math.max(...spend.thisMonth, 1);
  const todaySpend = spend.thisMonth[spend.day - 1] || 0;
  const biggest = spend.thisMonth.reduce((best, value, index) => (value > spend.thisMonth[best] ? index : best), 0);
  const daily: DailyWidgetProps = {
    bars: Array.from({ length: spend.daysInMonth }, (_, i) => (i < spend.day ? spend.thisMonth[i] / peak : -1)),
    biggestLabel:
      total > 0 ? `Biggest: ${biggest + 1} ${month.slice(0, 3)} · ${formatCompactMoney(spend.thisMonth[biggest])}` : '',
    dayIndex: spend.day - 1,
    averageLabel: `${formatCompactMoney(total / spend.day)}/day`,
    monthLabel: `${month} so far`,
    todayLabel: `Today ${formatCompactMoney(todaySpend)}`,
    totalCompactLabel: formatCompactMoney(total),
    totalLabel: money(total),
    updatedLabel,
  };

  // Budget: the month against the average of the last 3 full months.
  const target = spend.average;
  const daysLeft = spend.daysInMonth - spend.day;
  const left = target - total;
  const budget: BudgetWidgetProps = {
    filled: target > 0 ? Math.min(SEGMENTS, Math.round((total / target) * SEGMENTS)) : 0,
    hasTarget: target > 0,
    leftLabel:
      target <= 0
        ? 'Needs 3 months of history'
        : left >= 0
          ? `${formatCompactMoney(left)} left · ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`
          : `${formatCompactMoney(-left)} over`,
    over: target > 0 && total > target,
    // Where an even spread would put you today.
    paceSegment: Math.min(SEGMENTS - 1, Math.floor((spend.day / spend.daysInMonth) * SEGMENTS)),
    perDayLabel:
      target > 0 && left > 0 && daysLeft > 0 ? `${formatCompactMoney(left / daysLeft)}/day to stay on track` : '',
    segments: SEGMENTS,
    targetLabel: `of ${money(target)}`,
    targetNote: '3-month average',
    totalCompactLabel: formatCompactMoney(total),
    totalLabel: money(total),
    updatedLabel,
  };

  return { pace, categories, daily, budget };
}
