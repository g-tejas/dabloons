import type { ConnectorStatus } from '@/lib/protocol';

/** One line on how a connector is doing: what it still needs, its error, or when it last checked. */
export function statusText(connector: ConnectorStatus): string {
  if (connector.on === false) return 'Off';
  if (!connector.enabled) {
    if (connector.providers && connector.error) return connector.error;
    const missing = connector.credentials.filter((field) => !field.optional && !field.set);
    return connector.error && !missing.length ? connector.error : missing.length ? `Needs ${missing.map((field) => field.label).join(', ')}` : 'Off';
  }
  if (connector.error) return connector.error;
  if (connector.name === 'agent') return connector.providers?.find((provider) => provider.selected)?.label ?? 'Ready';
  const parts = [connector.lastSync ? `Checked ${new Date(connector.lastSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Not checked yet'];
  if (connector.running) parts.push('the agent is reading new items');
  else if (connector.queued) parts.push(`${connector.queued} waiting`);
  return parts.join(' · ');
}
