import { Chart, Circle, HStack, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  clipShape,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  padding,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

export type CategoriesWidgetProps = {
  monthLabel: string;
  budgetLabel?: string;
  /** The largest categories this month, then "Other". */
  slices: {
    name: string;
    amount: number;
    amountLabel: string;
    shareLabel: string;
    color: string;
  }[];
  totalCompactLabel: string;
};

/** This month's spending by category: a ring with the total in the middle, and a legend (medium only). */
const CategoriesWidget = (props: CategoriesWidgetProps, environment: WidgetEnvironment) => {
  'widget';
  'use no memo';

  // The widget runtime does not flatten nested child arrays: a mapped list must
  // be a container's only child.
  const isFullColor = environment.widgetRenderingMode == null || environment.widgetRenderingMode === 'fullColor';
  const primary = isFullColor ? '#FFF3DB' : '#FFFFFF';
  const secondary = isFullColor ? '#BFB6C0' : '#D1D1D6';
  const tertiary = isFullColor ? '#BFB6C0' : '#A1A1A6';
  const slices = props.slices || [];
  const ring = 128;
  const data =
    slices.length > 0
      ? slices.map((slice) => ({
          x: slice.name,
          y: slice.amount,
          color: isFullColor ? slice.color : primary,
        }))
      : [{ x: 'none', y: 1, color: isFullColor ? '#342F37' : '#FFFFFF33' }];

  const Ring = () => {
    'use no memo';

    return (
      <ZStack modifiers={[frame({ height: ring, width: ring })]}>
        <Chart
          animate={false}
          data={data}
          pieStyle={{ angularInset: 1.5, innerRadius: 0.74 }}
          showGrid={false}
          showLegend={false}
          type="pie"
          modifiers={[frame({ height: ring, width: ring })]}
        />
        <VStack spacing={0}>
          <Text
            modifiers={[
              font({ size: 20, weight: 'semibold', design: 'rounded' }),
              foregroundStyle(primary),
              lineLimit(1),
              minimumScaleFactor(0.6),
              monospacedDigit(),
              frame({ width: ring * 0.62 }),
            ]}>
            {props.totalCompactLabel || '$0'}
          </Text>
          <Text modifiers={[font({ size: 10, weight: 'semibold' }), foregroundStyle(tertiary), lineLimit(1)]}>
            {props.budgetLabel || (props.monthLabel ? props.monthLabel.slice(0, 3) : '')}
          </Text>
        </VStack>
      </ZStack>
    );
  };

  const Legend = () => {
    'use no memo';

    return (
      <VStack alignment="leading" spacing={7} modifiers={[frame({ maxWidth: Infinity })]}>
        {slices.map((slice, i) => (
          <HStack key={i} spacing={7} modifiers={[frame({ maxWidth: Infinity })]}>
            <Circle
              modifiers={[frame({ height: 8, width: 8 }), foregroundStyle(isFullColor ? slice.color : primary)]}
            />
            <Text
              modifiers={[
                font({ size: 13, weight: 'medium' }),
                foregroundStyle(primary),
                lineLimit(1),
                minimumScaleFactor(0.8),
              ]}>
              {slice.name}
            </Text>
            <Spacer />
            <Text
              modifiers={[
                font({ size: 13, weight: 'medium' }),
                foregroundStyle(secondary),
                lineLimit(1),
                monospacedDigit(),
              ]}>
              {slice.amountLabel}
            </Text>
          </HStack>
        ))}
      </VStack>
    );
  };

  return (
    <ZStack
      modifiers={[
        containerBackground('#19161B', 'widget'),
        clipShape('containerRelativeShape'),
        frame({ maxHeight: Infinity, maxWidth: Infinity }),
      ]}>
      <HStack
        spacing={20}
        modifiers={[frame({ maxHeight: Infinity, maxWidth: Infinity }), padding({ horizontal: 20, vertical: 16 })]}>
        <Ring />
        {slices.length > 0 ? (
          <Legend />
        ) : (
          <Text
            modifiers={[
              font({ size: 13, weight: 'medium' }),
              foregroundStyle(secondary),
              frame({ maxWidth: Infinity }),
            ]}>
            Nothing spent yet
          </Text>
        )}
      </HStack>
    </ZStack>
  );
};

export default createWidget('DabloonsCategories', CategoriesWidget);
