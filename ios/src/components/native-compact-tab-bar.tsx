import { requireNativeView } from 'expo';
import { useMemo } from 'react';
import { Image } from 'react-native';
import type {
  ImageSourcePropType,
  NativeSyntheticEvent,
  ViewProps,
} from 'react-native';

/**
 * SDK 57 adapter for expo-native-compact-tabs 0.2.1.
 *
 * The package's native Swift/Kotlin implementation is autolinked as usual.
 * This wrapper calls the same native view through Expo's public SDK export,
 * avoiding a direct app dependency on expo-modules-core.
 */
export type NativeCompactTabBarItem = {
  key: string;
  label: string;
  icon: ImageSourcePropType;
  animationFrames?: readonly ImageSourcePropType[];
  accessibilityLabel?: string;
  /** A dot on the icon, e.g. something waiting there. */
  badge?: boolean;
};

type NativeCompactTabBarProps = ViewProps & {
  items: readonly NativeCompactTabBarItem[];
  selectedIndex: number;
  compact: boolean;
  tintColor?: string;
  inactiveTintColor?: string;
  expandedHorizontalInset?: number;
  compactWidth?: number;
  expandedHeight?: number;
  compactHeight?: number;
  animationFrameDuration?: number;
  selectionDragEnabled?: boolean;
  onTabSelected?: (event: NativeSyntheticEvent<{ index: number }>) => void;
};

type NativeItem = {
  key: string;
  label: string;
  imageUri: string;
  imageScale: number;
  animationFrameUris: string[];
  animationFrameScales: number[];
  accessibilityLabel?: string;
  badge: boolean;
};

type NativeProps = Omit<NativeCompactTabBarProps, 'items'> & { items: NativeItem[] };

const NativeCompactTabBarView = requireNativeView<NativeProps>(
  'ExpoNativeCompactTabs',
  'ExpoNativeCompactTabsView',
);

function resolveImage(source: ImageSourcePropType, itemKey: string) {
  const resolved = Image.resolveAssetSource(source);
  if (!resolved?.uri) {
    throw new Error(`Could not resolve the compact tab icon for "${itemKey}".`);
  }
  return { scale: resolved.scale ?? 0, uri: resolved.uri };
}

export function NativeCompactTabBar({ items, ...props }: NativeCompactTabBarProps) {
  const nativeItems = useMemo(
    () =>
      items.map((item) => {
        const image = resolveImage(item.icon, item.key);
        const frames = (item.animationFrames ?? []).map((frame) =>
          resolveImage(frame, item.key),
        );
        return {
          accessibilityLabel: item.accessibilityLabel,
          badge: item.badge ?? false,
          animationFrameScales: frames.map((frame) => frame.scale),
          animationFrameUris: frames.map((frame) => frame.uri),
          imageScale: image.scale,
          imageUri: image.uri,
          key: item.key,
          label: item.label,
        };
      }),
    [items],
  );

  return <NativeCompactTabBarView {...props} items={nativeItems} />;
}
