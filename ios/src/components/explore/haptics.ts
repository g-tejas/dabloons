import * as Haptics from 'expo-haptics';

/**
 * The Explore charts' haptic vocabulary, the same in every chart: a tick when
 * the finger crosses into another item (heavier for bigger items, so the
 * amounts can be felt), a firm thud to drill in, a soft one to come back out,
 * a double tap when there is nowhere further to go.
 */
export const haptics = {
  /** Touch-and-hold took hold of the chart. */
  grab() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  },
  /** Moved onto another item; `share` is its share of its parent (0..1). */
  tick(share: number) {
    if (share >= 0.3) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    else if (share >= 0.1) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    else void Haptics.selectionAsync();
  },
  drill() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
  },
  back() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
  },
  /** Nowhere further to go. */
  limit() {
    void Haptics.selectionAsync();
    setTimeout(() => void Haptics.selectionAsync(), 90);
  },
  select() {
    void Haptics.selectionAsync();
  },
};
