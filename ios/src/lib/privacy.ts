/**
 * The eye: hides amounts on the summary screens (Home, Accounts, Explore,
 * Subscriptions) and in the widgets, for opening the app with people around.
 * Percentages, chart shapes and itemised screens (Transactions, Review, AI)
 * stay as they are. Kept on this device across launches. Holding the eye
 * shows the amounts while it is held (a peek), without changing the setting.
 */
import Storage from 'expo-sqlite/kv-store';
import { useMemo, useSyncExternalStore } from 'react';

import { formatCompactMoney, formatMoney } from '@/lib/format';
import { homeCurrency } from '@/lib/settings';

const KEY = 'dabloons.hideAmounts';

let hidden = Storage.getItemSync(KEY) === '1';
let peeking = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const eyeListeners = new Set<() => void>();

/** Called when the setting changes (not on a peek): the widgets send themselves again. */
export function onEyeChange(listener: () => void) {
  eyeListeners.add(listener);
}

/** Called whenever the setting or a peek changes. */
export function subscribeAmounts(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The setting: whether the eye is closed. Widgets go by this; a peek doesn't change it. */
export function amountsHidden() {
  return hidden;
}

export function setAmountsHidden(next: boolean) {
  if (next === hidden) return;
  hidden = next;
  peeking = false;
  Storage.setItemSync(KEY, next ? '1' : '0');
  emit();
  eyeListeners.forEach((listener) => listener());
}

export function setPeeking(next: boolean) {
  if (next === peeking) return;
  peeking = next;
  emit();
}

/** Whether the eye is closed (the setting). */
export function useEyeClosed() {
  return useSyncExternalStore(subscribeAmounts, () => hidden);
}

/** Whether amounts are hidden right now: the eye is closed and not being held. */
export function useAmountsHidden() {
  return useSyncExternalStore(subscribeAmounts, () => hidden && !peeking);
}

/** A hidden amount: the currency with four dots, the same whatever the amount. */
export function hiddenMoney(commodity = homeCurrency()) {
  return formatMoney(0, commodity, 0).replace('0', '••••');
}

/** A change as a percentage of where it started: "+12%", for when the amount is hidden. */
export function percentChange(change: number, base: number) {
  if (!base) return '';
  const value = (change / Math.abs(base)) * 100;
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(Math.abs(value) < 10 ? 1 : 0)}%`;
}

/**
 * The money formatters of a summary screen: as `formatMoney` and
 * `formatCompactMoney`, but `S$••••` while amounts are hidden, and `spoken`
 * for VoiceOver ("amount hidden"). A new set when the eye changes, so
 * memoised output follows it.
 */
export function useMoney() {
  const isHidden = useAmountsHidden();
  return useMemo(
    () => ({
      hidden: isHidden,
      money: (value: number, commodity = homeCurrency(), digits = 2) => (isHidden ? hiddenMoney(commodity) : formatMoney(value, commodity, digits)),
      compact: (value: number, commodity = homeCurrency()) => (isHidden ? hiddenMoney(commodity) : formatCompactMoney(value, commodity)),
      spoken: (value: number, commodity = homeCurrency()) => (isHidden ? 'amount hidden' : formatMoney(value, commodity)),
    }),
    [isHidden],
  );
}
