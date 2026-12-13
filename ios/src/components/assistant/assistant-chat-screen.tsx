import Ionicons from '@expo/vector-icons/Ionicons';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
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
import { Markdown, Prose } from '@/components/assistant/markdown';
import { PhotoViewer } from '@/components/assistant/photo-viewer';
import { AppColors } from '@/constants/theme';
import { attachmentSource, dabloonsApi } from '@/lib/api';
import {
  choosePhotos,
  chooseFiles,
  type DraftAttachment,
  fileSize,
  MAX_ATTACHMENTS,
  takePhoto,
} from '@/lib/attachments';
import { followChat } from '@/lib/chat-stream';
import {
  composerFocused,
  setComposerDrafts as setDrafts,
  shareErrorShown,
  useComposerDrafts,
} from '@/lib/composer-drafts';
import { useSpendRows } from '@/lib/spend-tree';
import type { ChatAttachment, ChatMessage, ChatSession, LiveFrame } from '@/lib/types';
import { useDabloons } from '@/state/dabloons';

/** How far past the end of the chat to pull before releasing clears it. */
const CLEAR_PULL = 84;
const UNDO_MS = 5000;

/**
 * The AI tab: one ongoing chat with the ledger agent. While it works, the
 * composer's border carries a moving rainbow and a single quiet line says
 * what it is doing; answers stream in as markdown. Pulling up past the end
 * of the chat and releasing clears it, with a few seconds to undo. The +
 * in the composer attaches a photo (camera or library) or a file; photos and
 * files shared from another app's share sheet land there too. Text selects
 * like any iOS text (handles and all); the button under an answer shares all
 * of it (the share sheet has Copy); a soft tick says an answer is done; an
 * empty chat offers three questions drawn from the ledger.
 */
export function AssistantChatScreen() {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const [chat, setChat] = useState<ChatSession | null>(null);
  const [live, setLive] = useState<LiveFrame | null>(null);
  const [input, setInput] = useState('');
  // Kept in a store so files shared from another app reach the composer (lib/composer-drafts.ts).
  const { drafts, focusPending, error: shareError } = useComposerDrafts();
  const [attaching, setAttaching] = useState(false);
  const [pending, setPending] = useState<ChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped when the chat is cleared or restored: the live stream follows one conversation.
  const [generation, setGeneration] = useState(0);
  const [undoVisible, setUndoVisible] = useState(false);
  const [armed, setArmed] = useState(false);
  const inputRef = useRef<TextInput>(null);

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
  // A soft tick when the agent finishes an answer.
  const running = Boolean(chat?.running);
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    wasRunning.current = running;
  }, [running]);
  const streaming = thinking && live?.text ? live.text : '';
  const messages = useMemo(() => [...(chat?.messages ?? []), ...(pending ? [pending] : [])], [chat?.messages, pending]);
  const canClear = messages.length > 0 && !thinking;
  // A failed share's reason shows in the error line until the next message.
  const shownError = error ?? shareError;

  // After a share the message box takes focus, once it can be typed in (the chat loaded, no answer running).
  useEffect(() => {
    if (!focusPending || !chat || thinking) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      composerFocused();
    }, 350);
    return () => clearTimeout(timer);
  }, [focusPending, chat, thinking]);

  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      const files = drafts;
      if ((!content && !files.length) || thinking || !chat) return;
      setInput('');
      setDrafts([]);
      setUndoVisible(false);
      setPending({
        id: `local_${Date.now()}`,
        role: 'user',
        content,
        created_at: new Date().toISOString(),
        attachments: files.map(({ key, name, mimeType, size, uri }) => ({ id: key, name, mimeType, size, uri })),
      });
      setSending(true);
      setError(null);
      shareErrorShown();
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      try {
        setChat(await dabloonsApi.sendChatMessage(content, files.map(({ name, mimeType, data }) => ({ name, mimeType, data }))));
      } catch (cause) {
        setInput(content);
        setDrafts(files);
        setError(cause instanceof Error ? cause.message : 'The assistant could not reply');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      } finally {
        setPending(null);
        setSending(false);
      }
    },
    [chat, drafts, thinking],
  );

  const attach = useCallback(
    async (pick: () => Promise<DraftAttachment[]>) => {
      setAttaching(true);
      try {
        const picked = await pick();
        if (picked.length) {
          setDrafts((current) => [...current, ...picked].slice(0, MAX_ATTACHMENTS));
          void Haptics.selectionAsync();
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not attach that');
      } finally {
        setAttaching(false);
      }
    },
    [],
  );

  // The usual iOS choice: camera, photo library or Files.
  const openAttachMenu = useCallback(() => {
    Keyboard.dismiss();
    const room = MAX_ATTACHMENTS - drafts.length;
    const choices = [
      { label: 'Take Photo', pick: takePhoto },
      { label: 'Photo Library', pick: () => choosePhotos(room) },
      { label: 'Choose File', pick: chooseFiles },
    ];
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [...choices.map((choice) => choice.label), 'Cancel'], cancelButtonIndex: choices.length },
        (index) => {
          const choice = choices[index];
          if (choice) void attach(choice.pick);
        },
      );
    } else {
      Alert.alert('Attach', undefined, [
        ...choices.map((choice) => ({ text: choice.label, onPress: () => void attach(choice.pick) })),
        { text: 'Cancel', style: 'cancel' as const },
      ]);
    }
  }, [attach, drafts.length]);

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

  const canSend = Boolean(input.trim() || drafts.length) && !thinking && !attaching && Boolean(chat);
  const canAttach = !thinking && !attaching && Boolean(chat) && drafts.length < MAX_ATTACHMENTS;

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
                    <Suggestions disabled={!chat} onPick={(question) => void send(question)} />
                  </View>
                ) : null}

                {messages.map((message) => (
                  <Message key={message.id} message={message} />
                ))}
                {streaming ? <Message live message={{ id: 'streaming', role: 'assistant', content: streaming, created_at: '' }} /> : null}
                {thinking ? <Status text={activityLabel(live, Boolean(streaming))} /> : null}

                {shownError ? (
                  <View style={styles.error}>
                    <Ionicons color={AppColors.danger} name="alert-circle-outline" size={16} />
                    <Text style={styles.errorText}>{shownError}</Text>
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
                {drafts.length ? (
                  <Drafts drafts={drafts} onRemove={(key) => setDrafts((current) => current.filter((draft) => draft.key !== key))} />
                ) : null}
                <View style={styles.composerRow}>
                  <Pressable
                    accessibilityHint="Take a photo, or attach photos or files"
                    accessibilityLabel="Attach"
                    accessibilityRole="button"
                    disabled={!canAttach}
                    hitSlop={6}
                    onPress={openAttachMenu}
                    style={({ pressed }) => [styles.attach, !canAttach && styles.attachDisabled, pressed && styles.pressed]}>
                    {attaching ? (
                      <ActivityIndicator color={AppColors.textSecondary} size="small" />
                    ) : (
                      <Ionicons color={AppColors.text} name="add" size={26} />
                    )}
                  </Pressable>
                  <TextInput
                    ref={inputRef}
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
                </View>
              </ComposerSurface>
            </BorderBeam>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

/** A message; under a finished answer, a button shares all of it (`live`: the answer still being written). */
function Message({ message, live = false }: { message: ChatMessage; live?: boolean }) {
  if (message.role === 'user') {
    return (
      <View style={styles.userRow}>
        {message.attachments?.length ? <SentAttachments attachments={message.attachments} /> : null}
        {message.content ? (
          <View style={styles.userBubble}>
            <Prose style={styles.userText} text={message.content} />
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={styles.answer}>
      <Markdown text={message.content} />
      {live || !message.content ? null : (
        <Pressable
          accessibilityLabel="Copy or share this answer"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => shareMessage(message.content)}
          style={({ pressed }) => [styles.share, pressed && styles.pressed]}>
          <Ionicons color={AppColors.textTertiary} name="share-outline" size={16} />
        </Pressable>
      )}
    </View>
  );
}

/** The share sheet (it has Copy) with a message's text; charts are left out. */
function shareMessage(content: string) {
  const text = content
    .replace(/```html[\s\S]*?(?:```|$)/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) return;
  void Haptics.selectionAsync();
  void Share.share({ message: text });
}

/** The questions an empty chat offers; a tap asks one. */
function Suggestions({ disabled, onPick }: { disabled: boolean; onPick: (question: string) => void }) {
  const suggestions = useSuggestions();
  return (
    <View style={styles.suggestions}>
      {suggestions.map((suggestion) => (
        <Pressable
          accessibilityHint="Asks this"
          accessibilityRole="button"
          disabled={disabled}
          key={suggestion}
          onPress={() => {
            void Haptics.selectionAsync();
            onPick(suggestion);
          }}
          style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]}>
          <Text style={styles.suggestionText}>{suggestion}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * Three questions for an empty chat, drawn from the ledger: how the last 30
 * days compare with the 30 before, a chart of the biggest category, and net
 * worth. Plain ones until the ledger has loaded.
 */
function useSuggestions(): string[] {
  const { home, db } = useDabloons();
  const rows = useSpendRows(db);
  return useMemo(() => {
    let change = 'Where did my money go in the last 30 days?';
    if (home && home.last30.previous > 0) {
      const pct = Math.round(((home.last30.total - home.last30.previous) / home.last30.previous) * 100);
      if (pct >= 5) change = `What pushed my spending up ${pct}%?`;
      else if (pct <= -5) change = `What made my spending drop ${-pct}%?`;
    }
    let chart = 'Chart my spending by month';
    const since = home?.last30.since;
    if (rows && since) {
      const byCategory = new Map<string, number>();
      for (const row of rows) {
        const category = row.account.split(':')[1];
        if (row.root === 'expenses' && category && row.date >= since) byCategory.set(category, (byCategory.get(category) ?? 0) + row.amount);
      }
      const top = [...byCategory].sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] > 0) chart = `Chart my spending on ${top[0]} by month`;
    }
    return [change, chart, 'How has my net worth changed this year?'];
  }, [home, rows]);
}

const isImage = (mimeType: string) => mimeType.startsWith('image/') && mimeType !== 'image/heic';

/** What a message was sent with: photos as thumbnails (a tap opens them full screen), other files as chips. */
function SentAttachments({ attachments }: { attachments: ChatAttachment[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const photos = attachments
    .filter((attachment) => isImage(attachment.mimeType))
    .map((attachment) => ({
      key: attachment.id,
      name: attachment.name,
      source: attachment.uri ? { uri: attachment.uri } : attachmentSource(attachment.id),
    }));
  return (
    <View style={styles.sentAttachments}>
      {open !== null ? <PhotoViewer onClose={() => setOpen(null)} photos={photos} start={open} /> : null}
      {attachments.map((attachment) =>
        isImage(attachment.mimeType) ? (
          <Pressable
            accessibilityLabel={`Photo ${attachment.name}`}
            accessibilityRole="imagebutton"
            key={attachment.id}
            onPress={() => setOpen(photos.findIndex((photo) => photo.key === attachment.id))}>
            <Image source={photos.find((photo) => photo.key === attachment.id)!.source} style={styles.sentImage} />
          </Pressable>
        ) : (
          <FileChip key={attachment.id} mimeType={attachment.mimeType} name={attachment.name} size={attachment.size} />
        ),
      )}
    </View>
  );
}

/** The attachments waiting in the composer, each with a button to take it out. */
function Drafts({ drafts, onRemove }: { drafts: DraftAttachment[]; onRemove: (key: string) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const photos = drafts
    .filter((draft) => draft.image && isImage(draft.mimeType))
    .map((draft) => ({ key: draft.key, name: draft.name, source: { uri: draft.uri } }));
  return (
    <ScrollView contentContainerStyle={styles.drafts} horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}>
      {open !== null ? <PhotoViewer onClose={() => setOpen(null)} photos={photos} start={open} /> : null}
      {drafts.map((draft) => (
        <View key={draft.key} style={styles.draft}>
          {draft.image && isImage(draft.mimeType) ? (
            <Pressable
              accessibilityLabel={`Photo ${draft.name}`}
              accessibilityRole="imagebutton"
              onPress={() => setOpen(photos.findIndex((photo) => photo.key === draft.key))}>
              <Image source={{ uri: draft.uri }} style={styles.draftImage} />
            </Pressable>
          ) : (
            <FileChip mimeType={draft.mimeType} name={draft.name} size={draft.size} />
          )}
          <Pressable
            accessibilityLabel={`Remove ${draft.name}`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => onRemove(draft.key)}
            style={({ pressed }) => [styles.draftRemove, pressed && styles.pressed]}>
            <Ionicons color={AppColors.text} name="close" size={13} />
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

function FileChip({ name, mimeType, size }: { name: string; mimeType: string; size: number }) {
  const icon = mimeType === 'application/pdf' ? 'document-text-outline' : mimeType.startsWith('image/') ? 'image-outline' : 'document-outline';
  return (
    <View accessibilityLabel={`File ${name}, ${fileSize(size)}`} accessible style={styles.fileChip}>
      <View style={styles.fileIcon}>
        <Ionicons color={AppColors.text} name={icon} size={18} />
      </View>
      <View style={styles.fileCopy}>
        <Text numberOfLines={1} style={styles.fileName}>
          {name}
        </Text>
        <Text style={styles.fileSize}>{fileSize(size)}</Text>
      </View>
    </View>
  );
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
  suggestions: { alignItems: 'center', gap: 8, marginTop: 28 },
  suggestion: {
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  suggestionText: { color: AppColors.textSecondary, fontSize: 15, textAlign: 'center' },
  userRow: { alignItems: 'flex-end', gap: 6 },
  answer: { gap: 10 },
  share: { alignSelf: 'flex-start', paddingVertical: 2 },
  sentAttachments: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end', maxWidth: '84%' },
  sentImage: { backgroundColor: AppColors.surfaceElevated, borderRadius: 16, height: 132, width: 132 },
  drafts: { gap: 8, paddingBottom: 6, paddingHorizontal: 4, paddingTop: 4 },
  draft: { paddingRight: 6, paddingTop: 6 },
  draftImage: { backgroundColor: AppColors.surfaceElevated, borderRadius: 12, height: 64, width: 64 },
  draftRemove: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderColor: AppColors.border,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    height: 22,
    justifyContent: 'center',
    position: 'absolute',
    right: 0,
    top: 0,
    width: 22,
  },
  fileChip: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderColor: AppColors.border,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    height: 64,
    paddingHorizontal: 10,
    width: 190,
  },
  fileIcon: { alignItems: 'center', backgroundColor: AppColors.surface, borderRadius: 8, height: 36, justifyContent: 'center', width: 36 },
  fileCopy: { flex: 1, gap: 2 },
  fileName: { color: AppColors.text, fontSize: 13, fontWeight: '600' },
  fileSize: { color: AppColors.textTertiary, fontSize: 12 },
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
  composer: { borderRadius: 25, minHeight: 52, overflow: 'hidden', padding: 6 },
  composerRow: { alignItems: 'flex-end', flexDirection: 'row' },
  attach: { alignItems: 'center', borderRadius: 20, height: 40, justifyContent: 'center', width: 40 },
  attachDisabled: { opacity: 0.4 },
  composerFallback: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderWidth: StyleSheet.hairlineWidth },
  input: { color: AppColors.text, flex: 1, fontSize: 16, lineHeight: 21, maxHeight: 112, minHeight: 40, paddingBottom: 9, paddingLeft: 4, paddingTop: 9 },
  send: { alignItems: 'center', backgroundColor: AppColors.accent, borderRadius: 20, height: 40, justifyContent: 'center', width: 40 },
  sendDisabled: { backgroundColor: AppColors.surfaceElevated, opacity: 0.55 },
  pressed: { opacity: 0.6, transform: [{ scale: 0.97 }] },
});
