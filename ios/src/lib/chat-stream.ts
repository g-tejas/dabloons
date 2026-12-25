/**
 * The chat's live stream: server-sent events from GET /v1/chat/stream, one
 * frame (the chat plus what the agent is doing) per change.
 */
import { fetch } from 'expo/fetch';

import { apiUrl, authHeaders } from '@/lib/api';
import type { ChatFrame } from '@/lib/types';

/** Follow the chat until `signal` aborts, reconnecting after drops. */
export async function followChat(onFrame: (frame: ChatFrame) => void, signal: AbortSignal, onDrop: () => void) {
  while (!signal.aborted) {
    // iOS can leave a suspended stream open without ever resolving read().
    // Expect an initial frame, then at least the server's 15-second heartbeat.
    const connection = new AbortController();
    const close = () => connection.abort();
    signal.addEventListener('abort', close, { once: true });
    let timeout = setTimeout(close, 10_000);
    try {
      const response = await fetch(`${apiUrl()}/v1/chat/stream`, {
        headers: { Accept: 'text/event-stream', ...authHeaders() },
        signal: connection.signal,
      });
      if (!response.ok || !response.body) throw new Error(`Chat stream failed (${response.status})`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done || connection.signal.aborted) break;
        clearTimeout(timeout);
        timeout = setTimeout(close, 35_000);
        buffer += decoder.decode(value, { stream: true });
        let end = buffer.indexOf('\n\n');
        while (end >= 0) {
          const event = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = event
            .split('\n')
            .filter((line) => line.startsWith('data: '))
            .map((line) => line.slice(6))
            .join('\n');
          if (data) {
            const frame = JSON.parse(data) as ChatFrame;
            // An SSE error carries only a detail, never a replacement session.
            if (!frame.session || !frame.live) throw new Error('Invalid chat frame');
            onFrame(frame);
          }
          end = buffer.indexOf('\n\n');
        }
      }
    } catch {
      // A dropped connection and a clean end both need a fresh snapshot.
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', close);
      close();
    }
    if (signal.aborted) return;
    onDrop();
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
