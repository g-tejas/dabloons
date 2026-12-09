import { Text, type StyleProp, type TextStyle } from 'react-native';

import { AppColors } from '@/constants/theme';
import { postingValue } from '@/lib/ledger';
import type { Transaction } from '@/lib/types';
import { useSettings } from '@/lib/settings';


/**
 * An account's display name (settings `names`), else its exact ledger name
 * with the parent dimmed (`expenses:` + `food`), with the account's emoji
 * (settings) in front. It is a Text, so it can sit
 * inside other text; `color` is the name's colour, `faint` the parent's.
 * `from` (a parent account) leaves that prefix out, for rows nested under it.
 */
export function AccountName({
  account,
  color,
  faint = AppColors.textTertiary,
  emoji = true,
  from,
  numberOfLines,
  selectable,
  style,
}: {
  account: string;
  color?: string;
  faint?: string;
  emoji?: boolean;
  from?: string;
  numberOfLines?: number;
  selectable?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const settings = useSettings();
  const icon = emoji ? settings.emoji[account.toLowerCase()] || undefined : undefined;
  const display = settings.names[account];
  if (display) {
    return (
      <Text numberOfLines={numberOfLines} selectable={selectable} style={[color ? { color } : null, style]}>
        {icon ? `${icon} ` : ''}
        {display}
      </Text>
    );
  }
  const name = from && account.startsWith(`${from}:`) ? account.slice(from.length + 1) : account;
  const cut = name.lastIndexOf(':') + 1;
  return (
    <Text numberOfLines={numberOfLines} selectable={selectable} style={[color ? { color } : null, style]}>
      {icon ? `${icon} ` : ''}
      {cut ? <Text style={{ color: faint }}>{name.slice(0, cut)}</Text> : null}
      {name.slice(cut)}
    </Text>
  );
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
