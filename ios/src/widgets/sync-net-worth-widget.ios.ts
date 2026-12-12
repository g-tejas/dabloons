import { formatCompactMoney, formatMoney } from '@/lib/format';
import type { LedgerPoint } from '@/lib/ledger';
import type { BalanceTotals } from '@/lib/ledger-db';
import { amountsHidden, hiddenMoney, onEyeChange, percentChange } from '@/lib/privacy';
import NetWorthWidget from '@/widgets/net-worth-widget';

let last: Parameters<typeof syncNetWorthWidget> | null = null;
onEyeChange(() => last && syncNetWorthWidget(...last));

/** `totals` and `netWorth` come from SQL over finance.sqlite; sent again when the eye changes. */
export function syncNetWorthWidget(totals: BalanceTotals, netWorth: LedgerPoint[], updatedAt: Date) {
  last = [totals, netWorth, updatedAt];
  const hidden = amountsHidden();
  const money = (value: number) => (hidden ? hiddenMoney() : formatMoney(value));
  const compact = (value: number) => (hidden ? hiddenMoney() : formatCompactMoney(value));
  const { assets: assetTotal, liabilities: liabilityTotal, accountCount } = totals;
  // The widget shows the last 90 days.
  const rawSparkline = netWorth.slice(-90).map((point, index) => ({ x: index, y: point.value }));
  const startValue = rawSparkline[0]?.y || 0;
  const endValue = rawSparkline.at(-1)?.y || 0;
  const change = endValue - startValue;
  const sparklineValues = rawSparkline.map((point) => point.y);
  const minimum = sparklineValues.length > 0 ? Math.min(...sparklineValues) : 0;
  const maximum = sparklineValues.length > 0 ? Math.max(...sparklineValues) : 0;
  const range = maximum - minimum;
  const sparkline = rawSparkline.map((point) => ({
    x: point.x,
    y: range > 0.005 ? (point.y - minimum) / range : 0,
  }));
  const trendDirection = change > 0.005 ? 'up' : change < -0.005 ? 'down' : 'flat';
  const trendLabel =
    trendDirection === 'flat'
      ? 'No change · 90D'
      : `${trendDirection === 'up' ? '↑' : '↓'} ${hidden ? percentChange(Math.abs(change), startValue) || '—' : compact(Math.abs(change))} · 90D`;

  try {
    NetWorthWidget.updateSnapshot({
      accountCountLabel: `${accountCount} ${accountCount === 1 ? 'account' : 'accounts'}`,
      assetsLabel: money(assetTotal),
      liabilitiesLabel: money(liabilityTotal),
      netWorthCompactLabel: compact(assetTotal - liabilityTotal),
      netWorthLabel: money(assetTotal - liabilityTotal),
      sparkline,
      trendDirection,
      trendLabel,
      updatedLabel: new Intl.DateTimeFormat(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      }).format(updatedAt),
    });
  } catch {
    // The ledger should remain usable if WidgetKit or the shared app group is unavailable.
  }
}
