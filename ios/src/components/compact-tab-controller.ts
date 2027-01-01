import type { ScrollGeometry } from '@expo/ui/swift-ui';
import type { ModifierConfig } from '@expo/ui/swift-ui/modifiers';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { ScrollViewInstance } from 'react-native';
import {
  useAnimatedScrollHandler,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

let compact = false;
const listeners = new Set<() => void>();
const scrollRefs = new Map<string, { current: ScrollViewInstance | null }>();
const pendingScrolls = new Map<string, boolean>();

function setCompact(next: boolean) {
  if (compact === next) return;
  compact = next;
  listeners.forEach((listener) => listener());
}

function useCompact() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => compact);
}

function expand() {
  setCompact(false);
}

function scrollToTop(key: string, animated = true) {
  expand();
  const scrollView = scrollRefs.get(key)?.current;
  if (!scrollView) {
    pendingScrolls.set(key, animated);
    return false;
  }
  pendingScrolls.delete(key);
  scrollView.scrollTo({ animated, y: 0 });
  return true;
}

function useCollapsingScroll(key?: string) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollY = useSharedValue(0);
  const anchor = useSharedValue(0);

  useEffect(() => {
    if (!key) return;
    scrollRefs.set(key, scrollRef);
    const pendingAnimated = pendingScrolls.get(key);
    let frame: number | undefined;
    if (pendingAnimated !== undefined) {
      frame = requestAnimationFrame(() => {
        pendingScrolls.delete(key);
        scrollRef.current?.scrollTo({ animated: pendingAnimated, y: 0 });
      });
    }
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (scrollRefs.get(key) === scrollRef) scrollRefs.delete(key);
    };
  }, [key]);

  const onScroll = useAnimatedScrollHandler({
    onBeginDrag: (event) => {
      const maximum = Math.max(event.contentSize.height - event.layoutMeasurement.height, 0);
      anchor.value = Math.min(Math.max(event.contentOffset.y, 0), maximum);
    },
    onScroll: (event) => {
      const maximum = Math.max(event.contentSize.height - event.layoutMeasurement.height, 0);
      const offset = Math.min(Math.max(event.contentOffset.y, 0), maximum);
      scrollY.value = offset;
      if (offset <= 28) {
        anchor.value = offset;
        scheduleOnRN(setCompact, false);
        return;
      }
      const travel = offset - anchor.value;
      if (travel > 10) {
        anchor.value = offset;
        scheduleOnRN(setCompact, true);
      } else if (travel < -10) {
        anchor.value = offset;
        scheduleOnRN(setCompact, false);
      }
    },
  });

  return { onScroll, scrollRef, scrollY };
}

export const tabBarController = { expand, scrollToTop, useCollapsingScroll, useCompact };

/**
 * Bridges Expo UI's native SwiftUI scroll geometry into the compact tab bar.
 * This lets List and Form screens participate without replacing them with
 * JavaScript scroll views.
 */
export function useNativeCollapsingScroll(onPullDown?: () => void) {
  const anchor = useRef(0);
  const pullTriggered = useRef(false);

  useEffect(() => () => setCompact(false), []);

  const handleGeometryChange = useCallback(
    (geometry: ScrollGeometry) => {
      const rawOffset = geometry.contentOffsetY;
      if (rawOffset <= -28 && !pullTriggered.current) {
        pullTriggered.current = true;
        onPullDown?.();
      } else if (rawOffset >= 0) {
        pullTriggered.current = false;
      }

      const maximum = Math.max(geometry.contentHeight - geometry.containerHeight, 0);
      const offset = Math.min(Math.max(rawOffset, 0), maximum);

      if (offset <= 28) {
        anchor.current = offset;
        setCompact(false);
        return;
      }

      const travel = offset - anchor.current;
      if (travel > 10) {
        anchor.current = offset;
        setCompact(true);
      } else if (travel < -10) {
        anchor.current = offset;
        setCompact(false);
      }
    },
    [onPullDown],
  );

  return {
    $type: 'onScrollGeometryChange',
    eventListener: handleGeometryChange,
  } satisfies ModifierConfig;
}
