import { applicationId } from 'expo-application';
import { router } from 'expo-router';
import { useShareIntent } from 'expo-share-intent';
import { useEffect } from 'react';

import { fromShared } from '@/lib/attachments';
import { shareFailed, shareIntoComposer } from '@/lib/composer-drafts';

/**
 * Receives what is shared to dabloons from another app's share sheet (the
 * expo-share-intent extension opens the app with it): the files go to the AI
 * chat's composer (`lib/composer-drafts.ts`) and the app switches to the AI tab. Problems are shown in
 * the chat too: an Alert raised while the app is still coming to the
 * foreground can be dropped.
 */
export function ShareIntake() {
  // Dev has no share extension or App Group. Even resetting on background needs one.
  const { hasShareIntent, shareIntent, resetShareIntent, error } = useShareIntent(
    applicationId === 'com.gtejas.dabloons.dev' ? { disabled: true } : undefined,
  );

  useEffect(() => {
    if (!hasShareIntent) return;
    const files = shareIntent.files ?? [];
    resetShareIntent();
    if (!files.length) return;
    router.navigate('/(tabs)/(assistant)');
    fromShared(files)
      .then(shareIntoComposer)
      .catch((cause) => shareFailed(cause instanceof Error ? cause.message : 'Could not attach what was shared'));
  }, [hasShareIntent, shareIntent, resetShareIntent]);

  useEffect(() => {
    if (error) shareFailed(error);
  }, [error]);

  return null;
}
