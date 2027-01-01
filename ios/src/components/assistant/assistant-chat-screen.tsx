import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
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
  type TextInputInstance,
  View,
} from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { BorderBeam } from '@/components/assistant/border-beam';
import { ChatDrawer, confirmDelete } from '@/components/assistant/chat-drawer';
import { ChatIcon } from '@/components/assistant/chat-icon';
import type { SendReply } from '@/components/assistant/interactive-reply';
import { Markdown, Prose } from '@/components/assistant/markdown';
import { PhotoViewer } from '@/components/assistant/photo-viewer';
import { useChat } from '@/components/assistant/use-chat';
import { AppColors } from '@/constants/theme';
import { attachmentSource } from '@/lib/api';
import {
  canScan,
  chooseFiles,
  choosePhotos,
  type DraftAttachment,
  fileSize,
  MAX_ATTACHMENTS,
  scanDocument,
  takePhoto,
} from '@/lib/attachments';
import {
  composerFocused,
  setComposerDrafts as setDrafts,
  setComposerText as setInput,
  shareErrorShown,
  useComposerDrafts,
} from '@/lib/composer-drafts';
import { previewFile, type PreviewAttachment } from '@/lib/file-preview';
import { useSpendRows } from '@/lib/spend-tree';
import type { ChatAttachment, ChatMessage, LiveFrame } from '@/lib/types';
import { useDabloons } from '@/state/dabloons';

/** How far past the end to pull before offering to delete this chat. */
const CLEAR_PULL = 84;

/**
 * The AI tab: the selected chat with the ledger agent. While it works, the
 * composer's border carries a moving rainbow and a single quiet line says
 * what it is doing; answers stream in as markdown. The +
 * in the composer attaches a photo (camera or library) or a file; photos and
 * files shared from another app's share sheet land there too. Text selects
 * like any iOS text (handles and all); the button under an answer shares all
 * of it (the share sheet has Copy); a soft tick says an answer is done; an
 * empty chat offers three questions drawn from the ledger.
 */
export function AssistantChatScreen() {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const model = useChat();
  const { chat, live, outgoing, send, retry, dismiss, control, controlling, error, setError, connectionError } = model;
  const { text: input, drafts, focusPending, error: shareError } = useComposerDrafts();
  const [attaching, setAttaching] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const submitted = useRef<string | null>(null);
  const [armed, setArmed] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);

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

  const ready = Boolean(chat) && !model.changing;
  const running = Boolean(chat?.running);
  const queued = chat?.queued ?? [];
  const uploads = outgoing.filter((item) => !item.error);
  const steer = running || uploads.length > 1 ? uploads.at(-1)?.message.id : undefined;
  const forceId = steer ?? queued.at(-1)?.id;
  const thinking = running && !connectionError;
  // A soft tick when the agent finishes an answer.
  const wasRunning = useRef<string | null>(null);
  useEffect(() => {
    if (wasRunning.current === chat?.id && !running && !chat?.paused) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    wasRunning.current = running ? chat?.id ?? null : null;
  }, [running, chat?.id, chat?.paused]);
  const streaming = running && live?.text ? live.text : '';
  const messages = chat?.messages ?? [];
  const replyTarget = ready && !running && !chat?.paused && !queued.length && !outgoing.length ? messages.at(-1)?.id : undefined;
  const canClear = ready && messages.length > 0 && !running && !controlling && !outgoing.length;
  const shownError = error ?? shareError ?? connectionError;

  // A share can steer a running answer, too. Streaming frames must not reset the focus timer.
  useEffect(() => {
    if (!focusPending || !ready) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      composerFocused();
    }, 350);
    return () => clearTimeout(timer);
  }, [focusPending, ready]);

  // Two Return events can reach JS before the cleared field has rendered.
  useEffect(() => {
    submitted.current = null;
  }, [input, drafts, chat?.id]);

  const submit = (text: string) => {
    if (!chat || !ready || attaching) return;
    const content = text.trim();
    if (submitted.current || (!content && !drafts.length)) {
      const id = submitted.current ?? forceId;
      if (id) control('force', id);
      return;
    }
    const sent = send(content, drafts);
    if (!sent) return;
    submitted.current = sent;
    inputRef.current?.clear();
    setInput(chat.id, '');
    setDrafts([]);
    shareErrorShown();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const attach = useCallback(
    async (pick: () => Promise<DraftAttachment[]>) => {
      setAttaching(true);
      try {
        const picked = await pick();
        if (picked.length) {
          setDrafts((current) => {
            if (current.length + picked.length > MAX_ATTACHMENTS) throw new Error(`Attach up to ${MAX_ATTACHMENTS} files per message.`);
            return [...current, ...picked];
          });
          setError(null);
          void Haptics.selectionAsync();
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not attach that');
      } finally {
        setAttaching(false);
      }
    },
    [setError],
  );

  const openAttachMenu = useCallback(() => {
    Keyboard.dismiss();
    const room = MAX_ATTACHMENTS - drafts.length;
    const choices = [
      ...(canScan ? [{ label: 'Scan Document', pick: () => scanDocument(room) }] : []),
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

  const clearChat = () => {
    if (!canClear || !chat) return;
    const title = model.sessions?.find((row) => row.id === chat.id)?.title ?? 'This chat';
    confirmDelete(chat.id, title, model.deleteChat);
  };

  // A pull can only open the confirmation, never delete on its own.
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
        scheduleOnRN(onArmed, next);
      }
    },
    onEndDrag: () => {
      if (!armedValue.value) return;
      armedValue.value = false;
      scheduleOnRN(onArmed, false);
      scheduleOnRN(clearChat);
    },
  });
  const hintStyle = useAnimatedStyle(() => ({
    height: pull.value,
    opacity: interpolate(pull.value, [16, CLEAR_PULL * 0.7], [0, 1], 'clamp'),
  }));

  const hasDraft = Boolean(input.trim() || drafts.length);
  // Stop leaves queued messages intact. The normal send arrow can send them when idle.
  const sendQueued = !hasDraft && Boolean(forceId);
  const force = running && sendQueued;
  const canSend = ready && !attaching && (hasDraft || (sendQueued && !controlling));
  const canAttach = ready && !attaching && drafts.length < MAX_ATTACHMENTS;

  return (
    <View style={styles.screen}>
      <ChatDrawer attaching={attaching} focus={() => requestAnimationFrame(() => inputRef.current?.focus())} hasDraft={hasDraft} model={model}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.fill}>
          {!chat && !shownError ? (
            <View style={styles.center}>
              <ActivityIndicator color={AppColors.textSecondary} />
            </View>
          ) : (
            <View style={styles.fill}>
              <Animated.ScrollView
                key={chat?.id}
                alwaysBounceVertical
                contentContainerStyle={styles.messages}
                keyboardDismissMode="interactive"
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: running || outgoing.length > 0 })}
                onScroll={onScroll}
                ref={scrollRef}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}>
                {!messages.length && !running && !outgoing.length && !queued.length ? (
                  <View style={[styles.welcome, keyboardVisible && styles.welcomeCompact]}>
                    <Image accessible={false} source={require('../../../assets/images/penny.png')}
                      style={[styles.penny, keyboardVisible && styles.pennyCompact]} />
                    <Text style={styles.welcomeTitle}>What’s on your mind?</Text>
                    {!keyboardVisible ? <Text style={styles.welcomeCopy}>Ask about your money</Text> : null}
                    <Suggestions disabled={!ready || attaching || hasDraft} onPick={submit} />
                  </View>
                ) : null}

                {messages.map((message) => (
                  <Message
                    key={`${chat?.id}:${message.id}`}
                    message={message}
                    onReply={message.id === replyTarget ? (reply) => send(reply, [], message.id) : undefined}
                  />
                ))}
                {streaming ? <Message live message={{ id: 'streaming', role: 'assistant', content: streaming, created_at: '' }} /> : null}
                {thinking ? <Status text={activityLabel(live, Boolean(streaming))} /> : null}
                {queued.map((message) => (
                  <View key={message.id} style={styles.delivery}>
                    <Message message={message} />
                    <Text style={[styles.status, styles.deliveryLabel]}>Queued</Text>
                  </View>
                ))}
                {outgoing.map((item) => (
                  <View key={item.message.id} style={styles.delivery}>
                    <Message message={item.message} local />
                    {item.error ? (
                      <View style={styles.error}>
                        <Text style={styles.errorText}>{item.error}</Text>
                        <Pressable accessibilityLabel="Retry sending message" accessibilityRole="button" hitSlop={8} onPress={() => retry(item)}>
                          <Text style={styles.toastAction}>Retry</Text>
                        </Pressable>
                        <Pressable accessibilityLabel="Discard unsent message" accessibilityRole="button" hitSlop={8} onPress={() => dismiss(item.message.id)}>
                          <ChatIcon color={AppColors.textSecondary} name="close" size={16} />
                        </Pressable>
                      </View>
                    ) : <Text style={[styles.status, styles.deliveryLabel]}>Sending…</Text>}
                  </View>
                ))}

                {shownError ? (
                  <View style={styles.error}>
                    <ChatIcon color={AppColors.danger} name="alert-circle-outline" size={16} />
                    <Text style={styles.errorText}>{shownError}</Text>
                  </View>
                ) : null}
              </Animated.ScrollView>

              <Animated.View pointerEvents="none" style={[styles.pullHint, hintStyle]}>
                <ChatIcon
                  color={armed ? AppColors.text : AppColors.textTertiary}
                  name={armed ? 'trash-outline' : 'arrow-up'}
                  size={15}
                />
                <Text style={[styles.pullHintText, armed && styles.pullHintArmed]}>
                  {armed ? 'Release to confirm deletion' : 'Pull to delete chat'}
                </Text>
              </Animated.View>
            </View>
          )}

          <View style={[styles.composerArea, { paddingBottom: keyboardVisible ? 8 : 92 }]}>
            <BorderBeam active={thinking} borderRadius={25} colorVariant="colorful" size="line" strength={0.7} style={styles.beam}>
              <ComposerSurface>
                {chat && drafts.length ? (
                  <Drafts drafts={drafts} onRemove={(key) => setDrafts((current) => current.filter((draft) => draft.key !== key))} />
                ) : null}
                <View style={styles.composerRow}>
                  <Pressable
                    accessibilityHint={canScan ? 'Scan a document, take a photo, or attach photos or files' : 'Take a photo, or attach photos or files'}
                    testID="chat-attach"
                    accessibilityLabel="Attach"
                    accessibilityRole="button"
                    disabled={!canAttach}
                    hitSlop={6}
                    onPress={openAttachMenu}
                    style={({ pressed }) => [styles.attach, !canAttach && styles.attachDisabled, pressed && styles.pressed]}>
                    {attaching ? (
                      <ActivityIndicator color={AppColors.textSecondary} size="small" />
                    ) : (
                      <ChatIcon color={AppColors.text} name="add" size={21} />
                    )}
                  </Pressable>
                  <TextInput
                    key={chat?.id}
                    ref={inputRef}
                    accessibilityLabel="Message Penny"
                    editable={ready}
                    enablesReturnKeyAutomatically={false}
                    maxLength={4000}
                    multiline
                    onChangeText={(text) => { if (chat) setInput(chat.id, text); }}
                    onSubmitEditing={({ nativeEvent }) => submit(nativeEvent.text)}
                    returnKeyType="send"
                    submitBehavior="submit"
                    placeholder={running && !force ? 'Add a message' : 'Message'}
                    placeholderTextColor={AppColors.textTertiary}
                    style={styles.input}
                    value={chat ? input : ''}
                  />
                  {running ? (
                    <Pressable
                      accessibilityLabel="Stop response"
                      accessibilityRole="button"
                      disabled={Boolean(controlling)}
                      onPress={() => control('stop')}
                      style={({ pressed }) => [styles.send, pressed && styles.pressed]}>
                      <View style={styles.stopIcon} />
                    </Pressable>
                  ) : null}
                  {hasDraft || force || !running ? (
                    <Pressable
                      accessibilityLabel={sendQueued ? 'Send queued messages now' : running ? 'Queue message' : 'Send message'}
                      accessibilityHint={force ? 'Interrupts this answer and uses all queued messages' : running ? 'Press Send again to interrupt and send now' : undefined}
                      accessibilityRole="button"
                      disabled={!canSend}
                      onPress={() => submit(input)}
                      style={({ pressed }) => [styles.send, running && styles.afterControl, force && styles.force, canSend ? styles.sendReady : styles.sendDisabled, pressed && canSend && styles.pressed]}>
                      {force ? (
                        <Text style={styles.forceText}>{controlling === 'force' ? 'Sending…' : 'Send now'}</Text>
                      ) : (
                        <ChatIcon color={canSend ? AppColors.accentText : AppColors.textSecondary} name="arrow-up" size={19} />
                      )}
                    </Pressable>
                  ) : null}
                </View>
              </ComposerSurface>
            </BorderBeam>
          </View>
        </KeyboardAvoidingView>
      </ChatDrawer>
    </View>
  );
}

/** A message; under a finished answer, a button shares all of it (`live`: the answer still being written). */
function Message({ message, live = false, local = false, onReply }: { message: ChatMessage; live?: boolean; local?: boolean; onReply?: SendReply }) {
  if (message.role === 'user') {
    return (
      <View style={styles.userRow}>
        {message.attachments?.length ? <SentAttachments attachments={message.attachments} local={local} /> : null}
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
      <Markdown text={message.content} onReply={onReply} />
      {live || !message.content ? null : (
        <Pressable
          accessibilityLabel="Copy or share this answer"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => shareMessage(message.content)}
          style={({ pressed }) => [styles.share, pressed && styles.pressed]}>
          <ChatIcon color={AppColors.textTertiary} name="share-outline" size={16} />
        </Pressable>
      )}
    </View>
  );
}

/** Share only the prose, not the source of charts or controls. */
function shareMessage(content: string) {
  const text = content
    .replace(/(`{3,}|~{3,})[ \t]*(?:html|ui)\b[\s\S]*?(?:\1|$)/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) return;
  void Haptics.selectionAsync();
  void Share.share({ message: text });
}

const suggestionIcons = ['pie-chart-outline', 'bar-chart-outline', 'trending-up-outline'] as const;

function Suggestions({ disabled, onPick }: { disabled: boolean; onPick: (question: string) => void }) {
  const questions = useSuggestions();
  return (
    <View style={styles.suggestions}>
      {questions.map((question, index) => (
        <Pressable
          key={suggestionIcons[index]}
          testID={`chat-suggestion-${index}`}
          accessibilityHint="Send this question" accessibilityLabel={question} accessibilityRole="button"
          disabled={disabled} onPress={() => onPick(question)}
          style={({ pressed }) => [styles.ask, (pressed || disabled) && styles.pressed]}>
          <ChatIcon color={AppColors.coin} name={suggestionIcons[index]} size={21} />
          <View style={[styles.questionRow, index > 0 && styles.questionDivider]}>
            <Text style={styles.suggestionText}>{question}</Text>
            <ChatIcon name="arrow-up-outline" color={AppColors.textSecondary} size={16} />
          </View>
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
function SentAttachments({ attachments, local }: { attachments: ChatAttachment[]; local: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const photos = attachments
    .filter((attachment) => isImage(attachment.mimeType))
    .map((attachment) => ({
      key: attachment.id,
      name: attachment.name,
      source: local && attachment.uri ? { uri: attachment.uri } : attachmentSource(attachment.id),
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
          <FileChip key={attachment.id} attachment={local ? attachment : { ...attachment, uri: undefined }} />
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
            <FileChip attachment={draft} />
          )}
          <Pressable
            accessibilityLabel={`Remove ${draft.name}`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => onRemove(draft.key)}
            style={({ pressed }) => [styles.draftRemove, pressed && styles.pressed]}>
            <ChatIcon color={AppColors.text} name="close" size={11} />
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

function FileChip({ attachment }: { attachment: PreviewAttachment }) {
  const { name, mimeType, size } = attachment;
  const icon = mimeType === 'application/pdf' ? 'document-text-outline' : mimeType.startsWith('image/') ? 'image-outline' : 'document-outline';
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useFocusEffect(useCallback(() => () => request.current?.abort(), []));

  async function open() {
    if (request.current) return;
    Keyboard.dismiss();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const supported = await previewFile(attachment, controller.signal);
      if (supported === false && !controller.signal.aborted) Alert.alert('Preview unavailable', 'Quick Look can’t display this file.');
    } catch {
      if (!controller.signal.aborted) Alert.alert('Couldn’t open file', 'Check that the file is still available and try again.');
    } finally {
      request.current = null;
      setBusy(false);
    }
  }

  const previewable = Platform.OS === 'ios';
  return (
    <Pressable
      accessibilityLabel={`${previewable ? 'Preview' : 'File'} ${name}, ${fileSize(size)}`}
      accessibilityRole={previewable ? 'button' : 'text'}
      accessibilityState={{ busy }}
      disabled={!previewable || busy}
      onPress={open}
      testID={`chat-file-${'id' in attachment ? attachment.id : attachment.key}`}
      style={({ pressed }) => [styles.fileChip, pressed && styles.pressed]}>
      <View style={styles.fileIcon}>
        {busy ? <ActivityIndicator size="small" color={AppColors.text} /> : <ChatIcon color={AppColors.text} name={icon} size={18} />}
      </View>
      <View style={styles.fileCopy}>
        <Text numberOfLines={1} style={styles.fileName}>
          {name}
        </Text>
        <Text style={styles.fileSize}>{fileSize(size)}</Text>
      </View>
    </Pressable>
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
  messages: { flexGrow: 1, gap: 22, paddingBottom: 20, paddingHorizontal: 20, paddingTop: 16 },
  welcome: { flexGrow: 1, gap: 6, justifyContent: 'center', paddingVertical: 16 },
  welcomeCompact: { paddingVertical: 0 },
  penny: { alignSelf: 'center', width: 108, height: 108, borderRadius: 27, borderCurve: 'continuous', marginBottom: 16 },
  pennyCompact: { width: 44, height: 44, borderRadius: 11, marginBottom: 4 },
  welcomeTitle: { color: AppColors.text, fontSize: 21, fontWeight: '500', letterSpacing: -0.4, textAlign: 'center' },
  welcomeCopy: { color: AppColors.textSecondary, fontSize: 18, textAlign: 'center' },
  suggestions: { marginTop: 20, alignSelf: 'center', width: '100%', maxWidth: 460, backgroundColor: AppColors.surfaceElevated, borderRadius: 22, borderCurve: 'continuous' },
  ask: { alignItems: 'center', flexDirection: 'row', gap: 13, paddingHorizontal: 16 },
  questionRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 62, paddingVertical: 12 },
  questionDivider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  suggestionText: { flex: 1, color: AppColors.text, fontSize: 16, lineHeight: 21 },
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
  delivery: { gap: 5 },
  deliveryLabel: { textAlign: 'right', paddingRight: 4 },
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
  toastAction: { color: AppColors.text, fontSize: 14, fontWeight: '700' },
  beam: { width: '100%' },
  composer: { borderRadius: 25, minHeight: 52, overflow: 'hidden', padding: 6 },
  composerRow: { alignItems: 'flex-end', flexDirection: 'row' },
  attach: { alignItems: 'center', borderRadius: 20, height: 40, justifyContent: 'center', width: 40 },
  attachDisabled: { opacity: 0.4 },
  composerFallback: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderWidth: StyleSheet.hairlineWidth },
  input: { color: AppColors.text, flex: 1, fontSize: 16, lineHeight: 21, maxHeight: 112, minHeight: 40, paddingBottom: 9, paddingLeft: 4, paddingTop: 9 },
  send: { alignItems: 'center', backgroundColor: AppColors.accent, borderRadius: 20, height: 40, justifyContent: 'center', width: 40 },
  stopIcon: { backgroundColor: AppColors.accentText, borderRadius: 3, height: 14, width: 14 },
  afterControl: { marginLeft: 4 },
  force: { paddingHorizontal: 12, width: 'auto' },
  forceText: { color: AppColors.accentText, fontSize: 14, fontWeight: '600' },
  sendReady: { backgroundColor: AppColors.coin },
  sendDisabled: { backgroundColor: AppColors.surfaceElevated, opacity: 0.55 },
  pressed: { opacity: 0.6, transform: [{ scale: 0.97 }] },
});
