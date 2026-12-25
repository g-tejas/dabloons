import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { AgentSettings } from '@/components/agent-settings';
import { AppColors } from '@/constants/theme';
import type { ConnectorStatus, CredentialField } from '@/lib/protocol';
import { statusText } from '@/lib/connectors';
import { serverUrl } from '@/lib/server';
import { useDabloons } from '@/state/dabloons';

/**
 * One connector (or the AI agent's settings): what it does, how it is doing,
 * an on/off switch, and a field per credential it declares. Secret ones are
 * write-only: the app only learns whether they are set. Saving sends just the
 * fields that changed, and turns the connector on.
 */
export default function ConnectorScreen() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const { connectors } = useDabloons();
  const connector = connectors.find((c) => c.name === name);
  if (connector?.providers) return <AgentSettings providers={connector.providers} />;

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      <View style={styles.header}>
        <Text numberOfLines={1} style={styles.title}>
          {connector?.label ?? name}
        </Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => router.back()}>
          <Text style={styles.done}>Done</Text>
        </Pressable>
      </View>
      {connector ? <ConnectorForm connector={connector} key={connector.name} /> : <Text style={styles.body}>The server has no connector {name}.</Text>}
    </KeyboardAvoidingView>
  );
}

function ConnectorForm({ connector }: { connector: ConnectorStatus }) {
  const { configureConnector, switchConnector } = useDabloons();
  // The switch's position while the server has not answered yet.
  const [switching, setSwitching] = useState<boolean | null>(null);
  // Only what the user typed; untouched fields are not sent.
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const insecure = serverUrl()?.startsWith('http://');
  const changed = Object.keys(edits).length > 0;

  async function save(values: Record<string, string>) {
    setSaving(true);
    setMessage(null);
    try {
      await configureConnector(connector.name, values);
      setEdits({});
      setMessage({ ok: true, text: 'Saved.' });
    } catch (cause) {
      setMessage({ ok: false, text: cause instanceof Error ? cause.message : 'Could not save' });
    } finally {
      setSaving(false);
    }
  }

  async function turn(on: boolean) {
    setSwitching(on);
    setMessage(null);
    try {
      await switchConnector(connector.name, on);
    } catch (cause) {
      setMessage({ ok: false, text: cause instanceof Error ? cause.message : 'Could not switch it' });
    } finally {
      setSwitching(null);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {connector.description ? <Text style={styles.body}>{connector.description}</Text> : null}
      {connector.on !== undefined && connector.name !== 'agent' ? (
        <View style={styles.switchRow}>
          <Text style={styles.label}>On</Text>
          <Switch
            accessibilityLabel={`${connector.label} on`}
            disabled={switching !== null}
            onValueChange={(on) => void turn(on)}
            testID="connector-switch"
            trackColor={{ true: AppColors.positive }}
            value={switching ?? connector.on}
          />
        </View>
      ) : null}
      <View style={styles.statusRow}>
        <Ionicons
          color={connector.ok && connector.enabled ? AppColors.positive : connector.enabled ? AppColors.danger : AppColors.textTertiary}
          name={connector.ok && connector.enabled ? 'checkmark-circle-outline' : connector.enabled ? 'alert-circle-outline' : 'pause-circle-outline'}
          size={18}
        />
        <Text style={[styles.status, connector.enabled && !connector.ok && styles.bad]}>{statusText(connector)}</Text>
      </View>

      {connector.credentials.length ? <Text style={styles.section}>{connector.name === 'agent' ? 'SETTINGS' : 'CREDENTIALS'}</Text> : null}
      {connector.credentials.map((field) => (
        <Field
          field={field}
          key={field.key}
          onChange={(value) => setEdits((previous) => ({ ...previous, [field.key]: value }))}
          onClear={() => void save({ [field.key]: '' })}
          value={edits[field.key]}
        />
      ))}

      {insecure && connector.credentials.some((field) => field.secret) ? (
        <Text style={styles.warning}>{'This server\'s address is http://, so keys are sent unencrypted unless the network itself is (Tailscale is).'}</Text>
      ) : null}
      {connector.credentials.length ? (
        <Pressable
          accessibilityRole="button"
          disabled={!changed || saving}
          onPress={() => void save(edits)}
          style={({ pressed }) => [styles.button, (!changed || saving) && styles.disabled, pressed && styles.pressed]}>
          {saving ? <ActivityIndicator color={AppColors.accentText} /> : <Text style={styles.buttonText}>Save</Text>}
        </Pressable>
      ) : null}
      {message ? <Text style={[styles.message, !message.ok && styles.bad]}>{message.text}</Text> : null}
    </ScrollView>
  );
}

function Field({ field, value, onChange, onClear }: { field: CredentialField; value: string | undefined; onChange: (value: string) => void; onClear: () => void }) {
  return (
    <View style={styles.field}>
      <View style={styles.fieldHeader}>
        <Text style={styles.label}>
          {field.label}
          {field.optional ? <Text style={styles.optional}> · optional</Text> : null}
        </Text>
        {field.set ? (
          <Pressable accessibilityLabel={`Remove ${field.label}`} accessibilityRole="button" hitSlop={8} onPress={onClear}>
            <Text style={styles.clear}>Remove</Text>
          </Pressable>
        ) : null}
      </View>
      <TextInput
        autoCapitalize="none"
        autoCorrect={false}
        keyboardAppearance="dark"
        onChangeText={onChange}
        placeholder={field.secret ? (field.set ? 'Set · type to replace' : 'Not set') : field.set ? '' : 'Not set'}
        placeholderTextColor={field.set ? AppColors.positive : AppColors.textTertiary}
        secureTextEntry={field.secret}
        style={styles.input}
        textContentType={field.secret ? 'password' : 'none'}
        value={value ?? (field.secret ? '' : (field.value ?? ''))}
      />
      {field.help ? <Text style={styles.help}>{field.help}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: AppColors.background, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 20 },
  title: { color: AppColors.text, flex: 1, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  done: { color: AppColors.text, fontSize: 16, fontWeight: '600' },
  content: { gap: 12, padding: 20, paddingBottom: 60 },
  body: { color: AppColors.textSecondary, fontSize: 15, lineHeight: 22, paddingHorizontal: 20 },
  statusRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  switchRow: {
    alignItems: 'center',
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  status: { color: AppColors.textSecondary, flex: 1, fontSize: 13, fontWeight: '600' },
  bad: { color: AppColors.danger },
  section: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '700', letterSpacing: 1, marginTop: 10 },
  field: { gap: 6 },
  fieldHeader: { alignItems: 'baseline', flexDirection: 'row', justifyContent: 'space-between' },
  label: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  optional: { color: AppColors.textTertiary, fontWeight: '400' },
  clear: { color: AppColors.danger, fontSize: 13, fontWeight: '600' },
  input: {
    backgroundColor: AppColors.surface,
    borderColor: AppColors.border,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    color: AppColors.text,
    fontSize: 15,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  help: { color: AppColors.textTertiary, fontSize: 12, lineHeight: 17 },
  warning: { color: AppColors.warning, fontSize: 12, lineHeight: 17 },
  button: { alignItems: 'center', backgroundColor: AppColors.accent, borderRadius: 14, marginTop: 6, paddingVertical: 14 },
  buttonText: { color: AppColors.accentText, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
  message: { color: AppColors.positive, fontSize: 13, fontWeight: '600', textAlign: 'center' },
});
