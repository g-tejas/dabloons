/**
 * The dabloons protocol, app side: one WebSocket to the active server
 * (/v1/dabloons, this device's token in the Authorization header), JSON
 * messages both ways. The server says when there is a new ledger snapshot,
 * sends the pending transactions ready to show, the status of its sources and
 * any problem it has (alerts); the app sends its APNs token (hello) and
 * confirms.
 *
 * Confirms wait in an outbox (kept on the device) until the server answers, and
 * are sent again after a reconnect: each carries the transaction's revision, so
 * a repeat is harmless. The socket is open while the app is in the foreground
 * and reconnects with backoff when it drops.
 *
 * The protocol is described in full in server/src/protocol.ts.
 */
import Storage from 'expo-sqlite/kv-store';
import { AppState } from 'react-native';

import { serverKey } from '@/lib/server';
import type { LedgerMeta, Transaction } from '@/lib/types';

export const PROTOCOL = 1;

export type CredentialField = {
  key: string;
  label: string;
  /** Write-only: never sent back, only whether it is set. */
  secret?: boolean;
  optional?: boolean;
  help?: string;
  set: boolean;
  /** The current value of a non-secret one. */
  value?: string;
};

/** A connector (or, named "agent", the AI agent's settings) as the server reports it. */
export type ConnectorStatus = {
  name: string;
  label: string;
  description: string;
  providers?: { id: string; label: string; ready: boolean; selected: boolean; model?: { id: string; name: string } }[];
  /** The user turned it on (servers from before the switch leave it out: on). */
  on?: boolean;
  /** On, and every required credential is set, so it runs. */
  enabled: boolean;
  ok: boolean;
  lastSync: string | null;
  error: string | null;
  queued: number;
  running: boolean;
  refresh?: 'idle' | 'busy';
  credentials: CredentialField[];
};

export type SnapshotSummary = LedgerMeta & { size: number; pending: number };

/** A problem on the server that lasts until it is fixed (id "ledger": the journal does not build). */
export type ServerAlert = { id: string; title: string; message: string; since: string };

export type ProtocolEvents = {
  /** The server's ledger version (on connect and whenever it changes). */
  onSnapshot: (snapshot: SnapshotSummary) => void;
  onPending: (pending: { version: string; transactions: Transaction[] }) => void;
  onConnectors: (connectors: ConnectorStatus[]) => void;
  /** Every alert on the server; [] when all is well. */
  onAlerts: (alerts: ServerAlert[]) => void;
  onUnread: (unread: Record<string, string>) => void;
  /** Connected or not; `closedBy` is set when the server closed it on purpose (4001: unpaired). */
  onConnection: (connected: boolean, closedBy?: { code: number; reason: string }) => void;
};

/** An `error` answer from the server: `code` is not_found, conflict, invalid, unavailable or unknown_type. */
export class ProtocolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ProtocolError';
  }
}

type Envelope = { v: number; type: string; id?: string; re?: string; data?: unknown };
type Outgoing = { id: string; type: string; data: unknown };

// The APNs registration, sent in every hello (notifications.ts sets it).
let push: { token: string; environment: 'development' | 'production' } | null = null;
const pushListeners = new Set<() => void>();
export function setPushRegistration(registration: typeof push) {
  push = registration;
  pushListeners.forEach((listener) => listener());
}

export class DabloonsConnection {
  readonly #url: string;
  readonly #token: string;
  readonly #events: ProtocolEvents;
  readonly #outboxKey: string;
  #socket: WebSocket | null = null;
  #open = false;
  #stopped = false;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #delay = 1000;
  #seq = 0;
  readonly #waiting = new Map<string, { resolve: () => void; reject: (error: Error) => void }>();
  readonly #cleanups: (() => void)[] = [];

  constructor(url: string, token: string, events: ProtocolEvents) {
    this.#url = `${url.replace(/^http/, 'ws')}/v1/dabloons`;
    this.#token = token;
    this.#events = events;
    this.#outboxKey = `outbox.${serverKey(url)}`;
  }

  start() {
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') this.reconnect();
      else this.#close();
    });
    this.#cleanups.push(() => appState.remove());
    const onPush = () => this.#hello();
    pushListeners.add(onPush);
    this.#cleanups.push(() => pushListeners.delete(onPush));
    this.#connect();
  }

  stop() {
    this.#stopped = true;
    this.#cleanups.forEach((cleanup) => cleanup());
    this.#close();
  }

  /** Connect now (pull to refresh, back to the foreground), without waiting for the backoff. */
  reconnect() {
    if (this.#stopped || this.#open) return;
    this.#delay = 1000;
    this.#close();
    this.#connect();
  }

  /** Set a connector's credentials (an empty value removes one); resolves when the server has them. Not queued: needs a connection. */
  configureConnector(name: string, values: Record<string, string>): Promise<void> {
    return this.#connectorRequest('connector.configure', { name, values });
  }

  /** Turn a connector on or off; resolves when the server has done it. Not queued: needs a connection. */
  switchConnector(name: string, on: boolean): Promise<void> {
    return this.#connectorRequest('connector.switch', { name, on });
  }

  refreshConnector(name: string): Promise<void> {
    return this.#connectorRequest('connector.refresh', { name });
  }

  #connectorRequest(type: string, data: Record<string, unknown>): Promise<void> {
    if (!this.#open) return Promise.reject(new Error('Not connected to the server'));
    const message: Outgoing = { id: `k${Date.now().toString(36)}${(this.#seq++).toString(36)}`, type, data };
    const done = new Promise<void>((resolve, reject) => this.#waiting.set(message.id, { resolve, reject }));
    this.#send(message);
    return done;
  }

  /** Remove the `!` from a pending transaction; resolves when the server has done it. */
  confirm(id: string, revision: string): Promise<void> {
    const message: Outgoing = { id: `c${Date.now().toString(36)}${(this.#seq++).toString(36)}`, type: 'confirm', data: { id, revision } };
    this.#saveOutbox([...this.#outbox(), message]);
    const done = new Promise<void>((resolve, reject) => this.#waiting.set(message.id, { resolve, reject }));
    this.#send(message);
    return done;
  }

  #connect() {
    if (this.#stopped || AppState.currentState !== 'active') return;
    // React Native's WebSocket takes headers as a third argument.
    const Socket = WebSocket as unknown as new (url: string, protocols: null, options: { headers: Record<string, string> }) => WebSocket;
    const socket = new Socket(this.#url, null, { headers: { Authorization: `Bearer ${this.#token}` } });
    this.#socket = socket;
    socket.onopen = () => {
      if (socket !== this.#socket) return;
      this.#open = true;
      this.#delay = 1000;
      this.#events.onConnection(true);
      this.#hello();
      // Confirms the server has not answered yet, again (a repeat is harmless).
      for (const message of this.#outbox()) this.#send(message);
    };
    socket.onmessage = (event) => {
      if (socket === this.#socket) this.#receive(String(event.data));
    };
    socket.onclose = (event) => {
      if (socket !== this.#socket) return;
      this.#socket = null;
      this.#open = false;
      const closedBy = event.code >= 4000 ? { code: event.code, reason: event.reason } : undefined;
      this.#events.onConnection(false, closedBy);
      if (!this.#stopped && !closedBy) this.#scheduleReconnect();
    };
    socket.onerror = () => undefined; // onclose follows
  }

  #scheduleReconnect() {
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = setTimeout(() => {
      this.#retry = null;
      this.#connect();
    }, this.#delay);
    this.#delay = Math.min(this.#delay * 2, 30_000);
  }

  #close() {
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    const socket = this.#socket;
    this.#socket = null;
    this.#open = false;
    socket?.close();
  }

  #hello() {
    this.#send({ id: `h${(this.#seq++).toString(36)}`, type: 'hello', data: { app: 'dabloons-ios', protocol: PROTOCOL, push } });
  }

  #send(message: Outgoing) {
    if (!this.#open || !this.#socket) return;
    this.#socket.send(JSON.stringify({ v: PROTOCOL, ...message }));
  }

  #receive(raw: string) {
    let message: Envelope;
    try {
      message = JSON.parse(raw) as Envelope;
    } catch {
      return;
    }
    switch (message.type) {
      case 'hello': {
        const snapshot = (message.data as { snapshot?: SnapshotSummary | null }).snapshot;
        if (snapshot) this.#events.onSnapshot(snapshot);
        return;
      }
      case 'snapshot':
        this.#events.onSnapshot(message.data as SnapshotSummary);
        return;
      case 'pending':
        this.#events.onPending(message.data as { version: string; transactions: Transaction[] });
        return;
      case 'connectors':
        this.#events.onConnectors(message.data as ConnectorStatus[]);
        return;
      case 'unread':
        this.#events.onUnread(message.data as Record<string, string>);
        break;
      case 'alerts':
        this.#events.onAlerts(Array.isArray(message.data) ? (message.data as ServerAlert[]) : []);
        return;
      case 'ack':
      case 'error': {
        if (!message.re) return;
        this.#saveOutbox(this.#outbox().filter((m) => m.id !== message.re));
        const waiter = this.#waiting.get(message.re);
        this.#waiting.delete(message.re);
        if (message.type === 'ack') waiter?.resolve();
        else {
          const { code, message: text } = message.data as { code: string; message: string };
          waiter?.reject(new ProtocolError(code, text));
        }
        return;
      }
      default:
      // A newer server's message: ignored.
    }
  }

  #outbox(): Outgoing[] {
    try {
      return JSON.parse(Storage.getItemSync(this.#outboxKey) ?? '[]') as Outgoing[];
    } catch {
      return [];
    }
  }

  #saveOutbox(messages: Outgoing[]) {
    Storage.setItemSync(this.#outboxKey, JSON.stringify(messages));
  }
}
