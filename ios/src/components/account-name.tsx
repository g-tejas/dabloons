import { Text, type StyleProp, type TextStyle } from 'react-native';

import { AppColors } from '@/constants/theme';
import { postingValue } from '@/lib/ledger';
import type { Transaction } from '@/lib/types';

/**
 * Emoji for the accounts used most in this ledger, matched on the exact name.
 * Accounts not listed get none.
 */
const EMOJI: Record<string, string> = {
  'expenses:food': '🍔',
  'expenses:food:beverages': '🧋',
  'expenses:transport': '🚕',
  'expenses:subscriptions': '🔁',
  'expenses:shopping': '🛍️',
  'expenses:shopping:tech': '💻',
  'expenses:tech': '💻',
  'expenses:ai': '🤖',
  'expenses:entertainment': '🎬',
  'expenses:medical': '🩺',
  'expenses:grooming': '💈',
  'expenses:telco': '📱',
  'expenses:clothing': '👕',
  'expenses:travel': '✈️',
  'expenses:photography': '📷',
  'expenses:mom': '💐',
  'expenses:fees:brokerage': '🧾',
  'expenses:cashback': '🎁',
  'assets:maribank:cashback': '🎁',
  'revenues:salary': '💼',
  'revenues:interest': '🌱',
  'revenues:dividends': '📈',
  'liabilities:maribank:creditcard': '💳',
  'liabilities:uob:onecard': '💳',
  'liabilities:uob:ladysolitaire': '💳',
  'liabilities:grab:paylater': '💳',
  'liabilities:ocbc:loan': '🧾',
  'assets:uob': '🏦',
  'assets:uob:one': '🏦',
  'assets:uob:srs': '🧓',
  'assets:dbs': '🏦',
  'assets:ocbc:frank': '🏦',
  'assets:maribank': '🏦',
  'assets:maribank:debit': '🏦',
  'assets:chocolate': '🍫',
  'assets:prepaid': '⏳',
  'assets:cash': '💵',
  'assets:ibkr': '📊',
  'assets:ibkr:cash': '💵',
  'assets:ibkr:cash:sgd': '💵',
  'assets:ibkr:cash:usd': '💵',
  'assets:ibkr:vwra': '🌍',
  'assets:ibkr:qqqm': '💻',
  'assets:ibkr:spym': '🇺🇸',
  'assets:ibkr:eimi': '🌏',
  'assets:ledger:btc': '🪙',
  'assets:endowus': '📊',
  'assets:endowus:retirement': '🧓',
  'assets:endowus:house': '🏠',
  'assets:endowus:emergency': '🛟',
  'assets:cpf': '🏛️',
  'assets:cpf:ordinary': '🏠',
  'assets:cpf:special': '🧓',
  'assets:cpf:medisave': '🏥',
  'assets:receivables': '🤝',
};

export function accountEmoji(account: string): string | undefined {
  return EMOJI[account.toLowerCase()];
}

/**
 * An account's exact ledger name, the parent dimmed (`expenses:` + `food`),
 * with an emoji in front for common accounts. It is a Text, so it can sit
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
  const name = from && account.startsWith(`${from}:`) ? account.slice(from.length + 1) : account;
  const cut = name.lastIndexOf(':') + 1;
  const icon = emoji ? accountEmoji(account) : undefined;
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
