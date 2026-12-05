import { formatMoney } from '@/lib/format';
import PendingReviewWidget from '@/widgets/pending-review-widget';

/** `pending` comes from loadPendingSummary (SQL over finance.sqlite). */
export function syncPendingReviewWidget(pending: { count: number; total: number }) {
  try {
    PendingReviewWidget.updateSnapshot({
      pendingCount: pending.count,
      pendingCountLabel: new Intl.NumberFormat(undefined).format(pending.count),
      pendingTotalLabel: formatMoney(pending.total),
    });
  } catch {
    // The ledger should remain usable if WidgetKit or the shared app group is unavailable.
  }
}
