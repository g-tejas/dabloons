/**
 * The dabloons server this app talks to: exactly one. Nothing is built in: the
 * user pairs with a server (a QR code from `dabloons pair`, or its URL and
 * one-time code). Pairing with another one replaces it. The server lives in
 * expo-sqlite's key-value store; this device's token for it in the Keychain
 * (expo-secure-store).
 */
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { useSyncExternalStore } from 'react';

export type Server = {
  url: string;
  /** The server's name (its host name, or DABLOONS_NAME). */
  name?: string;
  /** This device's ID on the server. */
  deviceId?: string;
};

const KEY = 'server';
const LEGACY_KEY = 'servers'; // from when the app could hold several
const listeners = new Set<() => void>();

function read(): Server | null {
  try {
    const saved = Storage.getItemSync(KEY);
    if (saved) return JSON.parse(saved) as Server;
  } catch {
    // Nothing saved yet.
  }
  try {
    const legacy = JSON.parse(Storage.getItemSync(LEGACY_KEY) ?? '') as { servers: (Server | string)[]; active: string | null };
    const active = legacy.servers?.map((s) => (typeof s === 'string' ? { url: s } : s)).find((s) => s.url === legacy.active);
    Storage.removeItemSync(LEGACY_KEY);
    if (active) {
      Storage.setItemSync(KEY, JSON.stringify(active));
      return active;
    }
  } catch {
    // Nothing to migrate.
  }
  return null;
}

let state = read();

function save(next: Server | null) {
  state = next;
  if (next) Storage.setItemSync(KEY, JSON.stringify(next));
  else Storage.removeItemSync(KEY);
  syncShortcutServer();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The server's base URL (no trailing slash), or null before one is paired. */
export function serverUrl(): string | null {
  return state?.url ?? null;
}

export function useServer(): Server | null {
  return useSyncExternalStore(subscribe, () => state);
}

/** A short stable id for a server's URL, for naming its local files and Keychain item. */
export function serverKey(url: string): string {
  let hash = 5381;
  for (let i = 0; i < url.length; i++) hash = ((hash << 5) + hash + url.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

// The token is readable after the first unlock since boot, so a notification's
// buttons work on the lock screen too (the Keychain default is only while
// unlocked). The Keychain keeps an item's access on update, so tokens saved
// before are under the old key, moved on first read: the new copy is written
// before the old one goes, so there is never a moment without one.
const tokenKey = (url: string) => `token.lock.${serverKey(url)}`;
const oldTokenKey = (url: string) => `token.${serverKey(url)}`;
const TOKEN_OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

// App Intents can run without React Native. Point Swift at this pairing's
// existing Keychain item, including on the first launch after an upgrade.
function syncShortcutServer() {
  const pointer = state?.deviceId && serverToken()
    ? JSON.stringify({ url: state.url, deviceId: state.deviceId, tokenKey: tokenKey(state.url) }) : '';
  try {
    if (SecureStore.getItem('shortcuts.server') !== pointer) {
      SecureStore.setItem('shortcuts.server', pointer, TOKEN_OPTIONS);
    }
  } catch {
    // A locked Keychain must not prevent the app from starting.
  }
}
syncShortcutServer();

/** This device's token for the server, or null when it is not paired. */
export function serverToken(): string | null {
  if (!state) return null;
  try {
    const token = SecureStore.getItem(tokenKey(state.url), TOKEN_OPTIONS);
    if (token !== null) return token || null;
    const old = SecureStore.getItem(oldTokenKey(state.url));
    if (!old) return null;
    SecureStore.setItem(tokenKey(state.url), old, TOKEN_OPTIONS);
    SecureStore.deleteItemAsync(oldTokenKey(state.url)).catch(() => undefined);
    return old;
  } catch {
    return null;
  }
}

function deleteToken(url: string) {
  // Blank at once (reads are synchronous), then gone.
  for (const key of [tokenKey(url), oldTokenKey(url)]) {
    try {
      SecureStore.setItem(key, '', TOKEN_OPTIONS);
    } catch {
      // Not important.
    }
    SecureStore.deleteItemAsync(key).catch(() => undefined);
  }
}

/** The server no longer knows this device: its token goes and the app asks to pair again (same URL filled in). */
export function forgetToken() {
  if (!state) return;
  deleteToken(state.url);
  save({ ...state });
}

/** Forget the server and this device's token for it; the app goes back to pairing. */
export function unpairServer() {
  if (state) deleteToken(state.url);
  save(null);
}

/** `myserver.example.ts.net:8444` → `https://myserver.example.ts.net:8444`; null when it is not a URL. */
export function normalizeServerUrl(input: string): string | null {
  const text = input.trim().replace(/\/+$/, '');
  if (!text) return null;
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return null;
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** `dabloons://pair?url=…&code=…` (the QR code `dabloons pair` shows) → its parts. */
export function parsePairLink(link: string): { url: string; code: string } | null {
  const match = /^dabloons:\/\/\/?pair\?(.*)$/i.exec(link.trim());
  if (!match) return null;
  const params = new URLSearchParams(match[1]);
  const url = normalizeServerUrl(params.get('url') ?? '');
  const code = params.get('code')?.trim();
  return url && code ? { url, code } : null;
}

export type ServerCheck = { ok: true; name: string; push: boolean } | { ok: false; error: string };

/** Whether `url` answers like a dabloons server (GET /v1/health, which needs no token). */
export async function checkServer(url: string, timeoutMs = 8000): Promise<ServerCheck> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${url}/v1/health`, { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!response.ok) return { ok: false, error: `The server answered ${response.status}` };
    const body = (await response.json().catch(() => null)) as { status?: string; name?: string; push?: boolean } | null;
    if (body?.status !== 'ok') return { ok: false, error: 'This is not a dabloons server' };
    return { ok: true, name: body.name ?? '', push: Boolean(body.push) };
  } catch {
    return { ok: false, error: controller.signal.aborted ? 'No answer within 8 seconds' : 'Could not reach it' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pair with a server: trade the one-time code from `dabloons pair` for this
 * device's token and make it the app's server (replacing any other). Throws
 * with a message for the user when it fails.
 */
export async function pairServer(url: string, code: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${url}/v1/pair`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.trim(), name: Constants.deviceName || 'iPhone' }),
    });
  } catch {
    throw new Error(`Could not reach ${url}`);
  }
  const body = (await response.json().catch(() => null)) as {
    token?: string;
    device?: { id: string };
    server?: { name?: string };
    detail?: string;
  } | null;
  if (!response.ok || !body?.token) {
    throw new Error(body?.detail || (response.status === 404 ? 'This server is too old to pair; update it' : `Pairing failed (${response.status})`));
  }
  if (state && state.url !== url) deleteToken(state.url);
  SecureStore.setItem(tokenKey(url), body.token, TOKEN_OPTIONS);
  save({ url, name: body.server?.name, deviceId: body.device?.id });
}
