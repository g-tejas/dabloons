import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';

export type WidgetPreviewProps = ViewProps & {
  /** The widget's name in app.json (e.g. DabloonsExpenses). */
  name: string;
  family: 'systemSmall' | 'systemMedium';
  renderingMode?: 'fullColor' | 'accented';
  /** Change it to render again after a new snapshot. */
  revision?: number;
};

/** A home screen widget rendered in the app (iOS only; see WidgetPreviewModule.swift). */
export const WidgetPreview: ComponentType<WidgetPreviewProps> = requireNativeView('WidgetPreview');

const native = requireOptionalNativeModule<{ simulatorArgument(key: string): string | null }>('WidgetPreview');

/**
 * A launch argument, in the simulator only (null on a device):
 * `-DabloonsLink <pairing link>` pairs as that link would, and
 * `-DabloonsOpen <path>` opens that screen, and `-DabloonsScroll <points>`
 * starts Home scrolled that far down. For scripts driving the simulator.
 */
export function simulatorArgument(key: 'DabloonsLink' | 'DabloonsOpen' | 'DabloonsScroll'): string | null {
  return native?.simulatorArgument(key) ?? null;
}
