import type { Transaction } from '@/lib/types';
import { homeCurrency } from '@/lib/settings';

export function formatDate(value: string, includeYear = true) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: includeYear ? 'numeric' : undefined,
  }).format(date);
}

export function formatDateTime(value: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function formatQuantity(quantity: string, commodity: string, showSign = false) {
  const value = Number(quantity);
  if (!Number.isFinite(value)) return `${quantity} ${commodity}`;
  const sign = showSign && value > 0 ? '+' : '';
  return `${sign}${new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 8,
  }).format(value)} ${commodity}`;
}

export function transactionAmount(transaction: Transaction) {
  return (
    transaction.postings.find(
      (posting) =>
        posting.account.toLowerCase().startsWith('assets:') ||
        posting.account.toLowerCase().startsWith('liabilities:'),
    ) || transaction.postings[0]
  );
}

export function today() {
  const date = new Date();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

export function normalizedAmount(value: string) {
  const amount = Math.abs(Number(value));
  if (!Number.isFinite(amount) || amount === 0) return null;
  return amount.toFixed(2);
}

// Currencies written as a prefix symbol: these, and any short symbol (S$, €, £, A$).
const PREFIX_SYMBOLS: Record<string, string> = { USD: '$', SGD: 'S$' };
const prefixSymbol = (commodity: string) =>
  PREFIX_SYMBOLS[commodity] ?? (commodity.length <= 3 && /[^A-Za-z0-9]/.test(commodity) ? commodity : undefined);

/** `value` in `commodity`, by default the home currency (settings). */
export function formatMoney(value: number, commodity = homeCurrency(), maximumFractionDigits = 2) {
  if (!Number.isFinite(value)) return `0.00 ${commodity}`;
  const minimumFractionDigits = Math.min(2, maximumFractionDigits);
  const symbol = prefixSymbol(commodity);
  if (symbol) {
    const sign = value < 0 ? '-' : '';
    return `${sign}${symbol}${new Intl.NumberFormat(undefined, {
      maximumFractionDigits,
      minimumFractionDigits,
    }).format(Math.abs(value))}`;
  }
  if (/^[A-Z]{3}$/.test(commodity)) {
    return new Intl.NumberFormat(undefined, {
      currency: commodity,
      currencyDisplay: 'narrowSymbol',
      maximumFractionDigits,
      minimumFractionDigits,
      style: 'currency',
    }).format(value);
  }
  return `${new Intl.NumberFormat(undefined, {
    maximumFractionDigits,
    minimumFractionDigits,
  }).format(value)} ${commodity}`;
}

export function formatCompactMoney(value: number, commodity = homeCurrency()) {
  const symbol = prefixSymbol(commodity);
  if (!Number.isFinite(value)) return symbol ? `${symbol}0` : `0 ${commodity}`;
  if (symbol) {
    const absolute = Math.abs(value);
    const scale =
      absolute >= 1_000_000_000_000
        ? { divisor: 1_000_000_000_000, suffix: 'T' }
        : absolute >= 1_000_000_000
          ? { divisor: 1_000_000_000, suffix: 'B' }
          : absolute >= 1_000_000
            ? { divisor: 1_000_000, suffix: 'M' }
            : absolute >= 1_000
              ? { divisor: 1_000, suffix: 'K' }
              : { divisor: 1, suffix: '' };
    const compactValue = new Intl.NumberFormat(undefined, {
      maximumFractionDigits: scale.divisor === 1 ? 0 : 1,
    }).format(absolute / scale.divisor);
    return `${value < 0 ? '-' : ''}${symbol}${compactValue}${scale.suffix}`;
  }
  if (/^[A-Z]{3}$/.test(commodity)) {
    return new Intl.NumberFormat(undefined, {
      compactDisplay: 'short',
      currency: commodity,
      currencyDisplay: 'narrowSymbol',
      maximumFractionDigits: 1,
      notation: 'compact',
      style: 'currency',
    }).format(value);
  }
  return `${new Intl.NumberFormat(undefined, {
    compactDisplay: 'short',
    maximumFractionDigits: 1,
    notation: 'compact',
  }).format(value)} ${commodity}`;
}
