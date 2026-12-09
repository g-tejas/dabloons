/**
 * The user's settings as the server applies them (server/src/settings.ts):
 * the home currency, the salary account, which asset accounts are
 * investments, retirement or receivables, and an emoji and a display name per account. They
 * arrive inside each downloaded ledger (meta `settings`), so they always
 * match the numbers on screen; the Preferences screen changes them through
 * PUT /v1/settings, and the server rebuilds the ledger with them.
 */
import { useSyncExternalStore } from 'react';

import type { LedgerMeta } from '@/lib/types';

export const GROUP_KEYS = ['investments', 'retirement', 'receivables'] as const;
export type GroupKey = (typeof GROUP_KEYS)[number];

export type Settings = {
  currency: string;
  salary: string;
  groups: Record<GroupKey, string[]>;
  emoji: Record<string, string>;
  names: Record<string, string>;
};

/** What a server from before settings existed means. */
const FALLBACK: Settings = {
  currency: 'S$',
  salary: 'revenues:salary',
  groups: { investments: [], retirement: [], receivables: ['assets:receivables'] },
  emoji: {},
  names: {},
};

let current: Settings = FALLBACK;
const listeners = new Set<() => void>();

/** Take the settings from a ledger's meta; called whenever a ledger is opened. */
export function applySettings(meta: LedgerMeta): Settings {
  try {
    const parsed = meta.settings ? (JSON.parse(meta.settings) as Partial<Settings>) : {};
    current = {
      currency: parsed.currency || meta.currency || FALLBACK.currency,
      salary: parsed.salary || FALLBACK.salary,
      groups: { ...FALLBACK.groups, ...parsed.groups },
      emoji: parsed.emoji ?? FALLBACK.emoji,
      names: parsed.names ?? FALLBACK.names,
    };
  } catch {
    current = { ...FALLBACK, currency: meta.currency || FALLBACK.currency };
  }
  for (const listener of listeners) listener();
  return current;
}

/** The settings, re-rendering the component when a new ledger brings new ones. */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, () => current);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function settings(): Settings {
  return current;
}

/** The home currency: every value in the ledger is in it (S$ unless changed). */
export function homeCurrency(): string {
  return current.currency;
}

export const GROUP_LABELS: Record<GroupKey, { title: string; detail: string; icon: string }> = {
  investments: { title: 'Investments', detail: 'Brokerage and fund accounts. Shown on the Investments page.', icon: 'trending-up' },
  retirement: { title: 'Retirement', detail: 'Pension and retirement accounts. Also on the Investments page.', icon: 'leaf' },
  receivables: { title: 'Receivables', detail: 'Money people owe you.', icon: 'people' },
};
