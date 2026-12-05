import { BorderBeam as WebBorderBeam } from 'border-beam';
import type { PropsWithChildren } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

type BorderBeamProps = PropsWithChildren<{
  active?: boolean;
  borderRadius?: number;
  colorVariant?: 'colorful';
  duration?: number;
  size?: 'line';
  strength?: number;
  style?: StyleProp<ViewStyle>;
}>;

export function BorderBeam({ children, style, ...props }: BorderBeamProps) {
  return (
    <WebBorderBeam
      {...props}
      style={StyleSheet.flatten(style) as React.CSSProperties}>
      {children}
    </WebBorderBeam>
  );
}
