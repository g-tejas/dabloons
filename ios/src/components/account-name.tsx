import * as Haptics from 'expo-haptics';
import { createContext, type ReactNode, useCallback, useContext, useState } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';

import { AppColors } from '@/constants/theme';
import { postingValue } from '@/lib/ledger';
import type { Transaction } from '@/lib/types';
import { useSettings } from '@/lib/settings';

/** Set inside a row whose tap is its own: whether its names show as the ledger writes them. */
const LedgerScope = createContext<boolean | null>(null);

/**
 * An account's display name (settings `names`, where an emoji goes at the
 * start), else its exact ledger name with the parent dimmed (`expenses:` +
 * `food`). A tap switches it to the full ledger name (`expenses:food`) and
 * back; inside `HoldForLedgerNames` the row's touch and hold does that
 * instead, so its tap stays the row's. It is a Text, so it can sit inside
 * other text; `color` is the name's colour, `faint` the parent's. `from` (a
 * parent account) leaves that prefix out, for rows nested under it.
 * `emoji={false}` leaves the name's emoji off, where it is drawn on its own.
 */
export function AccountName({
  account,
  color,
  faint = AppColors.textTertiary,
  from,
  emoji = true,
  numberOfLines,
  selectable,
  style,
}: {
  account: string;
  color?: string;
  faint?: string;
  from?: string;
  emoji?: boolean;
  numberOfLines?: number;
  selectable?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const settings = useSettings();
  const scope = useContext(LedgerScope);
  const [own, setOwn] = useState(false);
  const display = settings.names[account];
  const short = from && account.startsWith(`${from}:`) ? account.slice(from.length + 1) : account;
  // Only a name that differs from the full ledger name has anything to switch to.
  const switchable = Boolean(display) || short !== account;
  const ledger = switchable && (scope ?? own);
  const onPress =
    switchable && scope === null
      ? () => {
          void Haptics.selectionAsync();
          setOwn((value) => !value);
        }
      : undefined;
  const textStyle = [color ? { color } : null, style];
  if (display && !ledger) {
    return (
      <Text numberOfLines={numberOfLines} onPress={onPress} selectable={selectable} style={textStyle}>
        {emoji ? display : splitEmoji(display).rest}
      </Text>
    );
  }
  const name = ledger ? account : short;
  const cut = name.lastIndexOf(':') + 1;
  return (
    <Text numberOfLines={numberOfLines} onPress={onPress} selectable={selectable} style={textStyle}>
      {cut ? <Text style={{ color: faint }}>{name.slice(0, cut)}</Text> : null}
      {name.slice(cut)}
    </Text>
  );
}

/**
 * For a row whose tap does something else (opens, expands, selects): its
 * account names stop taking taps, and the row's touch and hold (`flip`, for
 * its onLongPress) switches them all to ledger names and back.
 */
export function HoldForLedgerNames({ children }: { children: (flip: () => void) => ReactNode }) {
  const [ledger, setLedger] = useState(false);
  const flip = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setLedger((value) => !value);
  }, []);
  return <LedgerScope.Provider value={ledger}>{children(flip)}</LedgerScope.Provider>;
}

/** A display name's leading emoji and the rest: `🍔 Food` → `🍔`, `Food`; `Food` → ``, `Food`. */
export function splitEmoji(name: string): { emoji: string; rest: string } {
  const space = name.indexOf(' ');
  const first = space > 0 ? name.slice(0, space) : '';
  const code = first.codePointAt(0) ?? 0;
  // Symbols and pictographs (not letters of any script): arrows to dingbats, the emoji planes, ©, ®, ™.
  const pictograph = (code >= 0x2190 && code <= 0x2bff) || (code >= 0x1f000 && code <= 0x1faff) || [0xa9, 0xae, 0x2122].includes(code);
  return pictograph && !/[A-Za-z0-9]/.test(first) ? { emoji: first, rest: name.slice(space + 1).trim() } : { emoji: '', rest: name };
}

/** Where a transaction's money went: `from → to`, or its first account. */
export function AccountRoute({ transaction, color, faint }: { transaction: Transaction; color?: string; faint?: string }) {
  const from = transaction.postings.find((posting) => postingValue(posting) < 0)?.account;
  const to = transaction.postings.find((posting) => postingValue(posting) > 0)?.account;
  if (!from || !to) {
    const only = transaction.postings[0]?.account;
    return only ? <AccountName account={only} color={color} faint={faint} /> : null;
  }
  return (
    <Text>
      <AccountName account={from} color={color} faint={faint} />
      <Text style={{ color: faint }}> → </Text>
      <AccountName account={to} color={color} faint={faint} />
    </Text>
  );
}
