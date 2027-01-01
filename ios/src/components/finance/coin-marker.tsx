import { Canvas, Circle, Group, Path } from '@shopify/react-native-skia';
import type { PropsWithChildren } from 'react';
import { StyleSheet } from 'react-native';

import { AppColors } from '@/constants/theme';

// Leave room for the full coin at the first and last dates without moving
// the data or changing the gesture coordinates.
const bleed = 12;
const canvas = { ...StyleSheet.absoluteFill, left: -bleed, right: -bleed };

export function ChartCanvas({ children }: PropsWithChildren) {
  return (
    <Canvas style={canvas}>
      <Group transform={[{ translateX: bleed }]}>{children}</Group>
    </Canvas>
  );
}

/** The four-pointed pupil from Penny's gold eye. Only shown at rest. */
export function CoinMarker({ x, y }: { x: number; y: number }) {
  return (
    <Group transform={[{ translateX: x }, { translateY: y }]}>
      <Circle cx={0} cy={0} r={11} color={AppColors.background} />
      <Circle cx={0} cy={0} r={9} color={AppColors.coin} />
      <Path color={AppColors.background} path="M0 -7 C.8 -2 2 -.8 7 0 C2 .8 .8 2 0 7 C-.8 2 -2 .8 -7 0 C-2 -.8 -.8 -2 0 -7Z" />
    </Group>
  );
}
