import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { dabloonsApi } from '@/lib/api';
import type { DraftAttachment } from '@/lib/attachments';
import { followChat } from '@/lib/chat-stream';
import { draftPreview, forgetComposer, selectComposer } from '@/lib/composer-drafts';
import { serverUrl } from '@/lib/server';
import type { ChatAction, ChatMessage, ChatSession, ChatSummary, LiveFrame } from '@/lib/types';

type Outgoing = { message: ChatMessage; files: DraftAttachment[]; sessionId: string; error?: string };

function delivered(session: ChatSession | null, id: string) {
  return session?.queued?.some((message) => message.id === id) || session?.messages.some((message) => message.id === id);
}

/** One ordered view of the stream, HTTP snapshots and messages still uploading. */
export function useChat() {
  const [chat, setChat] = useState<ChatSession | null>(null);
  const [live, setLive] = useState<LiveFrame | null>(null);
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const [controlling, setControlling] = useState<ChatAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [sessions, setSessions] = useState<ChatSummary[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const changingRef = useRef(false);
  const vacant = useRef<string | undefined>(undefined);
  const requests = useRef(0);
  const server = serverUrl();
  const latest = useRef<ChatSession | null>(null);
  const writes = useRef(Promise.resolve());

  const refreshHistory = useCallback(async () => {
    const seq = ++requests.current;
    try {
      const rows = await dabloonsApi.chats();
      if (seq !== requests.current || server !== serverUrl()) return;
      setSessions(rows);
      setHistoryError(null);
    } catch (cause) {
      if (seq === requests.current) setHistoryError(cause instanceof Error ? cause.message : 'Could not load chats');
    }
  }, [server]);

  const receive = useCallback((next: ChatSession, activity?: LiveFrame) => {
    if (server !== serverUrl()) return;
    const previous = latest.current;
    // A POST can arrive after the stream already delivered the finished answer.
    if (previous && next.revision <= previous.revision) return;
    latest.current = next;
    const switched = previous && previous.id !== next.id;
    if (!previous || switched) selectComposer(next.id);
    // Refresh summaries at turn boundaries, not on every streamed token.
    if (switched || previous?.running !== next.running || (!previous?.messages.length && next.messages.length)) void refreshHistory();
    if (switched) {
      setGeneration((value) => value + 1);
      setError(null);
    }
    setChat(next);
    setConnectionError(null);
    // Keep the streaming text across an HTTP acknowledgment for a queued steer.
    const sameTurn = !switched && previous?.running && next.running && previous.messages.at(-1)?.id === next.messages.at(-1)?.id;
    setLive((current) => activity ?? (sameTurn ? current : null));
    setOutgoing((items) => items.length ? items.filter(({ message, sessionId }) => sessionId !== next.id || !delivered(next, message.id)) : items);
  }, [refreshHistory, server]);

  // A switched-away answer no longer has a live stream on this device.
  const background = sessions?.some((item) => item.id !== chat?.id && item.running);
  useEffect(() => {
    if (!background) return;
    const poll = setInterval(() => {
      if (AppState.currentState === 'active') void refreshHistory();
    }, 4000);
    return () => clearInterval(poll);
  }, [background, refreshHistory]);

  useEffect(() => {
    let controller: AbortController | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    const disconnect = () => {
      controller?.abort();
      clearInterval(poll);
    };
    const connect = () => {
      disconnect();
      controller = new AbortController();
      const { signal } = controller;
      let lastFrame = Date.now();
      let loading = false;
      const refresh = async () => {
        if (loading || signal.aborted) return;
        loading = true;
        const before = latest.current;
        try {
          const next = await dabloonsApi.chat();
          if (!signal.aborted) receive(next);
        } catch (cause) {
          if (!signal.aborted && before === latest.current) {
            setConnectionError(cause instanceof Error ? cause.message : 'Could not load the chat');
          }
        } finally {
          loading = false;
        }
      };
      void refresh();
      void followChat(({ session, live }) => {
        if (signal.aborted) return;
        lastFrame = Date.now();
        receive(session, live);
      }, signal, refresh);
      // A stalled stream (even one still sending heartbeats) must not leave the
      // beam on. Idle chats and actively streaming answers need no polling.
      poll = setInterval(() => {
        if (latest.current?.running && Date.now() - lastFrame >= 6000) void refresh();
      }, 6000);
    };
    connect();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        connect();
        void refreshHistory();
      }
      else if (state === 'background') disconnect();
    });
    return () => {
      disconnect();
      subscription.remove();
    };
  }, [generation, receive, refreshHistory]);

  const dismiss = (id: string) => setOutgoing((items) => items.filter((item) => item.message.id !== id));

  // Order uploads and controls, not answers. A second Enter can arrive while
  // the first is still uploading; force must reach the server after that send.
  const enqueue = (write: () => Promise<void>) => {
    writes.current = writes.current.then(() => {
      // Never forward a waiting message or its attachments to a newly paired server.
      if (server && server === serverUrl()) return write();
    });
  };

  // A selection change is ordered after pending uploads. A running answer, on
  // the other hand, stays in its own conversation and can finish in the background.
  const change = async (operation: () => Promise<ChatSession | ChatSummary[]>, deleted?: string) => {
    if (changingRef.current || server !== serverUrl()) return false;
    changingRef.current = true;
    setChanging(true);
    try {
      await writes.current;
      if (server !== serverUrl()) return false;
      const result = await operation();
      if (server !== serverUrl()) return false;
      if (deleted) {
        forgetComposer(deleted);
        setOutgoing((items) => items.filter((item) => item.sessionId !== deleted));
        setSessions((rows) => rows?.filter((item) => item.id !== deleted) ?? null);
      }
      if (Array.isArray(result)) {
        ++requests.current;
        setSessions(result);
      } else {
        receive(result);
        // An inactive deletion doesn't change the current stream. Also handle
        // the case where its replacement chat arrived before the HTTP reply.
        if (deleted) void refreshHistory();
      }
      setHistoryError(null);
      void Haptics.selectionAsync();
      return true;
    } catch (cause) {
      // The write may have landed even if its response was lost.
      setGeneration((value) => value + 1);
      void refreshHistory();
      throw cause;
    } finally {
      changingRef.current = false;
      setChanging(false);
    }
  };

  const upload = ({ message, files, sessionId }: Outgoing) => {
    setError(null);
    setOutgoing((items) => [...items.filter((item) => item.message.id !== message.id), { message, files, sessionId }]);
    enqueue(async () => {
      try {
        const attachments = files.map(({ name, mimeType, data }) => ({ name, mimeType, data }));
        receive(await dabloonsApi.sendChatMessage(message.content, attachments, sessionId, message.id));
        dismiss(message.id);
      } catch (cause) {
        if (delivered(latest.current, message.id)) return;
        // Keep a failed message with its files, never overwrite a newer draft.
        const reason = cause instanceof Error ? cause.message : 'Could not send this message';
        setOutgoing((items) => items.map((item) => item.message.id === message.id ? { ...item, error: reason } : item));
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      }
    });
  };

  const send = (content: string, files: DraftAttachment[], replyTo?: string) => {
    if (!chat || changingRef.current) return;
    // A native press can arrive just after a stream update or a switch to another chat.
    const current = latest.current;
    if (replyTo && (current?.id !== chat.id || current.running || current.paused || current.queued.length || current.messages.at(-1)?.id !== replyTo)) return;
    const message: ChatMessage = {
      id: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`,
      role: 'user', content, created_at: new Date().toISOString(),
      attachments: files.map(({ key, name, mimeType, size, uri }) => ({ id: key, name, mimeType, size, uri })),
    };
    upload({ message, files, sessionId: chat.id });
    return message.id;
  };

  const control = (action: ChatAction, messageId?: string) => {
    if (!chat || controlling || changingRef.current) return;
    void Haptics.selectionAsync();
    setControlling(action);
    setError(null);
    const sessionId = chat.id;
    enqueue(async () => {
      try {
        receive(await dabloonsApi.controlChat(sessionId, action, messageId));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not update the chat');
      } finally {
        setControlling(null);
      }
    });
  };

  function openChat(id?: string) {
    // New → browse history → New shouldn't allocate another empty conversation.
    // Never suggest reusing another device's blank chat or one with a local draft.
    if (id && chat && !chat.messages.length && !draftPreview(chat.id) && !outgoing.some((item) => item.sessionId === chat.id)) {
      vacant.current = chat.id;
    }
    const reuse = vacant.current;
    if (!id) vacant.current = undefined;
    return change(() => dabloonsApi.openChat(id, reuse));
  }

  const history = sessions?.flatMap((row) => {
    if (!row.empty) return [row];
    const pending = outgoing.find((item) => item.sessionId === row.id)?.message;
    const preview = draftPreview(row.id) || pending?.content || pending?.attachments?.[0]?.name;
    return preview ? [{ ...row, title: `Draft: ${preview.slice(0, 65)}` }] : [];
  }) ?? null;

  return {
    chat, live, outgoing: outgoing.filter((item) => item.sessionId === chat?.id),
    send, retry: upload, dismiss, control, controlling, error, setError, connectionError,
    sessions: history, historyError, refreshHistory, changing, background, openChat,
    editChat: (id: string, edit: { title?: string; pinned?: boolean }) => change(() => dabloonsApi.editChat(id, edit)),
    deleteChat: (id: string) => change(() => dabloonsApi.deleteChat(id), id),
  };
}
