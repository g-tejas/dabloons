import Ionicons from '@expo/vector-icons/Ionicons';
import { Canvas, Group } from '@shopify/react-native-skia';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { AccountName } from '@/components/account-name';
import { CoinMarker } from '@/components/finance/coin-marker';
import { TransactionDetail } from '@/components/transaction-detail';
import { AppColors, Numerals } from '@/constants/theme';
import { formatDate } from '@/lib/format';
import { daysBetween } from '@/lib/subscriptions';
import type { ReviewBalance, Transaction } from '@/lib/types';

const receipt = { background: AppColors.paper, ink: AppColors.paperInk, muted: AppColors.paperMuted, rule: '#211B2033' };
const petrol = { background: AppColors.petrol, ink: AppColors.paper, muted: AppColors.petrolMuted, rule: '#FFFFFF30' };

const rawInset = 12;
const gutterGap = 6;
const tracking = -0.35;

// TX-02 advances 0.6 em. Fit the common 51-column posting plus a three-digit
// gutter, independent of the entry. iOS still scales both fonts for Dynamic Type.
function rawFontSize(cardWidth: number) {
  const available = cardWidth - 2 * (rawInset + gutterGap) - StyleSheet.hairlineWidth;
  for (let size = 13; size > 10.5; size -= 0.5) {
    const line = 51 * (size * 0.6 + tracking);
    const numbers = 3 * ((size - 1) * 0.6 + tracking);
    if (line + numbers <= available) return size;
  }
  return 10.5;
}

/** The action stays outside both scroll areas, including on short phones and long entries. */
export function ReviewCard({ transaction }: { transaction: Transaction }) {
  const [expanded, setExpanded] = useState(false);
  const [fontSize, setFontSize] = useState(11);
  const lineHeight = Math.round(fontSize * 1.65);
  const { raw, balances } = transaction.review ?? {};
  const colors = balances?.length ? petrol : receipt;
  const rule = { borderTopColor: colors.rule };
  const code = { color: colors.ink, fontSize, lineHeight };
  const number = { color: colors.muted, borderRightColor: colors.rule, fontSize: Math.max(10, fontSize - 1), lineHeight };
  const start = Number(transaction.source.slice(transaction.source.lastIndexOf(':') + 1));
  const lines = expanded && raw ? raw.split('\n') : [];
  const digits = String(start + lines.length - 1).length;

  return (
    <View style={styles.card} onLayout={({ nativeEvent }) => setFontSize(rawFontSize(nativeEvent.layout.width))}>
      <ScrollView style={styles.body} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {balances?.length ? (
          <View testID="balance-assertion">
            <View style={styles.heading}>
              <View style={styles.equals} accessibilityElementsHidden>
                <Ionicons name="reorder-two" size={16} color={petrol.background} />
              </View>
              <Text style={styles.kind}>
                {balances.length === 1 ? 'Balance assertion' : `${balances.length} balance assertions`}
              </Text>
            </View>
            {balances.map((balance, index) => (
              <View key={index} style={index > 0 && [styles.nextBalance, rule]}>
                <BalanceTimeline balance={balance} />
              </View>
            ))}
          </View>
        ) : (
          <TransactionDetail receipt background={receipt.background} ink={receipt.ink} transaction={transaction} />
        )}
      </ScrollView>

      {lines.length > 0 ? (
        <ScrollView
          testID="review-raw-entry"
          style={[styles.raw, rule]}
          contentContainerStyle={styles.lines}>
          {lines.map((line, index) => (
            <View key={index} style={styles.line}>
              <Text style={[styles.code, styles.number, number]}>
                {String(start + index).padStart(digits, '\u2007')}
              </Text>
              <Text selectable style={[styles.code, styles.text, code]}>{line}</Text>
            </View>
          ))}
        </ScrollView>
      ) : null}
      <View style={[styles.footer, rule]}>
        <Text selectable numberOfLines={2} ellipsizeMode="middle" style={[styles.source, { color: colors.muted }]}>
          {transaction.source}
        </Text>
        {raw ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Raw journal entry"
            accessibilityState={{ expanded }}
            testID="review-raw-toggle"
            onPress={() => setExpanded((open) => !open)}
            style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}>
            <Text style={[styles.rawLabel, { color: colors.ink }]}>Raw</Text>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.ink} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function BalanceTimeline({ balance }: { balance: ReviewBalance }) {
  const { account, amount, date, previous } = balance;
  const days = previous ? daysBetween(previous.date, date) : 0;
  return (
    <View>
      <AccountName account={account} color={petrol.ink} faint={petrol.muted} style={styles.account} />
      <View style={styles.timeline}>
        {previous ? (
          <View style={styles.previous}>
            <View style={styles.rail} />
            <View style={styles.dot} />
            <Text style={styles.date}>{formatDate(previous.date)}</Text>
            <Text adjustsFontSizeToFit numberOfLines={1} style={styles.priorAmount}>{previous.amount}</Text>
          </View>
        ) : null}
        <View style={styles.point}>
          <Canvas style={styles.coin} pointerEvents="none">
            <Group transform={[{ scale: 4 / 3 }]}>
              <CoinMarker x={9} y={9} />
            </Group>
          </Canvas>
          <Text style={[styles.date, styles.currentDate]}>{formatDate(date)}</Text>
          <Text adjustsFontSizeToFit numberOfLines={1} style={styles.amount}>{amount}</Text>
          {previous ? (
            <Text style={styles.period}>
              <Text style={styles.change}>{previous.change}</Text>
              {days === 0 ? ' since the last assertion' : ` over ${days} ${days === 1 ? 'day' : 'days'}`}
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, paddingBottom: 14 },
  body: { flex: 1 },
  content: { padding: 22 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 5 },
  equals: { backgroundColor: petrol.muted, borderRadius: 10, width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  kind: { color: petrol.muted, fontSize: 16, fontWeight: '600', flexShrink: 1 },
  nextBalance: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 28, paddingTop: 8 },
  account: { fontSize: 36, letterSpacing: -1.4, fontWeight: '700', marginTop: 14 },
  timeline: { marginTop: 60 },
  previous: { paddingLeft: 36, paddingBottom: 52 },
  rail: { position: 'absolute', left: 11, width: 1.5, top: 12, bottom: -12, backgroundColor: AppColors.petrolLine },
  dot: { position: 'absolute', top: 4, left: 4, width: 16, height: 16, borderRadius: 8, backgroundColor: petrol.background, borderColor: petrol.muted, borderWidth: 2 },
  point: { paddingLeft: 36 },
  coin: { position: 'absolute', width: 24, height: 24, top: 0, left: 0, borderRadius: 12, overflow: 'hidden' },
  date: { ...Numerals, color: petrol.muted, fontSize: 17, lineHeight: 24, fontWeight: '500', letterSpacing: -0.6 },
  currentDate: { color: AppColors.coin },
  priorAmount: { ...Numerals, color: petrol.muted, fontSize: 29, fontWeight: '500', letterSpacing: -1.3, marginTop: 7 },
  amount: { ...Numerals, color: petrol.ink, fontSize: 49, fontWeight: '700', letterSpacing: -2.5, marginTop: 7 },
  period: { color: petrol.muted, fontSize: 17, marginTop: 13 },
  change: { ...Numerals, color: petrol.ink, fontWeight: '500', letterSpacing: -0.7 },
  raw: { maxHeight: '44%', flexGrow: 0, marginHorizontal: rawInset, borderTopWidth: StyleSheet.hairlineWidth },
  lines: { paddingVertical: 14 },
  line: { flexDirection: 'row', gap: gutterGap },
  code: { ...Numerals, fontFamily: Numerals.fontFamily ?? 'Menlo', letterSpacing: tracking },
  number: { borderRightWidth: StyleSheet.hairlineWidth, paddingRight: gutterGap, textAlign: 'right' },
  text: { flex: 1 },
  footer: { marginHorizontal: 22, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', minHeight: 60, gap: 12 },
  source: { ...Numerals, flex: 1, fontSize: 15, letterSpacing: -0.5 },
  toggle: { minHeight: 44, paddingLeft: 8, flexDirection: 'row', gap: 7, alignItems: 'center' },
  pressed: { opacity: 0.55 },
  rawLabel: { fontWeight: '600', fontSize: 17 },
});
