import { formatCompactMoney, formatMoney } from '@/lib/format';
import type { LedgerPoint } from '@/lib/ledger';
import type { BalanceTotals } from '@/lib/ledger-db';
import NetWorthWidget from '@/widgets/net-worth-widget';

/** `totals` and `netWorth` come from SQL over finance.sqlite. */
export function syncNetWorthWidget(totals: BalanceTotals, netWorth: LedgerPoint[], updatedAt: Date) {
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
      : `${trendDirection === 'up' ? '↑' : '↓'} ${formatCompactMoney(Math.abs(change))} · 90D`;

  try {
    NetWorthWidget.updateSnapshot({
      accountCountLabel: `${accountCount} ${accountCount === 1 ? 'account' : 'accounts'}`,
      assetsLabel: formatMoney(assetTotal),
      liabilitiesLabel: formatMoney(liabilityTotal),
      netWorthCompactLabel: formatCompactMoney(assetTotal - liabilityTotal),
      netWorthLabel: formatMoney(assetTotal - liabilityTotal),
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
