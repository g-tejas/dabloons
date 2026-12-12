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
  /** The largest categories this month, then "Other". */
  slices: { name: string; amount: number; amountLabel: string; shareLabel: string; color: string }[];
  totalCompactLabel: string;
  updatedLabel: string;
};

/** This month's spending by category as a ring, the total in the middle. */
const CategoriesWidget = (props: CategoriesWidgetProps, environment: WidgetEnvironment) => {
  'widget';
  'use no memo';

  const isSmall = environment.widgetFamily === 'systemSmall';
  const isFullColor =
    environment.widgetRenderingMode == null || environment.widgetRenderingMode === 'fullColor';
  const primary = isFullColor ? '#F5F1EA' : '#FFFFFF';
  const secondary = isFullColor ? '#B1AAA0' : '#D1D1D6';
  const tertiary = isFullColor ? '#787168' : '#A1A1A6';
  const slices = props.slices || [];
  const ring = isSmall ? 86 : 104;
  const data =
    slices.length > 0
      ? slices.map((slice) => ({ x: slice.name, y: slice.amount, color: isFullColor ? slice.color : primary }))
      : [{ x: 'none', y: 1, color: isFullColor ? '#2A2724' : '#FFFFFF33' }];

  const Ring = () => {
    'use no memo';

    return (
      <ZStack modifiers={[frame({ height: ring, width: ring })]}>
        <Chart
          animate={false}
          data={data}
          pieStyle={{ angularInset: 1.5, innerRadius: 0.68 }}
          showGrid={false}
          showLegend={false}
          type="pie"
          modifiers={[frame({ height: ring, width: ring })]}
        />
        <Text
          modifiers={[
            font({ size: isSmall ? 15 : 17, weight: 'semibold' }),
            foregroundStyle(primary),
            lineLimit(1),
            minimumScaleFactor(0.6),
            monospacedDigit(),
            frame({ width: ring * 0.6 }),
          ]}>
          {props.totalCompactLabel || '$0'}
        </Text>
      </ZStack>
    );
  };

  return (
    <ZStack
      alignment="topLeading"
      modifiers={[
        containerBackground('#1B1A18', 'widget'),
        clipShape('containerRelativeShape'),
        frame({ maxHeight: Infinity, maxWidth: Infinity }),
      ]}>
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[
          frame({ maxHeight: Infinity, maxWidth: Infinity, alignment: 'topLeading' }),
          padding({ all: isSmall ? 14 : 16 }),
        ]}>
        <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
          <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(primary), lineLimit(1)]}>
            {isSmall ? 'Categories' : props.monthLabel || 'This month'}
          </Text>
          <Spacer />
          <Text modifiers={[font({ size: 10, weight: 'medium' }), foregroundStyle(tertiary)]}>
            {props.updatedLabel || 'Open to refresh'}
          </Text>
        </HStack>

        <Spacer />

        {isSmall ? (
          <VStack spacing={6} modifiers={[frame({ maxWidth: Infinity })]}>
            <Ring />
            <Text
              modifiers={[
                font({ size: 10, weight: 'medium' }),
                foregroundStyle(secondary),
                lineLimit(1),
                minimumScaleFactor(0.75),
              ]}>
              {slices.length > 0 ? `${slices[0].name} ${slices[0].shareLabel}` : 'Nothing spent yet'}
            </Text>
          </VStack>
        ) : (
          <HStack spacing={16} modifiers={[frame({ maxWidth: Infinity })]}>
            <Ring />
            <VStack alignment="leading" spacing={5} modifiers={[frame({ maxWidth: Infinity })]}>
              {slices.length === 0 ? (
                <Text modifiers={[font({ size: 12, weight: 'medium' }), foregroundStyle(secondary)]}>
                  Nothing spent yet
                </Text>
              ) : null}
              {slices.map((slice, i) => (
                <HStack key={i} spacing={6} modifiers={[frame({ maxWidth: Infinity })]}>
                  <Circle
                    modifiers={[frame({ height: 7, width: 7 }), foregroundStyle(isFullColor ? slice.color : primary)]}
                  />
                  <Text
                    modifiers={[
                      font({ size: 12, weight: 'medium' }),
                      foregroundStyle(primary),
                      lineLimit(1),
                      minimumScaleFactor(0.8),
                    ]}>
                    {slice.name}
                  </Text>
                  <Spacer />
                  <Text
                    modifiers={[
                      font({ size: 12, weight: 'medium' }),
                      foregroundStyle(secondary),
                      lineLimit(1),
                      monospacedDigit(),
                    ]}>
                    {slice.amountLabel}
                  </Text>
                  <Text
                    modifiers={[
                      font({ size: 10, weight: 'medium' }),
                      foregroundStyle(tertiary),
                      lineLimit(1),
                      monospacedDigit(),
                      frame({ width: 28, alignment: 'trailing' }),
                    ]}>
                    {slice.shareLabel}
                  </Text>
                </HStack>
              ))}
            </VStack>
          </HStack>
        )}
      </VStack>
    </ZStack>
  );
};

export default createWidget('DabloonsCategories', CategoriesWidget);
