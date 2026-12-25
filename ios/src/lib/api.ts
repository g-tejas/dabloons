import { forgetToken, serverToken, serverUrl } from '@/lib/server';
import type { ChatAction, ChatSession, ChatSummary, Health } from '@/lib/types';
import type { Settings } from '@/lib/settings';

/** The user's settings (lib/settings.ts) as the server has them. */
export type SettingsDoc = {
  /** In effect: the defaults with the file's values over them. */
  settings: Settings;
  defaults: Settings;
  /** Hash of the file, checked on save. */
  version: string;
};

export type AgentInstructions = {
  text: string;
  /** Hash of the text, checked on save. */
  version: string;
  /** When the file last changed (ISO). */
  modified: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The active server's base URL; throws when none is set (the app asks for one first). */
export function apiUrl(): string {
  const url = serverUrl();
  if (!url) throw new ApiError('No server set');
  return url;
}

/** Headers every request to the active server carries: this device's token. */
export function authHeaders(): Record<string, string> {
  const token = serverToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** A 401: the server no longer knows this device (unpaired), so its token goes and the app asks to pair again. */
export function unpaired(): ApiError {
  forgetToken();
  return new ApiError('This device is not paired with the server any more. Pair it again.', 401);
}

function detailMessage(detail: unknown): string | undefined {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) =>
        typeof item === 'object' && item && 'msg' in item ? String(item.msg) : String(item),
      )
      .join('\n');
  }
  return undefined;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = apiUrl();
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...authHeaders(),
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiError(`Could not reach dabloons at ${base}`);
  }

  if (response.status === 401) throw unpaired();
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      message = detailMessage(body.detail) || message;
    } catch {
      // Keep the HTTP status when the response is not JSON.
    }
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function json(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

/** A stalled upload or control request must not block the messages behind it forever. */
async function chatRequest<T = ChatSession>(path: string, init?: RequestInit, timeout = 15_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await request<T>(`/v1/chat${path}`, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export type OpenRouterUsage = {
  balance: number | null;
  today: number;
  week: number;
  month: number;
  total: number;
  monthlyLimit: number | null;
  remaining: number | null;
};

export type AgentModel = { id: string; name: string; isDefault: boolean };

export const dabloonsApi = {
  health: () => request<Health>('/v1/health'),
  chat: () => chatRequest(''),
  chats: () => chatRequest<ChatSummary[]>('/sessions'),
  readChat: (id: string, entry: string) => chatRequest<void>(`/sessions/${encodeURIComponent(id)}/read`, json('POST', { entry })),
  openChat: (id?: string, reuse?: string) => id
    ? chatRequest(`/sessions/${encodeURIComponent(id)}/select`, { method: 'POST' })
    : chatRequest('/sessions', json('POST', { reuse })),
  editChat: (id: string, edit: { title?: string; pinned?: boolean }) =>
    chatRequest<ChatSummary[]>(`/sessions/${encodeURIComponent(id)}`, json('PATCH', edit)),
  deleteChat: (id: string) => chatRequest(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** A message, with any attachments as base64 (the server saves them for the agent). */
  sendChatMessage: (
    content: string,
    attachments: { name: string; mimeType: string; data: string }[] = [],
    sessionId?: string,
    requestId?: string,
  ) => chatRequest('/messages', json('POST', { content, attachments, sessionId, requestId }), attachments.length ? 90_000 : 15_000),
  // The existing wire action 'pause' aborts the run; nothing resumes on its own.
  controlChat: (sessionId: string, action: ChatAction, messageId?: string) =>
    chatRequest('/control', json('POST', { sessionId, action: action === 'stop' ? 'pause' : action, messageId })),

  /** The agent's instructions (the server's --agent-md file). Saving needs the version you read: a 409 means it changed since. */
  agentModels: (provider: string, signal: AbortSignal) =>
    request<AgentModel[]>(`/v1/agent/models/${encodeURIComponent(provider)}`, { signal }),
  openRouterUsage: (signal: AbortSignal) => request<OpenRouterUsage>('/v1/agent/openrouter/usage', { signal }),
  instructions: () => request<AgentInstructions>('/v1/agent/instructions'),
  saveInstructions: (text: string, version: string) =>
    request<AgentInstructions>('/v1/agent/instructions', json('PUT', { text, version })),

  /** The user's settings (the server's --cfg file). Saving sends them whole, with the version read: a 409 means they changed since. */
  settings: () => request<SettingsDoc>('/v1/settings'),
  saveSettings: (settings: Settings, version: string) => request<SettingsDoc>('/v1/settings', json('PUT', { settings, version })),

  /** Approve a pending transaction (a notification's button; the app itself confirms over the socket). */
  confirmTransaction: (id: string, revision: string) =>
    request<void>('/v1/transactions/confirm', json('POST', { id, revision })),

  /** A review comment on a pending transaction; the agent acts on it in the background. */
  commentOnTransaction: (id: string, revision: string, comment: string) =>
    request<{ run: string }>('/v1/transactions/comment', json('POST', { id, revision, comment })),
};

/** An attachment sent in the chat, as an image source (with this device's token). */
export function attachmentSource(id: string): { uri: string; headers: Record<string, string> } {
  return { uri: `${apiUrl()}/v1/chat/attachments/${encodeURIComponent(id)}`, headers: authHeaders() };
}
