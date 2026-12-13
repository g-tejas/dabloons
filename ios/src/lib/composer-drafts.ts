/**
 * The AI chat composer's attachments, kept outside the chat screen so that
 * `<ShareIntake>` can add what was shared from another app whether or not the
 * chat is on screen: the screen reads them on every render, so nothing is
 * lost while it is mounting, frozen or hidden. A share also asks for the
 * message box to take focus (`focusPending`), and a failed share leaves its
 * reason in `error` for the chat to show.
 */
import { useSyncExternalStore } from 'react';

import { type DraftAttachment, MAX_ATTACHMENTS } from '@/lib/attachments';

type ComposerState = { drafts: DraftAttachment[]; focusPending: boolean; error: string | null };

let state: ComposerState = { drafts: [], focusPending: false, error: null };
const listeners = new Set<() => void>();

function update(next: Partial<ComposerState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useComposerDrafts(): ComposerState {
  return useSyncExternalStore(subscribe, () => state);
}

export function setComposerDrafts(next: DraftAttachment[] | ((current: DraftAttachment[]) => DraftAttachment[])) {
  const drafts = typeof next === 'function' ? next(state.drafts) : next;
  update({ drafts: drafts.slice(0, MAX_ATTACHMENTS) });
}

/** Files shared from another app: into the composer, and the message box should take focus. */
export function shareIntoComposer(drafts: DraftAttachment[]) {
  update({ drafts: [...state.drafts, ...drafts].slice(0, MAX_ATTACHMENTS), focusPending: true });
}

export function shareFailed(error: string) {
  update({ error });
}

export function composerFocused() {
  if (state.focusPending) update({ focusPending: false });
}

export function shareErrorShown() {
  if (state.error) update({ error: null });
}
