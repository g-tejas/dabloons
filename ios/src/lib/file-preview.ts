import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { attachmentSource } from '@/lib/api';
import type { DraftAttachment } from '@/lib/attachments';
import type { ChatAttachment } from '@/lib/types';

export type PreviewAttachment = ChatAttachment | DraftAttachment;

// Quick Look resolves preview() on presentation, not dismissal. Keep the current
// file readable until the next preview or cold start, never in Documents.
export function clearFilePreview() {
  if (Platform.OS !== 'ios') return;
  const cache = new Directory(Paths.cache, 'chat-preview');
  if (cache.exists) cache.delete();
}

let opening = false;

export async function previewFile(attachment: PreviewAttachment, signal: AbortSignal) {
  if (opening || signal.aborted) return;
  opening = true;
  try {
    clearFilePreview();
    let file: File;
    if (attachment.uri) {
      // Local draft or optimistic message: no upload or server request.
      file = new File(attachment.uri);
    } else if ('id' in attachment) {
      const { uri, headers } = attachmentSource(attachment.id);
      const cache = new Directory(Paths.cache, 'chat-preview');
      cache.create();
      // Quick Look uses the extension. Never use the supplied name as a path.
      const suffix = /\.[a-z0-9]{1,12}$/i.exec(attachment.name)?.[0] ?? (attachment.mimeType === 'application/pdf' ? '.pdf' : '');
      file = await File.downloadFileAsync(uri, new File(cache, `preview-${Date.now()}${suffix}`), { headers, signal });
    } else {
      throw new Error('File unavailable');
    }
    if (signal.aborted) return;
    if (!(await file.canPreview({ mimeType: attachment.mimeType }))) return false;
    if (!signal.aborted) await file.preview({ title: attachment.name, mimeType: attachment.mimeType });
    return true;
  } finally {
    opening = false;
  }
}
