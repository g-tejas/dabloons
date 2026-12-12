import { requireNativeView } from 'expo';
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
