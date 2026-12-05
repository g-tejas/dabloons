/**
 * The chat's live stream: server-sent events from GET /v1/chat/stream, one
 * frame (the chat plus what the agent is doing) per change.
 */
import { fetch } from 'expo/fetch';

import { apiUrl, authHeaders } from '@/lib/api';
import type { ChatFrame } from '@/lib/types';

/** Follow the chat until `signal` aborts, reconnecting after drops. */
export async function followChat(onFrame: (frame: ChatFrame) => void, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      const response = await fetch(`${apiUrl()}/v1/chat/stream`, {
        headers: { Accept: 'text/event-stream', ...authHeaders() },
        signal,
      });
      if (!response.ok || !response.body) throw new Error(`Chat stream failed (${response.status})`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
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
          if (data) onFrame(JSON.parse(data) as ChatFrame);
          end = buffer.indexOf('\n\n');
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
