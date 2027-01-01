/* eslint-disable react-hooks/immutability -- Reanimated shared values are intentionally mutated by gesture worklets. */
/* eslint-disable react-hooks/refs -- Gesture callbacks run after render and use the ref as an action lock. */
import Ionicons from '@expo/vector-icons/Ionicons';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TransactionDetail } from '@/components/transaction-detail';
import { AppColors } from '@/constants/theme';
import { dabloonsApi } from '@/lib/api';
import { useDabloons } from '@/state/dabloons';

type Decision = 'confirm' | 'skip';

const SWIPE_THRESHOLD = 108;

export default function ReviewQueueScreen() {
  const { staged, loading, error, approveTransaction } = useDabloons();
  // Opened from a transaction in the review list: start there, then the rest in order.
  const { start } = useLocalSearchParams<{ start?: string }>();
  const { width } = useWindowDimensions();
  // Cards are tracked by revision (a hash of the transaction's text), not by
  // file:line: an edit elsewhere in the file moves lines but not revisions,
  // and a transaction the agent edits gets a new one and leaves this session.
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [confirmedCount, setConfirmedCount] = useState(0);
  const [commentedCount, setCommentedCount] = useState(0);
  const [commenting, setCommenting] = useState(false);
  const [draft, setDraft] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [initialCount, setInitialCount] = useState(0);
  const [initialized, setInitialized] = useState(false);
  const [processing, setProcessing] = useState(false);
  const processingRef = useRef(false);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);

  useEffect(() => {
    if (loading || initialized) return;
    const timer = setTimeout(() => {
      const all = staged.map((transaction) => transaction.revision);
      const at = start ? staged.findIndex((transaction) => transaction.id === start) : -1;
      const ids = at > 0 ? [...all.slice(at), ...all.slice(0, at)] : all;
      setQueueIds(ids);
      setInitialCount(ids.length);
      setInitialized(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [initialized, loading, staged, start]);

  const activeQueueIds = queueIds.filter((id) =>
    staged.some((transaction) => transaction.revision === id),
  );
  const current = staged.find((transaction) => transaction.revision === activeQueueIds[0]);
  const next = staged.find((transaction) => transaction.revision === activeQueueIds[1]);
  const exitDistance = width * 1.35;

  const resetPosition = useCallback(() => {
    translateX.value = 0;
    translateY.value = 0;
  }, [translateX, translateY]);

  const advance = useCallback(
    (id: string) => {
      setQueueIds((ids) => ids.filter((candidate) => candidate !== id));
      resetPosition();
      processingRef.current = false;
      setProcessing(false);
    },
    [resetPosition],
  );

  const commitDecision = useCallback(
    (direction: number) => {
      if (!current || processingRef.current) {
        resetPosition();
        return;
      }

      const decision: Decision = direction > 0 ? 'confirm' : 'skip';
      processingRef.current = true;
      setProcessing(true);

      if (decision === 'skip') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        setSkippedIds((ids) => (ids.includes(current.revision) ? ids : [...ids, current.revision]));
        advance(current.revision);
        return;
      }

      // Show the next card now; the approval runs in the background.
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const transaction = current;
      setConfirmedCount((count) => count + 1);
      advance(transaction.revision);
      approveTransaction(transaction).catch(() => {
        // Not lost: it goes back to the end of the queue, with the error under the card.
        setConfirmedCount((count) => count - 1);
        setQueueIds((ids) => (ids.includes(transaction.revision) ? ids : [...ids, transaction.revision]));
      });
    },
    [advance, approveTransaction, current, resetPosition],
  );

  // A comment goes to the agent in the background; the card leaves now and
  // comes back to review (still pending) once the agent has edited it.
  const sendComment = useCallback(() => {
    const comment = draft.trim();
    if (!current || !comment || processingRef.current) return;
    const transaction = current;
    setCommenting(false);
    setDraft('');
    setCommentError(null);
    processingRef.current = true;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setCommentedCount((count) => count + 1);
    translateY.value = withTiming(-exitDistance * 1.6, { duration: 260 }, (finished) => {
      if (finished) scheduleOnRN(advance, transaction.revision);
    });
    dabloonsApi.commentOnTransaction(transaction.id, transaction.revision, comment).catch((cause: unknown) => {
      setCommentedCount((count) => count - 1);
      setCommentError(cause instanceof Error ? cause.message : 'Could not send the comment');
      setQueueIds((ids) => (ids.includes(transaction.revision) ? ids : [...ids, transaction.revision]));
    });
  }, [advance, current, draft, exitDistance, translateY]);

  const animateDecision = useCallback(
    (decision: Decision) => {
      if (!current || processingRef.current) return;
      const direction = decision === 'confirm' ? 1 : -1;
      translateX.value = withTiming(direction * exitDistance, { duration: 240 }, (finished) => {
        if (finished) scheduleOnRN(commitDecision, direction);
      });
      translateY.value = withTiming(18, { duration: 240 });
    },
    [commitDecision, current, exitDistance, translateX, translateY],
  );

  const pan = Gesture.Pan()
    .enabled(Boolean(current) && !processing)
    .activeOffsetX([-10, 10])
    .failOffsetY([-20, 20])
    .onUpdate((event) => {
      translateX.value = event.translationX;
      translateY.value = event.translationY * 0.16;
    })
    .onEnd((event) => {
      const projectedX = event.translationX + event.velocityX * 0.13;
      if (Math.abs(projectedX) >= SWIPE_THRESHOLD) {
        const direction = projectedX > 0 ? 1 : -1;
        translateX.value = withTiming(direction * exitDistance, { duration: 220 }, (finished) => {
          if (finished) scheduleOnRN(commitDecision, direction);
        });
        translateY.value = withTiming(18, { duration: 220 });
      } else {
        translateX.value = withSpring(0, { damping: 18, stiffness: 190 });
        translateY.value = withSpring(0, { damping: 18, stiffness: 190 });
      }
    });

  const cardStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { rotate: `${interpolate(translateX.value, [-width, 0, width], [-8, 0, 8])}deg` },
    ],
  }));
  const confirmStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [12, 95], [0, 1], Extrapolation.CLAMP),
    transform: [
      { scale: interpolate(translateX.value, [12, 95], [0.88, 1], Extrapolation.CLAMP) },
    ],
  }));
  const skipStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [-95, -12], [1, 0], Extrapolation.CLAMP),
    transform: [
      { scale: interpolate(translateX.value, [-95, -12], [1, 0.88], Extrapolation.CLAMP) },
    ],
  }));

  function reviewSkipped() {
    const existing = skippedIds.filter((id) => staged.some((transaction) => transaction.revision === id));
    setQueueIds(existing);
    setInitialCount(existing.length);
    setSkippedIds([]);
    setConfirmedCount(0);
    setCommentedCount(0);
    resetPosition();
  }

  function closeQueue() {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/(review)');
  }

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.header}>
          <RoundButton
            accessibilityLabel="Close review"
            icon="close"
            onPress={closeQueue}
          />
          <View style={styles.progressCopy}>
            <Text style={styles.progressTitle}>
              {activeQueueIds.length} remaining
            </Text>
            <Text style={styles.progressSubtitle}>
              {initialCount ? `${confirmedCount} confirmed` : 'Transaction review'}
            </Text>
          </View>
          <View style={styles.headerSpacer} />
        </View>

        {!initialized || loading ? (
          <View style={styles.centerState}>
            <ActivityIndicator color={AppColors.accent} />
            <Text style={styles.stateCopy}>Preparing your review queue…</Text>
          </View>
        ) : current ? (
          <>
            <View style={styles.deck}>
              {next ? (
                <View style={styles.nextCard}>
                  <Text numberOfLines={1} style={styles.nextCardTitle}>
                    {next.memo || next.payee}
                  </Text>
                </View>
              ) : null}

              <GestureDetector gesture={pan}>
                <Animated.View style={[styles.card, cardStyle]}>
                  <Animated.View style={[styles.decisionBadge, styles.confirmBadge, confirmStyle]}>
                    <Ionicons color={AppColors.accentText} name="checkmark" size={18} />
                    <Text style={styles.confirmBadgeText}>CONFIRM</Text>
                  </Animated.View>
                  <Animated.View style={[styles.decisionBadge, styles.skipBadge, skipStyle]}>
                    <Ionicons color={AppColors.text} name="arrow-forward" size={17} />
                    <Text style={styles.skipBadgeText}>SKIP</Text>
                  </Animated.View>

                  <ScrollView
                    contentContainerStyle={styles.cardContent}
                    key={current.id}
                    showsVerticalScrollIndicator={false}>
                    <TransactionDetail receipt background={AppColors.paper} ink={AppColors.paperInk} transaction={current} />
                  </ScrollView>
                </Animated.View>
              </GestureDetector>
            </View>

            {error || commentError ? <Text style={styles.errorText}>{commentError ?? error}</Text> : null}

            <View style={styles.actions}>
              <DecisionButton
                accessibilityLabel="Skip this transaction for now"
                icon="arrow-back"
                label="Skip for now"
                onPress={() => animateDecision('skip')}
              />
              <CommentButton onPress={() => setCommenting(true)} />
              <DecisionButton
                accessibilityLabel="Confirm this transaction"
                accent
                icon="checkmark"
                label="Confirm"
                onPress={() => animateDecision('confirm')}
              />
            </View>
          </>
        ) : (
          <View style={styles.centerState}>
            <View style={styles.completeIcon}>
              <Ionicons color={AppColors.accentText} name="checkmark" size={30} />
            </View>
            <Text style={styles.completeTitle}>
              {initialCount ? 'Review complete' : 'You’re all caught up'}
            </Text>
            <Text style={styles.completeCopy}>
              {commentedCount
                ? `${confirmedCount} confirmed · ${commentedCount} sent to the agent${skippedIds.length ? ` · ${skippedIds.length} skipped` : ''}`
                : skippedIds.length
                ? `${confirmedCount} confirmed · ${skippedIds.length} skipped for now`
                : confirmedCount
                  ? `${confirmedCount} ${confirmedCount === 1 ? 'transaction' : 'transactions'} added to your reconciled ledger.`
                  : 'There are no staged transactions waiting for review.'}
            </Text>
            {skippedIds.length ? (
              <Pressable
                accessibilityRole="button"
                onPress={reviewSkipped}
                style={({ pressed }) => [styles.reviewSkippedButton, pressed && styles.pressed]}>
                <Text style={styles.reviewSkippedText}>Review skipped</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={closeQueue}
              style={({ pressed }) => [styles.doneButton, pressed && styles.pressed]}>
              <Text style={styles.doneButtonText}>Done</Text>
            </Pressable>
          </View>
        )}
      </SafeAreaView>

      <Modal animationType="fade" onRequestClose={() => setCommenting(false)} transparent visible={commenting}>
        <KeyboardAvoidingView behavior="padding" style={styles.sheetBackdrop}>
          <Pressable accessibilityLabel="Cancel comment" onPress={() => setCommenting(false)} style={StyleSheet.absoluteFill} />
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Comment for the agent</Text>
            {current ? (
              <Text numberOfLines={1} style={styles.sheetSubtitle}>
                {current.memo || current.payee}
                {current.memo ? ` · ${current.payee}` : ''}
              </Text>
            ) : null}
            <TextInput
              autoFocus
              multiline
              onChangeText={setDraft}
              placeholder="What should change? e.g. the note should say Lunch with Ravi"
              placeholderTextColor={AppColors.textTertiary}
              selectionColor={AppColors.accent}
              style={styles.sheetInput}
              value={draft}
            />
            <Text style={styles.sheetHint}>The agent edits it in the background. It comes back to review when it’s done.</Text>
            <View style={styles.sheetActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setCommenting(false)}
                style={({ pressed }) => [styles.sheetButton, pressed && styles.pressed]}>
                <Text style={styles.sheetCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!draft.trim()}
                onPress={sendComment}
                style={({ pressed }) => [styles.sheetButton, styles.sheetSend, !draft.trim() && styles.disabled, pressed && styles.pressed]}>
                <Text style={styles.sheetSendText}>Send</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

/** The round middle button: leave the agent a comment on this transaction. */
function CommentButton({ onPress }: { onPress: () => void }) {
  const icon = <Ionicons color={AppColors.text} name="chatbubble-ellipses-outline" size={20} />;
  return (
    <Pressable
      accessibilityLabel="Leave a comment for the agent"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.commentPressable, pressed && styles.pressed]}>
      {isGlassEffectAPIAvailable() ? (
        <GlassView colorScheme="dark" glassEffectStyle="regular" isInteractive style={styles.commentGlass} tintColor={AppColors.glassTint}>
          {icon}
        </GlassView>
      ) : (
        <View style={[styles.commentGlass, styles.actionFallback]}>{icon}</View>
      )}
    </Pressable>
  );
}

function DecisionButton({
  accessibilityLabel,
  accent = false,
  icon,
  label,
  onPress,
}: {
  accessibilityLabel: string;
  accent?: boolean;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  const content = (
    <View style={styles.actionContent}>
      <Ionicons color={accent ? AppColors.accentText : AppColors.text} name={icon} size={18} />
      <Text style={[styles.actionText, accent && styles.actionTextAccent]}>{label}</Text>
    </View>
  );

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.actionPressable, pressed && styles.pressed]}>
      {isGlassEffectAPIAvailable() ? (
        <GlassView
          colorScheme="dark"
          glassEffectStyle="regular"
          isInteractive
          style={styles.actionGlass}
          tintColor={accent ? AppColors.coin : AppColors.glassTint}>
          {content}
        </GlassView>
      ) : (
        <View style={[styles.actionGlass, accent ? styles.actionAccentFallback : styles.actionFallback]}>
          {content}
        </View>
      )}
    </Pressable>
  );
}

function RoundButton({
  accessibilityLabel,
  icon,
  onPress,
}: {
  accessibilityLabel: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.roundButton, pressed && styles.pressed]}>
      <Ionicons color={AppColors.text} name={icon} size={22} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  safeArea: { flex: 1, paddingHorizontal: 20 },
  header: { alignItems: 'center', flexDirection: 'row', minHeight: 66 },
  roundButton: { alignItems: 'center', backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 21, borderWidth: StyleSheet.hairlineWidth, height: 42, justifyContent: 'center', width: 42 },
  headerSpacer: { width: 42 },
  progressCopy: { alignItems: 'center', flex: 1, gap: 2 },
  progressTitle: { color: AppColors.text, fontSize: 15, fontWeight: '700' },
  progressSubtitle: { color: AppColors.textTertiary, fontSize: 11 },
  deck: { flex: 1, justifyContent: 'flex-start', position: 'relative' },
  nextCard: { backgroundColor: AppColors.surfaceMuted, borderColor: AppColors.border, borderRadius: 30, borderWidth: StyleSheet.hairlineWidth, bottom: 0, left: 10, overflow: 'hidden', paddingHorizontal: 24, paddingTop: 22, position: 'absolute', right: 10, top: 14, transform: [{ scale: 0.965 }] },
  nextCardTitle: { color: AppColors.textTertiary, fontSize: 14, fontWeight: '700' },
  card: { backgroundColor: AppColors.paper, borderColor: AppColors.glassBorder, borderRadius: 30, borderWidth: StyleSheet.hairlineWidth, bottom: 16, left: 0, overflow: 'hidden', position: 'absolute', right: 0, shadowColor: '#000000', shadowOffset: { height: 16, width: 0 }, shadowOpacity: 0.32, shadowRadius: 24, top: 0 },
  cardContent: { padding: 22, paddingBottom: 32 },
  decisionBadge: { alignItems: 'center', borderRadius: 17, flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingVertical: 8, position: 'absolute', top: 20, zIndex: 3 },
  confirmBadge: { backgroundColor: AppColors.coin, left: 20 },
  confirmBadgeText: { color: AppColors.accentText, fontSize: 11, fontWeight: '900', letterSpacing: 0.8 },
  skipBadge: { backgroundColor: AppColors.backgroundSelected, right: 20 },
  skipBadgeText: { color: AppColors.text, fontSize: 11, fontWeight: '900', letterSpacing: 0.8 },
  errorText: { color: AppColors.danger, fontSize: 12, marginTop: 5, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 12, marginTop: 13, paddingBottom: 8 },
  actionPressable: { flex: 1 },
  actionGlass: { borderRadius: 22, minHeight: 52, overflow: 'hidden' },
  actionContent: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 7, justifyContent: 'center', minHeight: 52, paddingHorizontal: 12 },
  actionText: { color: AppColors.text, fontSize: 14, fontWeight: '700' },
  actionTextAccent: { color: AppColors.accentText },
  actionFallback: { backgroundColor: AppColors.surfaceMuted, borderColor: AppColors.border, borderWidth: StyleSheet.hairlineWidth },
  actionAccentFallback: { backgroundColor: AppColors.coin },
  centerState: { alignItems: 'center', flex: 1, justifyContent: 'center', paddingBottom: 18, paddingHorizontal: 26 },
  stateCopy: { color: AppColors.textTertiary, fontSize: 13, marginTop: 12 },
  completeIcon: { alignItems: 'center', backgroundColor: AppColors.accent, borderRadius: 30, height: 60, justifyContent: 'center', width: 60 },
  completeTitle: { color: AppColors.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.6, marginTop: 20 },
  completeCopy: { color: AppColors.textSecondary, fontSize: 14, lineHeight: 20, marginTop: 8, textAlign: 'center' },
  reviewSkippedButton: { alignItems: 'center', backgroundColor: AppColors.surfaceMuted, borderRadius: 22, justifyContent: 'center', marginTop: 26, minHeight: 48, paddingHorizontal: 28 },
  reviewSkippedText: { color: AppColors.text, fontSize: 14, fontWeight: '700' },
  doneButton: { alignItems: 'center', backgroundColor: AppColors.accent, borderRadius: 22, justifyContent: 'center', marginTop: 12, minHeight: 48, paddingHorizontal: 48 },
  doneButtonText: { color: AppColors.accentText, fontSize: 14, fontWeight: '800' },
  pressed: { opacity: 0.62, transform: [{ scale: 0.985 }] },
  disabled: { opacity: 0.4 },
  commentPressable: { width: 52 },
  commentGlass: { alignItems: 'center', borderRadius: 26, height: 52, justifyContent: 'center', overflow: 'hidden', width: 52 },
  sheetBackdrop: { backgroundColor: 'rgba(0,0,0,0.55)', flex: 1, justifyContent: 'flex-end' },
  sheet: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: StyleSheet.hairlineWidth, gap: 10, padding: 22, paddingBottom: 30 },
  sheetTitle: { color: AppColors.text, fontSize: 17, fontWeight: '700' },
  sheetSubtitle: { color: AppColors.textTertiary, fontSize: 13, marginTop: -4 },
  sheetInput: { backgroundColor: AppColors.surfaceMuted, borderRadius: 16, color: AppColors.text, fontSize: 16, lineHeight: 22, maxHeight: 180, minHeight: 96, padding: 14, paddingTop: 12, textAlignVertical: 'top' },
  sheetHint: { color: AppColors.textTertiary, fontSize: 12, lineHeight: 17 },
  sheetActions: { flexDirection: 'row', gap: 12, marginTop: 4 },
  sheetButton: { alignItems: 'center', backgroundColor: AppColors.surfaceMuted, borderRadius: 22, flex: 1, justifyContent: 'center', minHeight: 48 },
  sheetSend: { backgroundColor: AppColors.accent },
  sheetCancelText: { color: AppColors.text, fontSize: 15, fontWeight: '700' },
  sheetSendText: { color: AppColors.accentText, fontSize: 15, fontWeight: '800' },
});
