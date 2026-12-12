import { formatMoney } from '@/lib/format';
import { amountsHidden, hiddenMoney, onEyeChange } from '@/lib/privacy';
import PendingReviewWidget from '@/widgets/pending-review-widget';

let last: { count: number; total: number } | null = null;
onEyeChange(() => last && syncPendingReviewWidget(last));

/** `pending` comes from loadPendingSummary (SQL over finance.sqlite); sent again when the eye changes. */
export function syncPendingReviewWidget(pending: { count: number; total: number }) {
  last = pending;
  try {
    PendingReviewWidget.updateSnapshot({
      pendingCount: pending.count,
      pendingCountLabel: new Intl.NumberFormat(undefined).format(pending.count),
      pendingTotalLabel: amountsHidden() ? hiddenMoney() : formatMoney(pending.total),
    });
  } catch {
    // The ledger should remain usable if WidgetKit or the shared app group is unavailable.
  }
}
