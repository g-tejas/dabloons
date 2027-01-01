import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { AccountName } from '@/components/account-name';
import { AppColors, Numerals } from '@/constants/theme';
import { formatMoney, formatQuantity } from '@/lib/format';
import type { Transaction } from '@/lib/types';
import { homeCurrency } from '@/lib/settings';

/**
 * Everything about one transaction: payee and note, amount, status, tags,
 * postings with exact account names, comment and where it is written. Used
 * by the Transactions entry level (on its heat colour) and the review cards
 * (on the card surface). `ink` is the text colour on `background`.
 */
export function TransactionDetail({
  transaction,
  ink,
  background,
  receipt = false,
}: {
  transaction: Transaction;
  ink: string;
  background: string;
  receipt?: boolean;
}) {
  const color = background;
  const soft = withAlpha(ink, 0.7);
  const faint = receipt ? AppColors.paperMuted : withAlpha(ink, 0.5);
  const panel = { backgroundColor: withAlpha(ink, 0.07), borderColor: withAlpha(ink, 0.12) };
  const amount = transaction.amount;
  const tags = Object.entries(transaction.tags);
  const comment = transaction.comment.trim();
  const status = transaction.mark === '!' ? 'Pending review' : transaction.mark === '*' ? 'Cleared' : null;
  return (
    <View>
    {/* The note leads; the payee (as the bank shows it) goes under it. */}
    <Text selectable style={[styles.entryPayee, { color: ink }]}>
      {transaction.memo || transaction.payee}
    </Text>
    {transaction.memo ? (
      <Text selectable style={[styles.entryMemo, { color: soft }]}>
        {transaction.payee}
      </Text>
    ) : null}

    <Text style={[styles.entryAmount, { color: ink }]}>{formatMoney(amount, homeCurrency())}</Text>

    {status || tags.length ? (
      <View style={styles.entryPills}>
        {status ? (
          <View style={[styles.entryPill, { backgroundColor: ink }]}>
            <Ionicons
              color={color}
              name={transaction.mark === '!' ? 'hourglass-outline' : 'checkmark-circle'}
              size={13}
            />
            <Text style={[styles.entryPillValue, { color }]}>{status}</Text>
          </View>
        ) : null}
        {tags.map(([name, value]) => (
          <TagPill ink={ink} key={name} name={name} value={value} />
        ))}
      </View>
    ) : null}

    {receipt ? (
      <View style={styles.perforation} pointerEvents="none" accessible={false}>
        <View style={styles.notch} />
        <View style={styles.ruleClip}><View style={styles.rule} /></View>
        <View style={styles.notch} />
      </View>
    ) : null}
    <Text style={[styles.entrySectionLabel, receipt && styles.receiptLabel, { color: faint }]}>POSTINGS</Text>
    <View style={[styles.entryPanel, panel]}>
      {transaction.postings.map((posting, index) => {
        const written = posting.amountText || formatQuantity(posting.quantity, posting.commodity, true);
        const converted =
          posting.commodity && posting.commodity !== homeCurrency() && typeof posting.value === 'number'
            ? `≈ ${formatMoney(posting.value, homeCurrency())}`
            : null;
        const note = posting.comment?.trim();
        return (
          <View
            key={`${posting.account}-${index}`}
            style={[
              styles.entryPosting,
              index > 0 && { borderTopColor: withAlpha(ink, 0.12), borderTopWidth: StyleSheet.hairlineWidth },
            ]}>
            <View style={styles.entryPostingMain}>
              <AccountName
                account={posting.account}
                color={ink}
                faint={faint}
                selectable
                style={styles.entryPostingAccount}
              />
              <View style={styles.entryPostingAmounts}>
                {written ? (
                  <Text selectable style={[styles.entryPostingAmount, { color: ink }]}>
                    {written}
                  </Text>
                ) : (
                  <Text style={[styles.entryPostingAmount, { color: faint }]}>inferred</Text>
                )}
                {converted ? <Text style={[styles.entryPostingExtra, { color: soft }]}>{converted}</Text> : null}
                {posting.assertion ? (
                  <Text style={[styles.entryPostingExtra, { color: soft }]}>{posting.assertion}</Text>
                ) : null}
              </View>
            </View>
            {note ? (
              <Text selectable style={[styles.entryPostingComment, { color: soft }]}>
                {note}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>

    {comment ? (
      <>
        <Text style={[styles.entrySectionLabel, { color: faint }]}>COMMENT</Text>
        <View style={[styles.entryPanel, styles.entryCommentPanel, panel]}>
          <Text selectable style={[styles.entryComment, { color: ink }]}>
            {comment}
          </Text>
        </View>
      </>
    ) : null}

    <Text selectable style={[styles.entryFooter, { color: faint }]}>
      {formatAccessibleDate(transaction.date)}
      {!receipt && `\n${transaction.source}`}
    </Text>
    </View>
  );
}

const TAG_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = { travel: 'airplane' };

/** One hledger tag (as hledger parsed it): name and value. */
function TagPill({ ink, name, value }: { ink: string; name: string; value: string }) {
  return (
    <View
      style={[
        styles.entryPill,
        { backgroundColor: withAlpha(ink, 0.1), borderColor: withAlpha(ink, 0.18), borderWidth: StyleSheet.hairlineWidth },
      ]}>
      <Ionicons color={withAlpha(ink, 0.75)} name={TAG_ICONS[name] ?? 'pricetag-outline'} size={13} />
      <Text style={[styles.entryPillName, { color: withAlpha(ink, 0.65) }]}>{name}</Text>
      {value ? (
        <Text numberOfLines={1} style={[styles.entryPillValue, { color: ink }]}>
          {value}
        </Text>
      ) : null}
    </View>
  );
}

function formatAccessibleDate(date: string) {
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'long',
    weekday: 'long',
    year: 'numeric',
  }).format(new Date(`${date}T12:00:00`));
}

function withAlpha(hex: string, alpha: number) {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

const styles = StyleSheet.create({
  // Centre the cutouts on the edges of the padded swipe card. Clip a full
  // dashed border to one edge (iOS doesn't dash single-sided borders).
  perforation: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: -35, marginTop: 6 },
  notch: { width: 26, height: 26, borderRadius: 13, backgroundColor: AppColors.background },
  ruleClip: { flex: 1, height: 1, overflow: 'hidden' },
  rule: { height: 6, borderStyle: 'dashed', borderWidth: 1, borderColor: '#BCA98E' },
  receiptLabel: { marginTop: 2 },
  entryAmount: {
    fontSize: 52,
    ...Numerals,
    fontWeight: '700',
    letterSpacing: -1.2,
    marginTop: 20,
  },
  entryComment: { fontSize: 15, lineHeight: 22 },
  entryCommentPanel: { paddingVertical: 14 },
  entryFooter: { fontSize: 12, ...Numerals, lineHeight: 18, marginTop: 28, textAlign: 'center' },
  entryMemo: { fontSize: 19, fontWeight: '500', lineHeight: 25, marginTop: 4 },
  entryPanel: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14 },
  entryPayee: { fontSize: 30, fontWeight: '700', letterSpacing: -0.4, lineHeight: 36 },
  entryPill: {
    alignItems: 'center',
    borderRadius: 999,
    flexDirection: 'row',
    gap: 5,
    maxWidth: '100%',
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  entryPillName: { fontSize: 13, fontWeight: '500' },
  entryPillValue: { flexShrink: 1, fontSize: 13, fontWeight: '600' },
  entryPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 },
  entryPosting: { paddingVertical: 12 },
  entryPostingAccount: { flex: 1, fontSize: 15, fontWeight: '600', lineHeight: 20 },
  entryPostingAmount: { fontSize: 15, ...Numerals, fontWeight: '600', textAlign: 'right' },
  entryPostingAmounts: { alignItems: 'flex-end', flexShrink: 0, gap: 2, maxWidth: '50%' },
  entryPostingComment: { fontSize: 13, lineHeight: 18, marginTop: 6 },
  entryPostingExtra: { fontSize: 12, ...Numerals, textAlign: 'right' },
  entryPostingMain: { alignItems: 'flex-start', flexDirection: 'row', gap: 12 },
  entrySectionLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8, marginTop: 28 },
});
