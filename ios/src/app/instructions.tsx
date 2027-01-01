import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useNavigation } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  InputAccessoryView,
  Keyboard,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  Pressable,
  RefreshControl,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, FadeOut, FadeOutDown, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Markdown } from '@/components/assistant/markdown';
import { AppColors, Numerals } from '@/constants/theme';
import { ApiError, dabloonsApi, type AgentInstructions } from '@/lib/api';

/**
 * The agent's instructions (the server's --agent-md file): how it keeps the
 * ledger, plus the user's own rules. Read as a document with a pinned index of
 * its sections; Edit switches to the plain markdown, with a small toolbar over
 * the keyboard. Saving checks nobody (the agent, mostly) changed it meanwhile.
 */
export default function InstructionsScreen() {
  const navigation = useNavigation();
  const [doc, setDoc] = useState<AgentInstructions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const editing = draft !== null;
  const dirty = editing && doc !== null && draft !== doc.text;

  const load = useCallback(async () => {
    try {
      setDoc(await dabloonsApi.instructions());
      setLoadError(null);
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : 'Could not load the instructions');
    }
  }, []);

  useEffect(() => {
    let live = true;
    dabloonsApi
      .instructions()
      .then((loaded) => live && setDoc(loaded))
      .catch((cause: unknown) => live && setLoadError(cause instanceof Error ? cause.message : 'Could not load the instructions'));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  // Closing (button or swipe) with unsaved edits asks first.
  usePreventRemove(dirty, ({ data }) => {
    Alert.alert('Discard your changes?', 'Your edits to the instructions are not saved.', [
      { style: 'cancel', text: 'Keep editing' },
      { onPress: () => navigation.dispatch(data.action), style: 'destructive', text: 'Discard' },
    ]);
  });

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  function startEditing() {
    if (!doc) return;
    void Haptics.selectionAsync();
    setDraft(doc.text);
  }

  function cancelEditing() {
    if (!dirty) {
      setDraft(null);
      return;
    }
    Alert.alert('Discard your changes?', undefined, [
      { style: 'cancel', text: 'Keep editing' },
      { onPress: () => setDraft(null), style: 'destructive', text: 'Discard' },
    ]);
  }

  async function save(text: string, version: string) {
    Keyboard.dismiss();
    setSaving(true);
    try {
      const saved = await dabloonsApi.saveInstructions(text, version);
      setDoc(saved);
      setDraft(null);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setToast('Saved · the agent follows it from its next run');
    } catch (cause) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      if (cause instanceof ApiError && cause.status === 409) {
        Alert.alert('Changed while you were editing', 'The instructions were updated (probably by the agent) after you opened them.', [
          { style: 'cancel', text: 'Keep editing' },
          {
            onPress: () => {
              setDraft(null);
              void load();
            },
            style: 'destructive',
            text: 'Discard mine',
          },
          {
            onPress: () => {
              void dabloonsApi
                .instructions()
                .then((latest) => save(text, latest.version))
                .catch(() => undefined);
            },
            text: 'Overwrite',
          },
        ]);
      } else {
        Alert.alert('Could not save', cause instanceof Error ? cause.message : undefined);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView edges={['bottom']} style={styles.screen}>
      <View style={styles.bar}>
        {editing ? (
          <BarButton label="Cancel" onPress={cancelEditing} />
        ) : (
          <BarButton label="Close" onPress={() => router.back()} />
        )}
        <View style={styles.barTitle}>
          {editing ? (
            <>
              <Text style={styles.barTitleText}>Editing</Text>
              {dirty ? <Animated.View entering={FadeIn} exiting={FadeOut} style={styles.dirtyDot} /> : null}
            </>
          ) : null}
        </View>
        {editing ? (
          <Pressable
            accessibilityRole="button"
            disabled={!dirty || saving}
            onPress={() => doc && draft !== null && void save(draft, doc.version)}
            style={({ pressed }) => [styles.savePill, (!dirty || saving) && styles.disabled, pressed && styles.pressed]}>
            {saving ? <ActivityIndicator color={AppColors.accentText} size="small" /> : <Text style={styles.savePillText}>Save</Text>}
          </Pressable>
        ) : (
          <Pressable
            accessibilityLabel="Edit the instructions"
            accessibilityRole="button"
            disabled={!doc}
            onPress={startEditing}
            style={({ pressed }) => [styles.editPill, !doc && styles.disabled, pressed && styles.pressed]}>
            <Ionicons color={AppColors.text} name="create-outline" size={16} />
            <Text style={styles.editPillText}>Edit</Text>
          </Pressable>
        )}
      </View>

      {editing && draft !== null ? (
        <Editor onChange={setDraft} value={draft} />
      ) : doc ? (
        <Reader doc={doc} onRefresh={refresh} refreshing={refreshing} />
      ) : loadError ? (
        <View style={styles.center}>
          <Ionicons color={AppColors.textTertiary} name="cloud-offline-outline" size={30} />
          <Text style={styles.centerText}>{loadError}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load()} style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <Skeleton />
      )}

      {toast ? (
        <Animated.View entering={FadeInDown.duration(220)} exiting={FadeOutDown.duration(180)} pointerEvents="none" style={styles.toastRow}>
          <View style={styles.toast}>
            <Ionicons color={AppColors.positive} name="checkmark-circle" size={16} />
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        </Animated.View>
      ) : null}
    </SafeAreaView>
  );
}

// --- reading ---------------------------------------------------------------------------

type Outline = { title: string; intro: string; sections: { title: string; body: string }[] };

/** The document's `# title`, the text before the first `## `, and each `## ` section. */
function outline(text: string): Outline {
  const result: Outline = { title: 'Instructions', intro: '', sections: [] };
  const intro: string[] = [];
  let fenced = false;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (line.trim().startsWith('```')) fenced = !fenced;
    const h1 = !fenced && /^#\s+(.*)$/.exec(line);
    const h2 = !fenced && /^##\s+(.*)$/.exec(line);
    if (h1 && !result.sections.length && !intro.some((l) => l.trim())) result.title = h1[1].trim();
    else if (h2) result.sections.push({ title: h2[1].trim(), body: '' });
    else if (result.sections.length) result.sections[result.sections.length - 1].body += `${line}\n`;
    else intro.push(line);
  }
  result.intro = intro.join(' ').replace(/\s+/g, ' ').trim();
  return result;
}

function Reader({ doc, refreshing, onRefresh }: { doc: AgentInstructions; refreshing: boolean; onRefresh: () => void }) {
  const { title, intro, sections } = useMemo(() => outline(doc.text), [doc.text]);
  const words = useMemo(() => doc.text.split(/\s+/).filter(Boolean).length, [doc.text]);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const chipsRef = useRef<ScrollViewInstance>(null);
  const sectionY = useRef<number[]>([]);
  const chipX = useRef<number[]>([]);
  const [indexHeight, setIndexHeight] = useState(52);
  const [active, setActive] = useState(0);

  function jump(i: number) {
    void Haptics.selectionAsync();
    scrollRef.current?.scrollTo({ animated: true, y: Math.max(0, (sectionY.current[i] ?? 0) - indexHeight - 8) });
  }

  function onScroll(y: number) {
    let current = 0;
    sectionY.current.forEach((top, i) => {
      if (y + indexHeight + 40 >= top) current = i;
    });
    if (current !== active) {
      setActive(current);
      chipsRef.current?.scrollTo({ animated: true, x: Math.max(0, (chipX.current[current] ?? 0) - 20) });
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.readContent}
      onScroll={(event) => onScroll(event.nativeEvent.contentOffset.y)}
      ref={scrollRef}
      refreshControl={<RefreshControl onRefresh={onRefresh} refreshing={refreshing} tintColor={AppColors.textSecondary} />}
      scrollEventThrottle={32}
      stickyHeaderIndices={sections.length ? [1] : undefined}>
      <View style={styles.hero}>
        <Text style={styles.eyebrow}>AGENT INSTRUCTIONS</Text>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {intro ? <Text style={styles.intro}>{intro}</Text> : null}
        <View style={styles.metaRow}>
          <Meta icon="time-outline" text={`Edited ${ago(doc.modified)}`} />
          <Meta icon="document-text-outline" text={`${words.toLocaleString()} words`} />
        </View>
      </View>

      {sections.length ? (
        <View onLayout={(event) => setIndexHeight(event.nativeEvent.layout.height)} style={styles.index}>
          <ScrollView contentContainerStyle={styles.indexContent} horizontal ref={chipsRef} showsHorizontalScrollIndicator={false}>
            {sections.map((section, i) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: i === active }}
                key={`${i}-${section.title}`}
                onLayout={(event: LayoutChangeEvent) => {
                  chipX.current[i] = event.nativeEvent.layout.x;
                }}
                onPress={() => jump(i)}
                style={[styles.chip, i === active && styles.chipActive]}>
                <Text numberOfLines={1} style={[styles.chipText, i === active && styles.chipTextActive]}>
                  {section.title}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {sections.map((section, i) => (
        <View
          key={`${i}-${section.title}`}
          onLayout={(event) => {
            sectionY.current[i] = event.nativeEvent.layout.y;
          }}
          style={styles.section}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionNumber}>{String(i + 1).padStart(2, '0')}</Text>
            <Text style={styles.sectionTitle}>{section.title}</Text>
          </View>
          {section.body.trim() ? <Markdown text={section.body} /> : <Text style={styles.empty}>Nothing here yet.</Text>}
        </View>
      ))}

      <View style={styles.tip}>
        <Ionicons color={AppColors.lavender} name="sparkles-outline" size={18} />
        <Text style={styles.tipText}>
          Tell the agent a rule in the chat, like {'“'}remember: transfers to my landlord are rent{'”'}, and it adds it here.
        </Text>
      </View>
    </ScrollView>
  );
}

function Meta({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  return (
    <View style={styles.meta}>
      <Ionicons color={AppColors.textTertiary} name={icon} size={13} />
      <Text style={styles.metaText}>{text}</Text>
    </View>
  );
}

function Skeleton() {
  const opacity = useSharedValue(0.35);
  useEffect(() => {
    opacity.value = withRepeat(withTiming(0.8, { duration: 850, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [opacity]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View style={[styles.readContent, styles.skeleton, pulse]}>
      <View style={[styles.bone, { height: 12, width: 130 }]} />
      <View style={[styles.bone, { height: 30, width: '75%' }]} />
      <View style={[styles.bone, { height: 14, width: '92%' }]} />
      <View style={[styles.bone, { height: 14, width: '64%' }]} />
      <View style={[styles.bone, { borderRadius: 20, height: 180, marginTop: 18, width: '100%' }]} />
      <View style={[styles.bone, { borderRadius: 20, height: 140, width: '100%' }]} />
    </Animated.View>
  );
}

// --- editing ---------------------------------------------------------------------------

const TOOLBAR_ID = 'instructions-toolbar';
type Selection = { start: number; end: number };

function Editor({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const selection = useRef<Selection>({ end: 0, start: 0 });
  // Set only right after a toolbar edit, to put the cursor back; then released.
  const [forced, setForced] = useState<Selection | undefined>(undefined);
  const lines = value.split('\n').length;

  /** Toggle a prefix (`## `, `- `) at the start of the cursor's line. */
  function linePrefix(prefix: string) {
    const { start, end } = selection.current;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const has = value.startsWith(prefix, lineStart);
    const next = has ? value.slice(0, lineStart) + value.slice(lineStart + prefix.length) : value.slice(0, lineStart) + prefix + value.slice(lineStart);
    const shift = has ? -prefix.length : prefix.length;
    apply(next, { end: Math.max(lineStart, end + shift), start: Math.max(lineStart, start + shift) });
  }

  /** Wrap the selection in `mark` (`**`, `` ` ``), or put the cursor between a pair. */
  function wrap(mark: string) {
    const { start, end } = selection.current;
    const next = value.slice(0, start) + mark + value.slice(start, end) + mark + value.slice(end);
    apply(next, start === end ? { end: start + mark.length, start: start + mark.length } : { end: end + mark.length * 2, start });
  }

  function apply(next: string, cursor: Selection) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onChange(next);
    selection.current = cursor;
    setForced(cursor);
  }

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={60} style={styles.fill}>
      <TextInput
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        inputAccessoryViewID={TOOLBAR_ID}
        keyboardAppearance="dark"
        multiline
        onChangeText={onChange}
        onSelectionChange={(event) => {
          selection.current = event.nativeEvent.selection;
          if (forced) setForced(undefined);
        }}
        scrollEnabled
        selection={forced}
        selectionColor={AppColors.warning}
        spellCheck={false}
        style={styles.editor}
        textAlignVertical="top"
        value={value}
      />
      <InputAccessoryView backgroundColor={AppColors.surface} nativeID={TOOLBAR_ID}>
        <View style={styles.toolbar}>
          <Tool label="Heading" onPress={() => linePrefix('## ')} text="H" />
          <Tool icon="list" label="Bullet" onPress={() => linePrefix('- ')} />
          <Tool label="Bold" onPress={() => wrap('**')} text="B" />
          <Tool icon="code-slash" label="Code" onPress={() => wrap('`')} />
          <Text style={styles.toolbarCount}>{lines} lines</Text>
          <Pressable accessibilityLabel="Hide keyboard" accessibilityRole="button" hitSlop={8} onPress={Keyboard.dismiss} style={({ pressed }) => [styles.tool, pressed && styles.pressed]}>
            <Ionicons color={AppColors.textSecondary} name="chevron-down" size={20} />
          </Pressable>
        </View>
      </InputAccessoryView>
    </KeyboardAvoidingView>
  );
}

function Tool({ label, text, icon, onPress }: { label: string; text?: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void }) {
  return (
    <Pressable accessibilityLabel={label} accessibilityRole="button" hitSlop={4} onPress={onPress} style={({ pressed }) => [styles.tool, pressed && styles.toolPressed]}>
      {icon ? <Ionicons color={AppColors.text} name={icon} size={18} /> : <Text style={[styles.toolText, text === 'B' && styles.toolBold]}>{text}</Text>}
    </Pressable>
  );
}

function BarButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" hitSlop={10} onPress={onPress} style={({ pressed }) => [styles.barButton, pressed && styles.pressed]}>
      <Text style={styles.barButtonText}>{label}</Text>
    </Pressable>
  );
}

function ago(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  fill: { flex: 1 },
  bar: { alignItems: 'center', flexDirection: 'row', gap: 12, height: 56, paddingHorizontal: 16, paddingTop: 6 },
  barButton: { minWidth: 64, paddingVertical: 6 },
  barButtonText: { color: AppColors.textSecondary, fontSize: 16, fontWeight: '500' },
  barTitle: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 7, justifyContent: 'center' },
  barTitleText: { color: AppColors.text, fontSize: 16, fontWeight: '600' },
  dirtyDot: { backgroundColor: AppColors.warning, borderRadius: 4, height: 7, width: 7 },
  editPill: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderColor: AppColors.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    height: 36,
    justifyContent: 'center',
    minWidth: 64,
    paddingHorizontal: 14,
  },
  editPillText: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  savePill: { alignItems: 'center', backgroundColor: AppColors.accent, borderRadius: 18, height: 36, justifyContent: 'center', minWidth: 64, paddingHorizontal: 18 },
  savePillText: { color: AppColors.accentText, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.6 },

  readContent: { gap: 14, paddingBottom: 48 },
  hero: { gap: 8, paddingBottom: 10, paddingHorizontal: 22, paddingTop: 10 },
  eyebrow: { color: AppColors.textTertiary, fontSize: 11, fontWeight: '700', letterSpacing: 1.4 },
  title: { color: AppColors.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.8, lineHeight: 36 },
  intro: { color: AppColors.textSecondary, fontSize: 15, lineHeight: 22 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 4 },
  meta: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  metaText: { color: AppColors.textTertiary, fontSize: 13, ...Numerals },

  index: { backgroundColor: AppColors.background, borderBottomColor: AppColors.border, borderBottomWidth: StyleSheet.hairlineWidth },
  indexContent: { gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  chip: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, maxWidth: 200, paddingHorizontal: 13, paddingVertical: 7 },
  chipActive: { backgroundColor: AppColors.accent, borderColor: AppColors.accent },
  chipText: { color: AppColors.textSecondary, fontSize: 13, fontWeight: '600' },
  chipTextActive: { color: AppColors.accentText },

  section: {
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 14,
    marginHorizontal: 14,
    padding: 18,
  },
  sectionHead: { alignItems: 'baseline', flexDirection: 'row', gap: 10 },
  sectionNumber: { color: AppColors.textTertiary, fontFamily: 'Menlo', fontSize: 12, fontWeight: '600' },
  sectionTitle: { color: AppColors.text, flex: 1, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  empty: { color: AppColors.textTertiary, fontSize: 15, fontStyle: 'italic' },
  tip: {
    alignItems: 'flex-start',
    backgroundColor: AppColors.lavenderSoft,
    borderRadius: 18,
    flexDirection: 'row',
    gap: 10,
    marginHorizontal: 14,
    marginTop: 6,
    padding: 16,
  },
  tipText: { color: AppColors.textSecondary, flex: 1, fontSize: 14, lineHeight: 20 },

  skeleton: { paddingHorizontal: 22, paddingTop: 14 },
  bone: { backgroundColor: AppColors.surfaceElevated, borderRadius: 8 },

  center: { alignItems: 'center', flex: 1, gap: 12, justifyContent: 'center', padding: 32 },
  centerText: { color: AppColors.textSecondary, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  retry: { backgroundColor: AppColors.surfaceElevated, borderRadius: 16, marginTop: 4, paddingHorizontal: 18, paddingVertical: 10 },
  retryText: { color: AppColors.text, fontSize: 15, fontWeight: '600' },

  editor: {
    color: AppColors.text,
    flex: 1,
    fontFamily: 'Menlo',
    fontSize: 14,
    lineHeight: 22,
    paddingBottom: 40,
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  toolbar: {
    alignItems: 'center',
    borderTopColor: AppColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 46,
    paddingHorizontal: 10,
  },
  tool: { alignItems: 'center', borderRadius: 10, height: 36, justifyContent: 'center', width: 40 },
  toolPressed: { backgroundColor: AppColors.surfaceSelected },
  toolText: { color: AppColors.text, fontSize: 17, fontWeight: '700' },
  toolBold: { fontWeight: '900' },
  toolbarCount: { color: AppColors.textTertiary, flex: 1, fontSize: 12, ...Numerals, textAlign: 'right' },

  toastRow: { alignItems: 'center', bottom: 28, left: 0, position: 'absolute', right: 0 },
  toast: {
    alignItems: 'center',
    backgroundColor: AppColors.surfaceElevated,
    borderColor: AppColors.border,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  toastText: { color: AppColors.text, fontSize: 14, fontWeight: '500' },
});
