/**
 * The AI chat composer's text and attachments, kept outside the chat screen so that
 * `<ShareIntake>` can add what was shared from another app whether or not the
 * chat is on screen: the screen reads them on every render, so nothing is
 * lost while it is mounting, frozen or hidden. A share also asks for the
 * message box to take focus (`focusPending`), and a failed share leaves its
 * reason in `error` for the chat to show.
 */
import { useSyncExternalStore } from 'react';

import { type DraftAttachment, MAX_ATTACHMENTS } from '@/lib/attachments';
import { serverUrl } from '@/lib/server';

type ComposerState = { text: string; drafts: DraftAttachment[]; focusPending: boolean; error: string | null };

const empty = (): ComposerState => ({ text: '', drafts: [], focusPending: false, error: null });
let state = empty();
let owner: string | null = null;
let selected: string | null = null;
const parked = new Map<string, ComposerState>();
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

/** Keep drafts in memory with their chat, never in the next chat or on another server. */
function checkServer() {
  if (owner === serverUrl()) return;
  owner = serverUrl();
  selected = null;
  parked.clear();
  state = empty();
}

export function selectComposer(id: string) {
  checkServer();
  if (id === selected) return;
  const first = !selected;
  if (selected && (state.text || state.drafts.length)) parked.set(selected, state);
  selected = id;
  update(parked.get(id) ?? (first ? state : empty()));
  parked.delete(id);
}

/** A draft belongs in the sidebar on this device only, not on the shared server. */
export function draftPreview(id: string) {
  if (owner !== serverUrl()) return undefined;
  const draft = selected === id ? state : parked.get(id);
  return draft?.text.trim() || draft?.drafts[0]?.name;
}

export function forgetComposer(id: string) {
  parked.delete(id);
  if (selected === id) update(empty());
}

export function setComposerText(id: string, text: string) {
  // iOS may deliver one final change from the previous native text field on blur.
  if (selected === id && owner === serverUrl()) update({ text });
}

export function setComposerDrafts(next: DraftAttachment[] | ((current: DraftAttachment[]) => DraftAttachment[])) {
  const drafts = typeof next === 'function' ? next(state.drafts) : next;
  update({ drafts: drafts.slice(0, MAX_ATTACHMENTS) });
}

/** Files shared from another app: into the composer, and the message box should take focus. */
export function shareIntoComposer(drafts: DraftAttachment[]) {
  checkServer();
  update({ drafts: [...state.drafts, ...drafts].slice(0, MAX_ATTACHMENTS), focusPending: true });
}

export function shareFailed(error: string) {
  checkServer();
  update({ error });
}

export function composerFocused() {
  if (state.focusPending) update({ focusPending: false });
}

export function shareErrorShown() {
  if (state.error) update({ error: null });
}
