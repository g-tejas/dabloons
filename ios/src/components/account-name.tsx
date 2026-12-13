import { Text, type StyleProp, type TextStyle } from 'react-native';

import { AppColors } from '@/constants/theme';
import { postingValue } from '@/lib/ledger';
import type { Transaction } from '@/lib/types';
import { useSettings } from '@/lib/settings';


/**
 * An account's display name (settings `names`, where an emoji goes at the
 * start), else its exact ledger name with the parent dimmed (`expenses:` +
 * `food`). It is a Text, so it can sit inside other text; `color` is the
 * name's colour, `faint` the parent's. `from` (a parent account) leaves that
 * prefix out, for rows nested under it.
 */
export function AccountName({
  account,
  color,
  faint = AppColors.textTertiary,
  from,
  numberOfLines,
  selectable,
  style,
}: {
  account: string;
  color?: string;
  faint?: string;
  from?: string;
  numberOfLines?: number;
  selectable?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const settings = useSettings();
  const display = settings.names[account];
  if (display) {
    return (
      <Text numberOfLines={numberOfLines} selectable={selectable} style={[color ? { color } : null, style]}>
        {display}
      </Text>
    );
  }
  const name = from && account.startsWith(`${from}:`) ? account.slice(from.length + 1) : account;
  const cut = name.lastIndexOf(':') + 1;
  return (
    <Text numberOfLines={numberOfLines} selectable={selectable} style={[color ? { color } : null, style]}>
      {cut ? <Text style={{ color: faint }}>{name.slice(0, cut)}</Text> : null}
      {name.slice(cut)}
    </Text>
  );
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
