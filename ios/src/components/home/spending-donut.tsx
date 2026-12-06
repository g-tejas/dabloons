import { Canvas, Path, Skia } from '@shopify/react-native-skia';
import { StyleSheet, Text, View } from 'react-native';

import { AccountName } from '@/components/account-name';
import { AppColors } from '@/constants/theme';
import { formatMoney } from '@/lib/format';
import { homeCurrency } from '@/lib/settings';

const SIZE = 176;
const STROKE = 22;
const GAP_DEGREES = 2.2;
const TOP = 5;

/** Muted categorical colours that sit on the Pearl palette; "other" is grey. */
const COLORS = ['#E6E0D6', '#D2A56E', '#8FB69B', '#B7A2C8', '#E58A7A', '#7FA6C4'];
const OTHER = '#5A554E';

/**
 * Spending by category as a donut with the total in the middle, and a legend
 * of exact account names. The largest categories get their own slice; the
 * rest are grouped as "other".
 */
export function SpendingDonut({
  categories,
  total,
  caption,
}: {
  categories: { account: string; amount: number }[];
  total: number;
  caption: string;
}) {
  const head = categories.slice(0, TOP);
  const rest = categories.slice(TOP).reduce((sum, c) => sum + c.amount, 0);
  const slices = [
    ...head.map((c, i) => ({ label: c.account, amount: c.amount, color: COLORS[i % COLORS.length], other: false })),
    ...(rest > 0 ? [{ label: `${categories.length - TOP} other categories`, amount: rest, color: OTHER, other: true }] : []),
  ];
  const sum = slices.reduce((s, c) => s + c.amount, 0);

  const radius = (SIZE - STROKE) / 2;
  const box = Skia.XYWHRect(STROKE / 2, STROKE / 2, radius * 2, radius * 2);
  let start = -90;
  const arcs = slices.map((slice) => {
    const sweep = sum ? (slice.amount / sum) * 360 : 0;
    const gap = slices.length > 1 ? Math.min(GAP_DEGREES, sweep / 3) : 0;
    const path = Skia.Path.Make();
    path.addArc(box, start + gap / 2, Math.max(0.1, sweep - gap));
    start += sweep;
    return { path, color: slice.color };
  });

  return (
    <View>
      <View style={styles.chart}>
        <Canvas style={{ height: SIZE, width: SIZE }}>
          {sum ? (
            arcs.map((arc, index) => (
              <Path color={arc.color} key={index} path={arc.path} strokeWidth={STROKE} style="stroke" />
            ))
          ) : (
            <Path
              color={AppColors.surfaceMuted}
              path={(() => {
                const p = Skia.Path.Make();
                p.addArc(box, 0, 359.9);
                return p;
              })()}
              strokeWidth={STROKE}
              style="stroke"
            />
          )}
        </Canvas>
        <View pointerEvents="none" style={styles.center}>
          <Text adjustsFontSizeToFit numberOfLines={1} style={styles.centerValue}>
            {formatMoney(total, homeCurrency(), 0)}
          </Text>
          <Text style={styles.centerCaption}>{caption}</Text>
        </View>
      </View>

      <View style={styles.legend}>
        {slices.map((slice) => {
          return (
            <View
              accessibilityLabel={`${slice.label}: ${formatMoney(slice.amount)}, ${Math.round((slice.amount / sum) * 100)} percent`}
              accessible
              key={slice.label}
              style={styles.legendRow}>
              <View style={[styles.dot, { backgroundColor: slice.color }]} />
              {slice.other ? (
                <Text numberOfLines={1} style={[styles.legendLabel, styles.dim]}>
                  {slice.label}
                </Text>
              ) : (
                <AccountName account={slice.label} numberOfLines={1} style={styles.legendLabel} />
              )}
              <Text style={styles.legendShare}>{Math.round((slice.amount / sum) * 100)}%</Text>
              <Text style={styles.legendAmount}>{formatMoney(slice.amount, homeCurrency(), 0)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { alignItems: 'center', alignSelf: 'center', height: SIZE, justifyContent: 'center', width: SIZE },
  center: { alignItems: 'center', left: STROKE + 8, position: 'absolute', right: STROKE + 8 },
  centerValue: { color: AppColors.text, fontSize: 24, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: -0.6 },
  centerCaption: { color: AppColors.textTertiary, fontSize: 12, marginTop: 2 },
  legend: { gap: 2, marginTop: 18 },
  legendRow: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 34 },
  dot: { borderRadius: 5, height: 10, width: 10 },
  legendLabel: { color: AppColors.text, flex: 1, fontSize: 14, fontWeight: '600' },
  dim: { color: AppColors.textTertiary, fontWeight: '500' },
  legendShare: { color: AppColors.textTertiary, fontSize: 13, fontVariant: ['tabular-nums'], minWidth: 36, textAlign: 'right' },
  legendAmount: { color: AppColors.text, fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '600', minWidth: 72, textAlign: 'right' },
});
