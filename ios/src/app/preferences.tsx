import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AccountName, HoldForLedgerNames } from '@/components/account-name';
import { AppColors } from '@/constants/theme';
import { ApiError, dabloonsApi, type SettingsDoc } from '@/lib/api';
import { GROUP_KEYS, GROUP_LABELS, type GroupKey, type Settings } from '@/lib/settings';
import { useDabloons } from '@/state/dabloons';

/**
 * Preferences: the user's settings on the server (--cfg, lib/settings.ts).
 * The home currency, which asset accounts count as investments, retirement or
 * receivables, the salary account, and a display name per account (an emoji
 * starts the name). Every change is
 * saved at once; the server rebuilds the ledger with it and the app picks up
 * the new one within seconds.
 */
type Picker = {
  title: string;
  /** Account roots to list, e.g. ['assets']. */
  roots: string[];
  /** Pick many (with Done) or one (picking closes the sheet). */
  multiple: boolean;
  selected: string[];
  /** A short note beside an account (e.g. the group it is in now). */
  note?: (account: string) => string | undefined;
  onDone: (selected: string[]) => void;
};

export default function PreferencesScreen() {
  const { accounts } = useDabloons();
  const [doc, setDoc] = useState<SettingsDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    dabloonsApi
      .settings()
      .then((next) => {
        if (!live) return;
        setDoc(next);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (live) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  const names = useMemo(() => accounts.map((account) => account.name), [accounts]);

  async function save(next: Settings) {
    if (!doc) return;
    const before = doc;
    setDoc({ ...doc, settings: next });
    setSaving(true);
    try {
      // A server from before names took the emojis sends `emoji`; it is not a setting any more.
      const { emoji: _old, ...settings } = next as Settings & { emoji?: unknown };
      setDoc(await dabloonsApi.saveSettings(settings, doc.version));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (cause) {
      setDoc(before);
      if (cause instanceof ApiError && cause.status === 409) {
        Alert.alert('Changed elsewhere', 'The settings were changed (by the agent or by hand) since this screen opened. They have been reloaded; make your change again.');
        setAttempt((n) => n + 1);
      } else {
        Alert.alert('Could not save', cause instanceof Error ? cause.message : undefined);
      }
    } finally {
      setSaving(false);
    }
  }

  const settings = doc?.settings;

  function editCurrency() {
    if (!settings) return;
    Alert.prompt(
      'Home currency',
      'The commodity every amount is valued in, as written in the ledger (S$, USD, €). Other currencies need prices in the ledger to convert.',
      [
        { style: 'cancel', text: 'Cancel' },
        {
          text: 'Save',
          onPress: (value?: string) => {
            const currency = value?.trim();
            if (currency && currency !== settings.currency) void save({ ...settings, currency });
          },
        },
      ],
      'plain-text',
      settings.currency,
    );
  }

  function editGroup(key: GroupKey) {
    if (!settings) return;
    const owner = (account: string) => {
      for (const other of GROUP_KEYS) {
        if (other === key) continue;
        if (settings.groups[other].some((prefix) => account === prefix || account.startsWith(`${prefix}:`))) return GROUP_LABELS[other].title;
      }
      return undefined;
    };
    setPicker({
      title: GROUP_LABELS[key].title,
      roots: ['assets'],
      multiple: true,
      selected: settings.groups[key],
      note: owner,
      onDone: (selected) => {
        // An account moved here leaves the group it was in.
        const groups = { ...settings.groups, [key]: selected };
        for (const other of GROUP_KEYS) {
          if (other !== key) groups[other] = settings.groups[other].filter((prefix) => !selected.includes(prefix));
        }
        void save({ ...settings, groups });
      },
    });
  }

  function editSalary() {
    if (!settings) return;
    setPicker({
      title: 'Salary account',
      roots: ['revenues', 'income'],
      multiple: false,
      selected: [settings.salary],
      onDone: ([salary]) => {
        if (salary && salary !== settings.salary) void save({ ...settings, salary });
      },
    });
  }

  function editName(account: string) {
    if (!settings) return;
    Alert.prompt(
      account,
      'Shown in place of the account everywhere, notifications too. Start it with an emoji to give the account one (🍔 Food). Leave it empty to show the account as written.',
      [
        { style: 'cancel', text: 'Cancel' },
        {
          text: 'Save',
          onPress: (value?: string) => {
            const name = value?.trim() ?? '';
            if (name.length > 60) return Alert.alert('A shorter name, please', 'At most 60 characters.');
            void save({ ...settings, names: { ...settings.names, [account]: name } });
          },
        },
      ],
      'plain-text',
      settings.names[account] ?? '',
    );
  }

  function addName() {
    if (!settings) return;
    setPicker({
      title: 'Name an account',
      roots: ['assets', 'liabilities', 'expenses', 'revenues', 'income', 'equity'],
      multiple: false,
      selected: [],
      note: (account) => settings.names[account],
      onDone: ([account]) => {
        if (account) setTimeout(() => editName(account), 400);
      },
    });
  }

  const namedAccounts = settings ? Object.keys(settings.names).filter((account) => settings.names[account]).sort() : [];

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => router.back()} style={styles.headerSide}>
          <Ionicons color={AppColors.text} name="chevron-back" size={22} />
        </Pressable>
        <Text style={styles.headerTitle}>Preferences</Text>
        <View style={[styles.headerSide, { alignItems: 'flex-end' }]}>{saving ? <ActivityIndicator color={AppColors.textTertiary} /> : null}</View>
      </View>

      {!settings ? (
        <View style={styles.center}>
          {error ? (
            <>
              <Ionicons color={AppColors.textTertiary} name="cloud-offline-outline" size={32} />
              <Text style={styles.emptyText}>{error}</Text>
              <Pressable accessibilityRole="button" onPress={() => setAttempt((n) => n + 1)} style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </>
          ) : (
            <ActivityIndicator color={AppColors.textTertiary} />
          )}
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.section}>CURRENCY</Text>
          <View style={styles.card}>
            <Row icon="cash-outline" onPress={editCurrency} title="Home currency" value={settings.currency} />
          </View>
          <Text style={styles.footnote}>Every amount in the app is valued in it.</Text>

          <Text style={styles.section}>ACCOUNT GROUPS</Text>
          <View style={styles.card}>
            {GROUP_KEYS.map((key, index) => (
              <HoldForLedgerNames key={key}>
                {(flip) => (
                  <Pressable
                    accessibilityLabel={`${GROUP_LABELS[key].title} accounts`}
                    accessibilityRole="button"
                    onLongPress={flip}
                    onPress={() => editGroup(key)}
                    style={({ pressed }) => [styles.groupRow, index > 0 && styles.divider, pressed && styles.pressed]}>
                    <View style={styles.groupHead}>
                      <View style={styles.iconBubble}>
                        <Ionicons color={AppColors.accent} name={GROUP_LABELS[key].icon as never} size={16} />
                      </View>
                      <View style={styles.rowText}>
                        <Text style={styles.rowTitle}>{GROUP_LABELS[key].title}</Text>
                        <Text style={styles.rowDetail}>{GROUP_LABELS[key].detail}</Text>
                      </View>
                      <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={18} />
                    </View>
                    {settings.groups[key].length ? (
                      <View style={styles.chips}>
                        {settings.groups[key].map((account) => (
                          <View key={account} style={styles.chip}>
                            <AccountName account={account} color={AppColors.text} style={styles.chipText} />
                          </View>
                        ))}
                      </View>
                    ) : (
                      <Text style={styles.none}>No accounts</Text>
                    )}
                  </Pressable>
                )}
              </HoldForLedgerNames>
            ))}
          </View>
          <Text style={styles.footnote}>An account counts with everything under it. Other assets are cash.</Text>

          <Text style={styles.section}>INCOME</Text>
          <View style={styles.card}>
            <Row icon="briefcase-outline" onPress={editSalary} title="Salary account" value={settings.salary} />
          </View>
          <Text style={styles.footnote}>Salary paid into an investment account (like CPF) counts as money you put in, not as a return.</Text>

          <Text style={styles.section}>NAMES</Text>
          <View style={styles.card}>
            {namedAccounts.map((account, index) => (
              <Pressable
                accessibilityLabel={`${settings.names[account]}, the name of ${account}`}
                accessibilityRole="button"
                key={account}
                onPress={() => editName(account)}
                style={({ pressed }) => [styles.row, index > 0 && styles.divider, pressed && styles.pressed]}>
                <View style={styles.rowText}>
                  <Text numberOfLines={1} style={styles.rowTitle}>
                    {settings.names[account]}
                  </Text>
                  <Text numberOfLines={1} style={styles.rowDetail}>
                    {account}
                  </Text>
                </View>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" onPress={addName} style={({ pressed }) => [styles.row, namedAccounts.length > 0 && styles.divider, pressed && styles.pressed]}>
              <View style={[styles.iconBubble, styles.addBubble]}>
                <Ionicons color={AppColors.accent} name="add" size={18} />
              </View>
              <Text style={styles.add}>Name an account</Text>
            </Pressable>
          </View>
          <Text style={styles.footnote}>Start a name with an emoji to give the account one. You can also ask the agent: “call expenses:pets 🐶 Pets”.</Text>
        </ScrollView>
      )}

      {picker ? <AccountPicker accounts={names} onClose={() => setPicker(null)} picker={picker} /> : null}
    </View>
  );
}

function Row({ icon, title, value, onPress }: { icon: string; title: string; value: string; onPress: () => void }) {
  return (
    <Pressable accessibilityLabel={`${title}: ${value}`} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <View style={styles.iconBubble}>
        <Ionicons color={AppColors.accent} name={icon as never} size={16} />
      </View>
      <Text style={[styles.rowTitle, styles.rowText]}>{title}</Text>
      <Text numberOfLines={1} style={styles.value}>
        {value}
      </Text>
      <Ionicons color={AppColors.textTertiary} name="chevron-forward" size={18} />
    </Pressable>
  );
}

/** A sheet of accounts to pick from: search, indented by depth, checkmarks. */
function AccountPicker({ picker, accounts, onClose }: { picker: Picker; accounts: string[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>(picker.selected);

  // Every account under the roots, with its parents (assets:broker for assets:broker:fund).
  const listed = useMemo(() => {
    const all = new Set<string>();
    for (const name of accounts) {
      const parts = name.split(':');
      if (!picker.roots.includes(parts[0])) continue;
      for (let i = 2; i <= parts.length; i++) all.add(parts.slice(0, i).join(':'));
    }
    const q = query.trim().toLowerCase();
    return [...all].sort().filter((name) => !q || name.includes(q));
  }, [accounts, picker.roots, query]);

  const covered = (account: string) => selected.some((prefix) => account !== prefix && account.startsWith(`${prefix}:`));

  function tap(account: string) {
    void Haptics.selectionAsync();
    if (!picker.multiple) {
      picker.onDone([account]);
      onClose();
      return;
    }
    setSelected((current) =>
      current.includes(account)
        ? current.filter((name) => name !== account)
        : // Picking a parent replaces the accounts under it.
          [...current.filter((name) => !name.startsWith(`${account}:`)), account],
    );
  }

  return (
    <Modal animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet" visible>
      <View style={styles.sheet}>
        <View style={styles.sheetHeader}>
          <Pressable accessibilityRole="button" hitSlop={10} onPress={onClose}>
            <Text style={styles.sheetCancel}>Cancel</Text>
          </Pressable>
          <Text style={styles.sheetTitle}>{picker.title}</Text>
          {picker.multiple ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => {
                picker.onDone(selected);
                onClose();
              }}>
              <Text style={styles.sheetDone}>Done</Text>
            </Pressable>
          ) : (
            <View style={{ width: 50 }} />
          )}
        </View>
        <View style={styles.search}>
          <Ionicons color={AppColors.textTertiary} name="search" size={16} />
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            onChangeText={setQuery}
            placeholder="Search accounts"
            placeholderTextColor={AppColors.textTertiary}
            style={styles.searchInput}
            value={query}
          />
        </View>
        <FlatList
          contentContainerStyle={styles.sheetList}
          data={listed}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(name) => name}
          renderItem={({ item }) => {
            const depth = item.split(':').length - 2;
            const on = selected.includes(item);
            const under = !on && covered(item);
            const note = picker.note?.(item);
            return (
              <HoldForLedgerNames>
                {(flip) => (
                  <Pressable
                    accessibilityLabel={item}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onLongPress={flip}
                    onPress={() => tap(item)}
                    style={({ pressed }) => [styles.pickRow, { paddingLeft: 16 + Math.max(depth, 0) * 18 }, pressed && styles.pressed]}>
                    <AccountName
                      account={item}
                      color={under ? AppColors.textTertiary : AppColors.text}
                      from={depth > 0 ? item.split(':').slice(0, -1).join(':') : undefined}
                      numberOfLines={1}
                      style={styles.pickName}
                    />
                    {note ? <Text style={styles.pickNote}>{note}</Text> : null}
                    {on ? (
                      <Ionicons color={AppColors.accent} name="checkmark-circle" size={22} />
                    ) : under ? (
                      <Ionicons color={AppColors.textTertiary} name="checkmark-circle-outline" size={22} />
                    ) : picker.multiple ? (
                      <Ionicons color={AppColors.border} name="ellipse-outline" size={22} />
                    ) : null}
                  </Pressable>
                )}
              </HoldForLedgerNames>
            );
          }}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 6, paddingTop: 18 },
  headerSide: { width: 44 },
  headerTitle: { color: AppColors.text, flex: 1, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  center: { alignItems: 'center', flex: 1, gap: 12, justifyContent: 'center', padding: 32 },
  emptyText: { color: AppColors.textSecondary, fontSize: 14, textAlign: 'center' },
  retry: { backgroundColor: AppColors.surfaceElevated, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10 },
  retryText: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  content: { gap: 10, padding: 20, paddingBottom: 60 },
  section: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700', letterSpacing: 1, marginTop: 14 },
  card: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  divider: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth },
  pressed: { opacity: 0.6 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  rowDetail: { color: AppColors.textTertiary, fontSize: 12, lineHeight: 16 },
  value: { color: AppColors.textSecondary, fontSize: 15, maxWidth: '50%' },
  iconBubble: { alignItems: 'center', backgroundColor: AppColors.accentSoft, borderRadius: 9, height: 30, justifyContent: 'center', width: 30 },
  groupRow: { gap: 10, paddingHorizontal: 14, paddingVertical: 13 },
  groupHead: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingLeft: 42 },
  chip: { backgroundColor: AppColors.surfaceElevated, borderColor: AppColors.border, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { fontSize: 13 },
  none: { color: AppColors.textTertiary, fontSize: 13, paddingLeft: 42 },
  addBubble: { backgroundColor: AppColors.accentSoft },
  add: { color: AppColors.accent, fontSize: 15, fontWeight: '600' },
  footnote: { color: AppColors.textTertiary, fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
  sheet: { backgroundColor: AppColors.background, flex: 1 },
  sheetHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 16 },
  sheetTitle: { color: AppColors.text, fontSize: 17, fontWeight: '700' },
  sheetCancel: { color: AppColors.textSecondary, fontSize: 16, width: 50 },
  sheetDone: { color: AppColors.accent, fontSize: 16, fontWeight: '700', textAlign: 'right', width: 50 },
  search: {
    alignItems: 'center',
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    marginBottom: 6,
    marginHorizontal: 16,
    paddingHorizontal: 12,
  },
  searchInput: { color: AppColors.text, flex: 1, fontSize: 15, paddingVertical: 10 },
  sheetList: { paddingBottom: 40 },
  pickRow: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 48, paddingRight: 16 },
  pickName: { flex: 1, fontSize: 15 },
  pickNote: { color: AppColors.textTertiary, fontSize: 13 },
});
