import { StyleSheet, Text, View } from 'react-native';

import { AppColors as C, Numerals } from '@/constants/theme';
import type { Budget } from '@/lib/ledger-db';
import { useMoney } from '@/lib/privacy';
import { homeCurrency } from '@/lib/settings';
import { addDays } from '@/lib/spend-tree';

import { card } from './ui';

const dateLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export function BudgetCard({ budget, projection }: { budget: Budget; projection?: number }) {
  const cash = useMoney();
  const money = (value: number) => cash.money(value, homeCurrency(), 0);
  const { amount, spent, days, elapsed, start, end, monthly } = budget;
  if (!elapsed) {
    return (
      <View style={[s.card, s.row]}>
        <Text style={s.label}>Budget starts {dateLabel(start)}</Text>
        <Text style={s.value}>{money(amount)}</Text>
      </View>
    );
  }
  const remaining = amount - spent;
  const fraction = Math.max(0, spent / amount);
  const tint = spent > amount * elapsed / days ? C.danger : C.positive;
  const label = monthly ? 'Budget' : `${dateLabel(start)} – ${dateLabel(addDays(end, -1))}`;
  const projected = projection ?? spent * days / elapsed;
  const metrics = [
    [remaining < 0 ? 'Over budget' : 'Remaining', Math.abs(remaining), remaining < 0],
    ['Per day', Math.floor(Math.max(0, remaining) / (days - elapsed + 1)), false],
    ['Projected', projected, projected > amount],
  ] as const;
  return (
    <View style={s.card}>
      <View style={s.row}>
        <Text adjustsFontSizeToFit numberOfLines={1} style={s.title}>{label} · {money(amount)}</Text>
        <Text style={[s.label, { color: tint }]}>{Math.round(fraction * 100)}% used</Text>
      </View>
      <View style={s.track}>
        <View style={[s.fill, { width: `${Math.min(1, fraction) * 100}%`, backgroundColor: tint }]} />
      </View>
      <View style={s.row}>
        {metrics.map(([name, value, over]) => (
          <View key={name} style={s.stat}>
            <Text adjustsFontSizeToFit numberOfLines={1} style={s.label}>{name}</Text>
            <Text adjustsFontSizeToFit numberOfLines={1} style={[s.value, over && s.over]}>{money(value)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { ...card, padding: 16, gap: 13, marginTop: 18 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  title: { flexShrink: 1, color: C.text, fontWeight: '600', fontSize: 15, ...Numerals },
  track: { backgroundColor: C.surfaceSelected, height: 5, borderRadius: 3 },
  fill: { height: 5, borderRadius: 3 },
  stat: { flex: 1, gap: 4 },
  label: { color: C.textSecondary, fontWeight: '500', fontSize: 13 },
  value: { color: C.text, ...Numerals, fontWeight: '600', fontSize: 19, letterSpacing: -0.4 },
  over: { color: C.danger },
});
