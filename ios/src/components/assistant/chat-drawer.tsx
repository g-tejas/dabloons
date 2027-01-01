import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useContext, useEffect, useEffectEvent, useRef, useState, type PropsWithChildren } from 'react';
import {
  AccessibilityInfo, ActionSheetIOS, ActivityIndicator, Alert, AppState, FlatList, Keyboard, KeyboardAvoidingView, Platform,
  Pressable, StyleSheet, Text, TextInput, type TextInputInstance, useWindowDimensions, View,
} from 'react-native';
import DrawerLayout, {
  DrawerKeyboardDismissMode, DrawerState, type DrawerLayoutMethods,
} from 'react-native-gesture-handler/ReanimatedDrawerLayout';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ChatDrawerVisibility } from '@/components/app-tabs';
import { ChatIcon } from '@/components/assistant/chat-icon';
import type { useChat } from '@/components/assistant/use-chat';
import { AppColors as C } from '@/constants/theme';
import { dabloonsApi } from '@/lib/api';
import type { ChatSummary } from '@/lib/types';
import { useDabloons } from '@/state/dabloons';

type Model = ReturnType<typeof useChat>;

function failure(cause: unknown) {
  Alert.alert('Could not update chats', cause instanceof Error ? cause.message : 'Please try again.');
}

/** Both the pull gesture and a row's Delete action confirm the exact same session ID. */
export function confirmDelete(id: string, title: string, remove: Model['deleteChat']) {
  Keyboard.dismiss();
  Alert.alert('Delete chat?', `“${title}” and its attachments will be permanently deleted on all devices. Your ledger won’t change.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void remove(id).catch(failure) },
  ]);
}

function Surface({ children }: PropsWithChildren) {
  return isGlassEffectAPIAvailable() ? (
    <GlassView colorScheme="dark" glassEffectStyle="regular" style={s.surface} tintColor={C.glassTint}>{children}</GlassView>
  ) : <View style={[s.surface, s.fallback]}>{children}</View>;
}

/** Keep the material behind the list, not on its text or touch targets. */
function DrawerBackdrop() {
  const [reduceTransparency, setReduceTransparency] = useState(true);
  useEffect(() => {
    if (!isGlassEffectAPIAvailable() || !isLiquidGlassAvailable()) return;
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setReduceTransparency, () => setReduceTransparency(true));
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency);
    return () => subscription.remove();
  }, []);

  return reduceTransparency ? (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.opaque]} />
  ) : (
    <GlassView pointerEvents="none" colorScheme="dark" glassEffectStyle="regular" tintColor={C.drawerTint} style={StyleSheet.absoluteFill} />
  );
}

type DrawerProps = PropsWithChildren<{ model: Model; hasDraft: boolean; focus: () => void; attaching: boolean }>;

export function ChatDrawer({ model, hasDraft, focus, attaching, children }: DrawerProps) {
  const { width } = useWindowDimensions();
  const drawer = useRef<DrawerLayoutMethods>(null);
  const nameField = useRef<TextInputInstance>(null);
  const setCovered = useContext(ChatDrawerVisibility);
  const [visible, setVisible] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [rename, setRename] = useState<{ id: string; text: string } | null>(null);
  const { chat, sessions, refreshHistory, historyError, changing, outgoing } = model;
  const { unreadChats } = useDabloons();
  const focused = useIsFocused();
  const { chatId: target } = useLocalSearchParams<{ chatId?: string }>();
  const active = sessions?.find((row) => row.id === chat?.id);
  const busy = changing || attaching;
  const isBlank = chat && !chat.messages.length && !chat.queued.length && !chat.running && !outgoing.length
    && (!active || active.empty);
  const afterClose = useRef<(() => void) | undefined>(undefined);

  useEffect(() => () => setCovered(false), [setCovered]);
  useEffect(() => {
    if (!visible) return;
    void refreshHistory();
    const interval = setInterval(refreshHistory, 15000);
    return () => clearInterval(interval);
  }, [visible, refreshHistory, unreadChats]);

  // Selection persists when the tab is hidden. Acknowledge only the reply actually
  // loaded on the visible screen, never a newer one reported by the socket first.
  useEffect(() => {
    if (!chat || !focused || visible || changing || target || chat.running || AppState.currentState !== 'active') return;
    const entry = unreadChats[chat.id];
    if (entry && chat.messages.some((message) => message.role === 'assistant' && message.id === entry)) {
      void dabloonsApi.readChat(chat.id, entry).catch(() => {}); // Retry on reconnect.
    }
  }, [chat, focused, visible, changing, target, unreadChats]);

  const close = (then?: () => void) => {
    Keyboard.dismiss();
    afterClose.current = then;
    drawer.current?.closeDrawer();
  };
  const open = async (id?: string) => {
    if (busy) return;
    Keyboard.dismiss();
    try {
      const alreadyHere = id ? id === chat?.id : isBlank && !hasDraft;
      if (!alreadyHere && !(await model.openChat(id))) return;
      if (visible) close(id ? undefined : focus);
      else if (!id) focus();
    } catch (cause) {
      failure(cause);
    }
  };
  const openNotification = useEffectEvent((id: string) => void open(id));
  useEffect(() => {
    if (!focused || !target || busy) return;
    router.setParams({ chatId: undefined });
    openNotification(target);
  }, [focused, target, busy]);

  const saveTitle = async () => {
    if (!rename?.text.trim() || busy) return;
    try {
      if (await model.editChat(rename.id, { title: rename.text.trim() })) setRename(null);
    } catch (cause) {
      failure(cause);
    }
  };
  const options = (row: ChatSummary) => {
    if (busy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const remove = () => {
      if (row.id === chat?.id ? chat.running : row.running) {
        Alert.alert('This chat is still answering', 'Open the chat and tap Stop before deleting it.');
      } else {
        confirmDelete(row.id, row.title, model.deleteChat);
      }
    };
    const actions = [
      { text: row.pinned ? 'Unpin' : 'Pin', onPress: () => void model.editChat(row.id, { pinned: !row.pinned }).catch(failure) },
      { text: 'Rename', onPress: () => setRename({ id: row.id, text: row.title }) },
      { text: 'Delete', style: 'destructive' as const, onPress: remove },
    ];
    if (Platform.OS !== 'ios') return Alert.alert(row.title, undefined, actions, { cancelable: true });
    ActionSheetIOS.showActionSheetWithOptions({
      title: row.title, options: [...actions.map((action) => action.text), 'Cancel'],
      cancelButtonIndex: 3, destructiveButtonIndex: 2, userInterfaceStyle: 'dark',
    }, (index) => actions[index]?.onPress());
  };

  const needle = query.trim().toLocaleLowerCase();
  const matches = (sessions ?? []).filter(({ title }) => title.toLocaleLowerCase().includes(needle));
  const rows: (string | ChatSummary)[] = [];
  for (const pinned of [true, false]) {
    const group = matches.filter((row) => row.pinned === pinned);
    if (group.length) rows.push(pinned ? 'Pinned' : 'Chats', ...group);
  }
  const sidebar = () => (
    <SafeAreaView accessibilityViewIsModal={visible} accessibilityElementsHidden={!visible} onAccessibilityEscape={() => close()} style={s.fill}>
      <DrawerBackdrop />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.fill}>
        <View style={s.heading}>
          {rename || searching ? (
            <>
              <View style={s.field}>
                {!rename ? <ChatIcon name="search-outline" color={C.textSecondary} size={16} /> : null}
                <TextInput
                  accessibilityLabel={rename ? 'Chat name' : 'Search chat titles'} autoFocus clearButtonMode="while-editing"
                  autoCapitalize={rename ? 'sentences' : 'none'} autoCorrect={false}
                  ref={nameField}
                  onFocus={() => { if (rename) nameField.current?.setSelection(0, rename.text.length); }}
                  key={rename?.id ?? 'search'} maxLength={120} onChangeText={rename ? (text) => setRename({ ...rename, text }) : setQuery}
                  onSubmitEditing={rename ? saveTitle : Keyboard.dismiss} placeholder={rename ? 'Chat name' : 'Search chats'}
                  placeholderTextColor={C.textTertiary} returnKeyType={rename ? 'done' : 'search'} selectTextOnFocus={!!rename}
                  style={s.input} value={rename ? rename.text : query} />
              </View>
              {rename ? (
                <Pressable accessibilityLabel="Save chat name" accessibilityRole="button" disabled={!rename.text.trim() || busy} onPress={saveTitle} style={s.button}>
                  <ChatIcon name="checkmark" color={rename.text.trim() ? C.text : C.textTertiary} size={18} />
                </Pressable>
              ) : null}
            </>
          ) : <Text accessibilityRole="header" style={s.headingText}>Chat history</Text>}
          <Pressable accessibilityLabel={rename || searching ? 'Cancel' : 'Close chat history'} accessibilityRole="button" style={s.button}
            onPress={() => {
              if (rename) setRename(null);
              else if (searching) { setSearching(false); setQuery(''); }
              else close();
            }}>
            <ChatIcon name="close" color={C.textSecondary} size={18} />
          </Pressable>
        </View>
        {historyError ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Retry loading chats" onPress={refreshHistory} style={s.retry}>
            <Text style={s.retryText}>{historyError} · Retry</Text>
          </Pressable>
        ) : null}
        <FlatList
          contentContainerStyle={s.list} data={rows} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => typeof item === 'string' ? item : item.id} showsVerticalScrollIndicator={false}
          ListHeaderComponent={searching || rename ? undefined : (
            <Pressable accessibilityLabel="Agent instructions" accessibilityRole="button" onPress={() => close(() => router.push('/instructions'))}
              style={({ pressed }) => [s.shortcut, pressed && s.pressed]}>
              <ChatIcon color={C.text} name="book-outline" size={20} />
              <Text style={s.shortcutText}>Agent instructions</Text>
            </Pressable>
          )}
          ListEmptyComponent={historyError ? undefined : !sessions ? <ActivityIndicator color={C.textSecondary} style={s.placeholder} /> : (
            <Text style={s.placeholder}>{query.trim() ? 'No matching chats' : 'No chats yet'}</Text>
          )}
          renderItem={({ item }) => {
            if (typeof item === 'string') return <Text accessibilityRole="header" style={s.section}>{item}</Text>;
            const selected = item.id === chat?.id;
            const running = selected ? chat.running : item.running;
            return (
              <Pressable
                accessibilityLabel={unreadChats[item.id] ? `${item.title}, unread` : item.title} accessibilityHint="Touch and hold for chat options" accessibilityRole="button"
                accessibilityActions={[{ name: 'options', label: 'Chat options' }]}
                onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'options') options(item); }}
                accessibilityState={{ selected, busy: running }} disabled={busy || !!rename} testID={`chat-${item.id}`}
                onLongPress={() => options(item)} onPress={() => void open(item.id)}
                style={({ pressed }) => [s.row, selected && s.selected, pressed && s.pressed]}>
                <Text style={[s.rowText, selected && s.currentText]} numberOfLines={1}>{item.title}</Text>
                {unreadChats[item.id] ? <View style={[s.dot, s.unread]} /> : null}
                {running ? <View accessibilityLabel="Answering" style={s.dot} /> : null}
              </Pressable>
            );
          }} />
        {!searching && !rename ? (
          <View style={s.toolbar}>
            <Pressable accessibilityLabel="New chat" accessibilityRole="button" disabled={busy} onPress={() => void open()}
              style={({ pressed }) => [s.newButton, pressed && s.pressed]}>
              <ChatIcon color={C.accentText} name="create-outline" size={18} />
              <Text style={s.newText}>New</Text>
            </Pressable>
            {changing ? <ActivityIndicator color={C.textSecondary} /> : null}
            <Surface>
              <Pressable accessibilityLabel="Search chats" accessibilityRole="button" onPress={() => setSearching(true)} style={s.button}>
                <ChatIcon name="search-outline" color={C.text} size={19} />
              </Pressable>
              <Pressable accessibilityLabel="Settings" accessibilityRole="button" onPress={() => close(() => router.push('/settings'))} style={s.button}>
                <ChatIcon name="settings-outline" color={C.text} size={20} />
              </Pressable>
            </Surface>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );

  return (
    <DrawerLayout
      drawerBackgroundColor="transparent" drawerWidth={Math.min(width, 460)} edgeWidth={42}
      keyboardDismissMode={DrawerKeyboardDismissMode.ON_DRAG} overlayColor="rgba(0,0,0,0.22)"
      onDrawerStateChanged={(state, willOpen) => {
        const covered = state !== DrawerState.IDLE || willOpen;
        setVisible(covered);
        setCovered(covered);
      }}
      onDrawerClose={() => {
        setSearching(false); setQuery(''); setRename(null);
        afterClose.current?.();
        afterClose.current = undefined;
      }}
      ref={drawer} renderNavigationView={sidebar}>
      <SafeAreaView accessibilityElementsHidden={visible} edges={['top']} style={s.fill}>
        <View style={s.header}>
          <Surface>
            <Pressable accessibilityLabel="Open chat history" accessibilityRole="button" onPress={() => {
              Keyboard.dismiss(); void Haptics.selectionAsync(); drawer.current?.openDrawer();
            }} style={({ pressed }) => [s.button, pressed && s.pressed]}>
              <ChatIcon name="menu-outline" color={C.text} size={20} />
              {model.background ? <View style={[s.dot, s.badge]} /> : null}
            </Pressable>
          </Surface>
          {changing ? <ActivityIndicator style={s.fill} color={C.textSecondary} /> : (
            <Text accessibilityRole="header" numberOfLines={1} style={s.title}>{isBlank ? '' : active?.title}</Text>
          )}
          <Surface>
            <Pressable accessibilityLabel="New chat" accessibilityRole="button" disabled={!chat || busy} onPress={() => void open()}
              style={({ pressed }) => [s.button, pressed && s.pressed]}>
              <ChatIcon name="create-outline" color={C.text} size={19} />
            </Pressable>
          </Surface>
        </View>
        {children}
      </SafeAreaView>
    </DrawerLayout>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  opaque: { backgroundColor: C.background },
  header: { alignItems: 'center', flexDirection: 'row', height: 58, paddingHorizontal: 16, gap: 12 },
  title: { color: C.text, flex: 1, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  surface: { flexDirection: 'row', borderRadius: 24, overflow: 'hidden' },
  fallback: { backgroundColor: C.surfaceElevated, borderColor: C.border, borderWidth: StyleSheet.hairlineWidth },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.55 },
  heading: { flexDirection: 'row', alignItems: 'center', paddingLeft: 24, paddingRight: 12, height: 58 },
  headingText: { color: C.text, fontWeight: '600', fontSize: 24, letterSpacing: -0.6, flex: 1 },
  field: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 8, borderRadius: 20, backgroundColor: C.surfaceSelected, overflow: 'hidden' },
  input: { color: C.text, fontSize: 16, height: 42, flex: 1 },
  shortcut: { flexDirection: 'row', gap: 14, alignItems: 'center', minHeight: 52, paddingHorizontal: 14, marginTop: 10 },
  shortcutText: { color: C.text, fontWeight: '500', fontSize: 18 },
  list: { paddingHorizontal: 10, paddingBottom: 24 },
  section: { color: C.textSecondary, fontSize: 15, fontWeight: '600', marginTop: 28, marginBottom: 9, marginHorizontal: 14 },
  row: { flexDirection: 'row', gap: 10, minHeight: 48, alignItems: 'center', paddingHorizontal: 14, borderRadius: 16 },
  selected: { backgroundColor: C.surfaceSelected },
  rowText: { flexShrink: 1, fontSize: 16, lineHeight: 22, color: C.text },
  currentText: { fontWeight: '600' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.positive },
  unread: { backgroundColor: '#FF3B30' },
  badge: { position: 'absolute', top: 9, right: 8 },
  placeholder: { color: C.textSecondary, textAlign: 'center', marginTop: 42, fontSize: 16 },
  retry: { padding: 16 },
  retryText: { color: C.danger, fontSize: 14 },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24, paddingVertical: 12 },
  newButton: { paddingHorizontal: 20, gap: 8, alignItems: 'center', flexDirection: 'row', backgroundColor: C.accent, borderRadius: 24, height: 46 },
  newText: { color: C.accentText, fontSize: 16, fontWeight: '600' },
});
