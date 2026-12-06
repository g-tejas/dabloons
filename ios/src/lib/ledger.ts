import { AppColors } from '@/constants/theme';
import type { BalanceView, LedgerAccount } from '@/lib/ledger-db';
import type { Posting } from '@/lib/types';
import { homeCurrency } from '@/lib/settings';

export type AccountOption = {
  /** Balance today in S$. */
  balance: number;
  color: string;
  commodity: string;
  /** Dashboard group (Cash & bank, Investments, Retirement, ...) for assets and liabilities. */
  group?: string | null;
  label: string;
  name: string;
};

export type LedgerPoint = {
  date: string;
  value: number;
};

export type BalanceSeriesView = BalanceView;

/** Accounts from the published ledger, balance-sheet first, with display metadata. */
export function toAccountOptions(accounts: LedgerAccount[]): AccountOption[] {
  return accounts
    .sort((left, right) => accountRank(left.account) - accountRank(right.account) || left.account.localeCompare(right.account))
    .map((account) => ({
      balance: account.balance,
      color: accountColor(account.account),
      commodity: homeCurrency(),
      group: account.grp,
      label: accountLabel(account.account),
      name: account.account,
    }));
}

/** A chart series; an empty one becomes a flat line at zero ending today. */
export function chartSeries(points: LedgerPoint[]): { points: LedgerPoint[]; preview: boolean } {
  if (points.length >= 2) return { points, preview: false };
  const today = new Date().toISOString().slice(0, 10);
  const value = points[0]?.value || 0;
  return { points: [{ date: previousDay(today), value }, { date: today, value }], preview: false };
}

/** A posting's S$ value; falls back to its quantity for unvalued amounts. */
export function postingValue(posting: Posting) {
  if (typeof posting.value === 'number') return posting.value;
  return finiteNumber(posting.quantity);
}

/** Income accounts are `revenues:` in this ledger (`income:` also accepted). */
export function isIncomeAccount(account: string) {
  const root = account.split(':')[0]?.toLowerCase();
  return root === 'revenues' || root === 'income';
}

export function accountLabel(account: string) {
  const segments = account.split(':').filter(Boolean);
  return segments.at(-1)?.replaceAll('-', ' ') || account;
}

export function accountTypeLabel(account: string) {
  const root = account.split(':')[0]?.toLowerCase();
  if (root === 'assets') return 'Asset';
  if (root === 'liabilities') return 'Credit';
  if (root === 'expenses') return 'Expense';
  if (root === 'income' || root === 'revenues') return 'Income';
  if (root === 'equity') return 'Equity';
  return 'Account';
}

export function accountColor(account: string) {
  const root = account.split(':')[0]?.toLowerCase();
  if (root === 'assets') return AppColors.accent;
  if (root === 'expenses') return AppColors.danger;
  if (root === 'income' || root === 'revenues') return AppColors.positive;
  if (root === 'liabilities') return AppColors.lavender;
  return AppColors.warning;
}

/** Investment and retirement accounts (the sync's dashboard groups). */
export function isInvestmentAccount(account: Pick<AccountOption, 'group'>) {
  return account.group === 'Investments' || account.group === 'Retirement';
}

function accountRank(account: string) {
  const root = account.split(':')[0]?.toLowerCase();
  return root === 'assets' ? 0 : root === 'liabilities' ? 1 : root === 'expenses' ? 2 : 3;
}

function finiteNumber(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function previousDay(value: string) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() - 1);
  return date.toISOString().slice(0, 10);
}
