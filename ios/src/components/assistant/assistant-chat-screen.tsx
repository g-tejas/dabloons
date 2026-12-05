import Ionicons from '@expo/vector-icons/Ionicons';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  FadeOutDown,
  interpolate,
  runOnJS,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BorderBeam } from '@/components/assistant/border-beam';
import { Markdown } from '@/components/assistant/markdown';
import { AppColors } from '@/constants/theme';
import { dabloonsApi } from '@/lib/api';
import { followChat } from '@/lib/chat-stream';
import type { ChatMessage, ChatSession, LiveFrame } from '@/lib/types';

/** How far past the end of the chat to pull before releasing clears it. */
const CLEAR_PULL = 84;
const UNDO_MS = 5000;

/**
 * The AI tab: one ongoing chat with the ledger agent. While it works, the
 * composer's border carries a moving rainbow and a single quiet line says
 * what it is doing; answers stream in as markdown. Pulling up past the end
 * of the chat and releasing clears it, with a few seconds to undo.
 */
export function AssistantChatScreen() {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const [chat, setChat] = useState<ChatSession | null>(null);
  const [live, setLive] = useState<LiveFrame | null>(null);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState<ChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped when the chat is cleared or restored: the live stream follows one conversation.
  const [generation, setGeneration] = useState(0);
  const [undoVisible, setUndoVisible] = useState(false);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Load the chat, then follow its live stream (messages, the answer as it is written, tool steps).
  useEffect(() => {
    const controller = new AbortController();
    dabloonsApi
      .chat()
      .then((next) => {
        if (!controller.signal.aborted) setChat((current) => (current?.id === next.id ? current : next));
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load the chat'));
    void followChat((frame) => {
      if (controller.signal.aborted) return;
      setChat(frame.session);
      setLive(frame.live);
      setError(null);
    }, controller.signal);
    return () => controller.abort();
  }, [generation]);

  useEffect(() => {
    if (!undoVisible) return;
    const timer = setTimeout(() => setUndoVisible(false), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undoVisible, generation]);

  const thinking = sending || Boolean(chat?.running);
  const streaming = thinking && live?.text ? live.text : '';
  const messages = useMemo(() => [...(chat?.messages ?? []), ...(pending ? [pending] : [])], [chat?.messages, pending]);
  const canClear = messages.length > 0 && !thinking;

  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!content || thinking || !chat) return;
      setInput('');
      setUndoVisible(false);
      setPending({ id: `local_${Date.now()}`, role: 'user', content, created_at: new Date().toISOString() });
      setSending(true);
      setError(null);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      try {
        setChat(await dabloonsApi.sendChatMessage(content));
      } catch (cause) {
        setInput(content);
        setError(cause instanceof Error ? cause.message : 'The assistant could not reply');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      } finally {
        setPending(null);
        setSending(false);
      }
    },
    [chat, thinking],
  );

  const replaceChat = useCallback((next: ChatSession) => {
    setChat(next);
    setLive(null);
    setError(null);
    setGeneration((value) => value + 1);
  }, []);

  const clearChat = useCallback(async () => {
    try {
      replaceChat(await dabloonsApi.clearChat());
      setUndoVisible(true);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not clear the chat');
    }
  }, [replaceChat]);

  const undoClear = useCallback(async () => {
    setUndoVisible(false);
    try {
      replaceChat(await dabloonsApi.undoClearChat());
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not bring the chat back');
    }
  }, [replaceChat]);

  // Pull up past the end of the chat: the hint arms at CLEAR_PULL, releasing there clears.
  const pull = useSharedValue(0);
  const armedValue = useSharedValue(false);
  const clearable = useSharedValue(false);
  useEffect(() => {
    clearable.value = canClear;
  }, [canClear, clearable]);
  const onArmed = useCallback((value: boolean) => {
    setArmed(value);
    if (value) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  }, []);
  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      const end = Math.max(event.contentSize.height - event.layoutMeasurement.height, 0);
      pull.value = clearable.value ? Math.max(0, event.contentOffset.y - end) : 0;
      const next = pull.value >= CLEAR_PULL;
      if (next !== armedValue.value) {
        armedValue.value = next;
        runOnJS(onArmed)(next);
      }
    },
    onEndDrag: () => {
      if (!armedValue.value) return;
      armedValue.value = false;
      runOnJS(onArmed)(false);
      runOnJS(clearChat)();
    },
  });
  const hintStyle = useAnimatedStyle(() => ({
    height: pull.value,
    opacity: interpolate(pull.value, [16, CLEAR_PULL * 0.7], [0, 1], 'clamp'),
  }));

  const canSend = Boolean(input.trim()) && !thinking && Boolean(chat);

  return (
    <View style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.fill}>
        <View style={styles.header}>
          <View style={styles.headerSide} />
          <Text accessibilityRole="header" style={styles.headerTitle}>
            Assistant
          </Text>
          <View style={styles.headerSide}>
            <Pressable
              accessibilityHint="What the agent follows when it keeps your ledger"
              accessibilityLabel="Agent instructions"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                router.push('/instructions');
              }}
              style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}>
              <Ionicons color={AppColors.text} name="book-outline" size={18} />
            </Pressable>
          </View>
        </View>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.fill}>
          {!chat && !error ? (
            <View style={styles.center}>
              <ActivityIndicator color={AppColors.textSecondary} />
            </View>
          ) : (
            <View style={styles.fill}>
              <Animated.ScrollView
                alwaysBounceVertical
                contentContainerStyle={styles.messages}
                keyboardDismissMode="interactive"
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
                onScroll={onScroll}
                ref={scrollRef}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}>
                {!messages.length && !thinking ? (
                  <View style={styles.welcome}>
                    <Text style={styles.welcomeTitle}>Ask about your money</Text>
                    <Text style={styles.welcomeCopy}>Spending, balances, or a transaction to add.</Text>
                  </View>
                ) : null}

                {messages.map((message) => (
                  <Message key={message.id} message={message} />
                ))}
                {streaming ? <Message message={{ id: 'streaming', role: 'assistant', content: streaming, created_at: '' }} /> : null}
                {thinking ? <Status text={activityLabel(live, Boolean(streaming))} /> : null}

                {error ? (
                  <View style={styles.error}>
                    <Ionicons color={AppColors.danger} name="alert-circle-outline" size={16} />
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                ) : null}
              </Animated.ScrollView>

              <Animated.View pointerEvents="none" style={[styles.pullHint, hintStyle]}>
                <Ionicons
                  color={armed ? AppColors.text : AppColors.textTertiary}
                  name={armed ? 'trash-outline' : 'arrow-up'}
                  size={15}
                />
                <Text style={[styles.pullHintText, armed && styles.pullHintArmed]}>
                  {armed ? 'Release to clear chat' : 'Pull to clear chat'}
                </Text>
              </Animated.View>
            </View>
          )}

          <View style={[styles.composerArea, { paddingBottom: keyboardVisible ? 8 : 92 }]}>
            {undoVisible ? (
              <Animated.View entering={FadeInDown.duration(220)} exiting={FadeOutDown.duration(180)} style={styles.toastRow}>
                <View style={styles.toast}>
                  <Text style={styles.toastText}>Chat cleared</Text>
                  <Pressable
                    accessibilityLabel="Undo clearing the chat"
                    accessibilityRole="button"
                    hitSlop={10}
                    onPress={() => void undoClear()}
                    style={({ pressed }) => pressed && styles.pressed}>
                    <Text style={styles.toastAction}>Undo</Text>
                  </Pressable>
                </View>
              </Animated.View>
            ) : null}
            <BorderBeam active={thinking} borderRadius={25} colorVariant="colorful" size="line" strength={0.7} style={styles.beam}>
              <ComposerSurface>
                <TextInput
                  accessibilityLabel="Message dabloons"
                  editable={!thinking && Boolean(chat)}
                  maxLength={4000}
                  multiline
                  onChangeText={setInput}
                  placeholder={thinking ? 'Working…' : 'Message'}
                  placeholderTextColor={AppColors.textTertiary}
                  style={styles.input}
                  value={input}
                />
                <Pressable
                  accessibilityLabel="Send message"
                  accessibilityRole="button"
                  disabled={!canSend}
                  onPress={() => void send(input)}
                  style={({ pressed }) => [styles.send, !canSend && styles.sendDisabled, pressed && canSend && styles.pressed]}>
                  <Ionicons color={AppColors.accentText} name="arrow-up" size={19} />
                </Pressable>
              </ComposerSurface>
            </BorderBeam>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

function Message({ message }: { message: ChatMessage }) {
  if (message.role === 'user') {
    return (
      <View style={styles.userRow}>
        <View style={styles.userBubble}>
          <Text selectable style={styles.userText}>
            {message.content}
          </Text>
        </View>
      </View>
    );
  }
  return <Markdown text={message.content} />;
}

/** One quiet line saying what the agent is doing, gently pulsing. */
function Status({ text }: { text: string }) {
  const opacity = useSharedValue(0.45);
  useEffect(() => {
    opacity.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.Text accessibilityLiveRegion="polite" numberOfLines={1} style={[styles.status, style]}>
      {text}
    </Animated.Text>
  );
}

function ComposerSurface({ children }: React.PropsWithChildren) {
  if (isGlassEffectAPIAvailable()) {
    return (
      <GlassView colorScheme="dark" glassEffectStyle="regular" style={styles.composer} tintColor={AppColors.glassTint}>
        {children}
      </GlassView>
    );
  }
  return <View style={[styles.composer, styles.composerFallback]}>{children}</View>;
}

/** What the agent is doing, in a few words. */
function activityLabel(live: LiveFrame | null, writing: boolean): string {
  if (live?.retry) return 'Retrying…';
  const tool = live?.tools.find((item) => item.status === 'running' || item.status === 'pending');
  if (tool) {
    if (tool.name === 'query_ledger') return 'Querying the ledger…';
    if (tool.name === 'read') return 'Reading the journal…';
    if (tool.name === 'edit' || tool.name === 'write') return 'Editing the journal…';
    if (tool.name === 'bash') return 'Running a command…';
    if (tool.name === 'notify') return 'Sending a notification…';
    return 'Working…';
  }
  return writing ? 'Writing…' : 'Thinking…';
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  fill: { flex: 1 },
  center: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  header: { alignItems: 'center', flexDirection: 'row', height: 52, paddingHorizontal: 16 },
  headerSide: { alignItems: 'flex-end', width: 36 },
  headerTitle: { color: AppColors.text, flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  headerButton: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderColor: AppColors.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  messages: { flexGrow: 1, gap: 22, paddingBottom: 20, paddingHorizontal: 20, paddingTop: 16 },
  welcome: { flex: 1, gap: 8, justifyContent: 'center', minHeight: 420, paddingHorizontal: 12 },
  welcomeTitle: { color: AppColors.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.6, textAlign: 'center' },
  welcomeCopy: { color: AppColors.textTertiary, fontSize: 15, textAlign: 'center' },
  userRow: { alignItems: 'flex-end' },
  userBubble: { backgroundColor: AppColors.accent, borderBottomRightRadius: 7, borderRadius: 21, maxWidth: '84%', paddingHorizontal: 15, paddingVertical: 11 },
  userText: { color: AppColors.accentText, fontSize: 15, lineHeight: 21 },
  status: { color: AppColors.textSecondary, fontSize: 13, fontWeight: '500' },
  error: { alignItems: 'center', backgroundColor: AppColors.dangerSoft, borderRadius: 14, flexDirection: 'row', gap: 8, padding: 12 },
  errorText: { color: AppColors.danger, flex: 1, fontSize: 13, lineHeight: 18 },
  pullHint: {
    alignItems: 'center',
    bottom: 0,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
  },
  pullHintText: { color: AppColors.textTertiary, fontSize: 13, fontWeight: '600' },
  pullHintArmed: { color: AppColors.text },
  composerArea: { paddingHorizontal: 12, paddingTop: 8 },
  toastRow: { alignItems: 'center', marginBottom: 10 },
  toast: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderColor: AppColors.border,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 16,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  toastText: { color: AppColors.textSecondary, fontSize: 14, fontWeight: '500' },
  toastAction: { color: AppColors.text, fontSize: 14, fontWeight: '700' },
  beam: { width: '100%' },
  composer: { alignItems: 'flex-end', borderRadius: 25, flexDirection: 'row', minHeight: 52, overflow: 'hidden', paddingBottom: 6, paddingLeft: 16, paddingRight: 6, paddingTop: 6 },
  composerFallback: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderWidth: StyleSheet.hairlineWidth },
  input: { color: AppColors.text, flex: 1, fontSize: 16, lineHeight: 21, maxHeight: 112, minHeight: 40, paddingBottom: 9, paddingTop: 9 },
  send: { alignItems: 'center', backgroundColor: AppColors.accent, borderRadius: 20, height: 40, justifyContent: 'center', width: 40 },
  sendDisabled: { backgroundColor: AppColors.surfaceElevated, opacity: 0.55 },
  pressed: { opacity: 0.6, transform: [{ scale: 0.97 }] },
});
