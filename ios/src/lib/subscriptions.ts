/**
 * Words and colours for the subscriptions screens: how often one charges
 * ("Monthly · 9th"), when the next charge is ("in 3 days"), its colour (the
 * app's series palette, by rank), and its price ("S$30.30/mo").
 */
import { formatMoney } from '@/lib/format';
import { hiddenMoney } from '@/lib/privacy';
import type { Subscription } from '@/lib/ledger-db';
import { homeCurrency } from '@/lib/settings';

/** The series palette (agent charts use the same order). */
export const SERIES = ['#E6E0D6', '#D2A56E', '#8FB69B', '#B7A2C8', '#E58A7A', '#7FA6C4'] as const;

export function seriesColor(index: number): string {
  return SERIES[index % SERIES.length]!;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parts(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return { y: y!, m: m!, d: d!, weekday: new Date(y!, m! - 1, d!).getDay() };
}

function ordinal(n: number) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

type Cadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'other';

export function cadence(subscription: Subscription): Cadence {
  const days = subscription.intervalDays ?? 0;
  if (Math.abs(days - 7) < 1) return 'weekly';
  if (Math.abs(days - 30.44) < 2) return 'monthly';
  if (Math.abs(days - 91.31) < 4) return 'quarterly';
  if (Math.abs(days - 365.25) < 8) return 'yearly';
  return 'other';
}

/** "Monthly · 9th", "Yearly · 28 Nov", "Weekly · Wed". */
export function cadenceLabel(subscription: Subscription): string {
  const anchor = subscription.nextDue ?? subscription.lastCharge ?? subscription.start;
  const kind = cadence(subscription);
  if (!anchor) return subscription.period;
  const { m, d, weekday } = parts(anchor);
  if (kind === 'monthly') return `Monthly · ${ordinal(d)}`;
  if (kind === 'yearly') return `Yearly · ${d} ${MONTHS[m - 1]}`;
  if (kind === 'weekly') return `Weekly · ${WEEKDAYS[weekday]}`;
  if (kind === 'quarterly') return `Quarterly · ${ordinal(d)}`;
  return `Every ${Math.round(subscription.intervalDays ?? 0)} days`;
}

/** Whole days from `from` to `to` (dates as YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** "Today", "Tomorrow", "in 5 days", "3 days late". */
export function dueLabel(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1) return `in ${days} days`;
  return days === -1 ? '1 day late' : `${-days} days late`;
}

/** "Wed 9 Dec". */
export function dayLabel(date: string): string {
  const { m, d, weekday } = parts(date);
  return `${WEEKDAYS[weekday]} ${d} ${MONTHS[m - 1]}`;
}

/** "Dec 2026". */
export function monthLabel(date: string): string {
  const { y, m } = parts(date);
  return `${MONTHS[m - 1]} ${y}`;
}

/** Whether its charges are in another currency, so the home-currency cost is the last charge's. */
export function isEstimate(subscription: Subscription): boolean {
  return Boolean(subscription.commodity && subscription.commodity !== homeCurrency());
}

/** What one charge costs in the home currency: the last one, else the expected amount. */
export function chargeValue(subscription: Subscription): number | null {
  return subscription.lastValue ?? (subscription.monthlyValue !== null && subscription.intervalDays ? (subscription.monthlyValue * subscription.intervalDays) / 30.4375 : null);
}

/** "S$30.30", with "~" when it is an estimate; `S$••••` when amounts are `hidden` (`useMoney`). */
export function money(value: number | null, estimate = false, hidden = false): string {
  if (value === null) return '—';
  if (hidden) return hiddenMoney();
  return `${estimate ? '~' : ''}${formatMoney(value)}`;
}
