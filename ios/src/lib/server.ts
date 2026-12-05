/**
 * Which dabloons server the app talks to. Nothing is built in: the user pairs
 * with a server (a QR code from `dabloons pair`, or its URL and one-time code),
 * can pair with several and switch between them in Settings. The list lives
 * in expo-sqlite's key-value store; each server's device token in the
 * Keychain (expo-secure-store).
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

type Saved = { servers: Server[]; active: string | null };

const KEY = 'servers';
const listeners = new Set<() => void>();

function read(): Saved {
  try {
    const saved = JSON.parse(Storage.getItemSync(KEY) ?? '') as { servers: (Server | string)[]; active: string | null };
    if (Array.isArray(saved.servers)) {
      // Before pairing, servers were bare URLs: kept, and they ask to be paired.
      const servers = saved.servers.map((server) => (typeof server === 'string' ? { url: server } : server));
      return { servers, active: saved.active ?? null };
    }
  } catch {
    // Nothing saved yet.
  }
  return { servers: [], active: null };
}

let state = read();

function save(next: Saved) {
  state = next;
  Storage.setItemSync(KEY, JSON.stringify(next));
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The active server's base URL (no trailing slash), or null before one is set. */
export function serverUrl(): string | null {
  return state.active;
}

export function useServers(): Saved {
  return useSyncExternalStore(subscribe, () => state);
}

/** A short stable id for a server, for naming its local files and Keychain item. */
export function serverKey(url: string): string {
  let hash = 5381;
  for (let i = 0; i < url.length; i++) hash = ((hash << 5) + hash + url.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

const tokenKey = (url: string) => `token.${serverKey(url)}`;

/** This device's token for `url`, or null when it is not paired. */
export function serverToken(url: string | null = state.active): string | null {
  if (!url) return null;
  try {
    return SecureStore.getItem(tokenKey(url)) || null;
  } catch {
    return null;
  }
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

/** Makes a saved server the active one. */
export function selectServer(url: string) {
  if (state.servers.some((server) => server.url === url)) save({ ...state, active: url });
}

/** Forgets a server and its token; removing the active one switches to the next saved one, if any. */
export function removeServer(url: string) {
  try {
    SecureStore.deleteItemAsync(tokenKey(url)).catch(() => undefined);
  } catch {
    // Not important.
  }
  const servers = state.servers.filter((server) => server.url !== url);
  save({ servers, active: state.active === url ? (servers[0]?.url ?? null) : state.active });
}

/** Marks `url` as unpaired (the server no longer knows this device): its token goes. */
export function forgetToken(url: string) {
  // Blank at once (reads are synchronous), then gone.
  try {
    SecureStore.setItem(tokenKey(url), '');
  } catch {
    // Not important.
  }
  SecureStore.deleteItemAsync(tokenKey(url)).catch(() => undefined);
  save({ ...state });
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
 * device's token, save the server and switch to it. Throws with a message for
 * the user when it fails.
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
  SecureStore.setItem(tokenKey(url), body.token);
  const server: Server = { url, name: body.server?.name, deviceId: body.device?.id };
  save({ servers: [...state.servers.filter((s) => s.url !== url), server], active: url });
}
