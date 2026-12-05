import { HStack, RoundedRectangle, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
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

export type ExpensesWidgetProps = {
  expenseCompactLabel: string;
  expenseLabel: string;
  heatmapLevels: number[];
  trendDirection: 'down' | 'flat' | 'up';
  trendLabel: string;
  updatedLabel: string;
};

const ExpensesWidget = (props: ExpensesWidgetProps, environment: WidgetEnvironment) => {
  'widget';
  'use no memo';

  const heatColors = ['#2A2724', '#492725', '#723A36', '#AA514B', '#FF827A'];
  const isSmall = environment.widgetFamily === 'systemSmall';
  const isFullColor =
    environment.widgetRenderingMode == null || environment.widgetRenderingMode === 'fullColor';
  const primary = isFullColor ? '#F5F1EA' : '#FFFFFF';
  const secondary = isFullColor ? '#B1AAA0' : '#D1D1D6';
  const tertiary = isFullColor ? '#787168' : '#A1A1A6';
  // Expense semantics are intentionally inverted: spending less is positive.
  const trendColor =
    props.trendDirection === 'down'
      ? isFullColor
        ? '#8FB69B'
        : primary
      : props.trendDirection === 'up'
        ? isFullColor
          ? '#FF827A'
          : primary
        : tertiary;
  const visibleLevels = (props.heatmapLevels || []).slice(isSmall ? -42 : -84);
  const weekCount = isSmall ? 6 : 12;
  const weeks = Array.from({ length: weekCount }, (_, week) =>
    visibleLevels.slice(week * 7, week * 7 + 7),
  );
  const cellSize = isSmall ? 8 : 11;
  const cellGap = isSmall ? 2 : 3;

  const Heatmap = () => {
    'use no memo';

    return (
      <HStack alignment="top" spacing={cellGap}>
        {weeks.map((days, week) => (
          <VStack key={week} spacing={cellGap}>
            {days.map((level, day) => (
              <RoundedRectangle
                key={day}
                cornerRadius={2.5}
                modifiers={[
                  frame({ height: cellSize, width: cellSize }),
                  foregroundStyle(isFullColor ? heatColors[level] || heatColors[0] : primary),
                ]}
              />
            ))}
          </VStack>
        ))}
      </HStack>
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
          padding({ all: 16 }),
        ]}>
        <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
          <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(primary)]}>
            Expenses
          </Text>
          <Spacer />
          <Text modifiers={[font({ size: 10, weight: 'medium' }), foregroundStyle(tertiary)]}>
            {props.updatedLabel || 'Open to refresh'}
          </Text>
        </HStack>

        <Spacer />

        {isSmall ? (
          <VStack alignment="leading" spacing={6}>
            <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
              <VStack alignment="leading" spacing={2}>
                <Text modifiers={[font({ size: 10, weight: 'medium' }), foregroundStyle(secondary)]}>
                  Last 30 days
                </Text>
                <Text
                  modifiers={[
                    font({ size: 22, weight: 'semibold' }),
                    foregroundStyle(primary),
                    lineLimit(1),
                    minimumScaleFactor(0.72),
                    monospacedDigit(),
                  ]}>
                  {props.expenseCompactLabel || '$0'}
                </Text>
              </VStack>
              <Spacer />
              <Heatmap />
            </HStack>
            <Text
              modifiers={[
                font({ size: 10, weight: 'medium' }),
                foregroundStyle(trendColor),
                lineLimit(1),
                minimumScaleFactor(0.8),
              ]}>
              {props.trendLabel || 'No change vs prior 30D'}
            </Text>
          </VStack>
        ) : (
          <HStack spacing={18} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
            <VStack alignment="leading" spacing={4}>
              <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(secondary)]}>
                Last 30 days
              </Text>
              <Text
                modifiers={[
                  font({ size: 27, weight: 'semibold' }),
                  foregroundStyle(primary),
                  lineLimit(1),
                  minimumScaleFactor(0.72),
                  monospacedDigit(),
                ]}>
                {props.expenseLabel || '$0.00'}
              </Text>
              <Text
                modifiers={[
                  font({ size: 10, weight: 'medium' }),
                  foregroundStyle(trendColor),
                  lineLimit(1),
                  minimumScaleFactor(0.76),
                ]}>
                {props.trendLabel || 'No change vs prior 30D'}
              </Text>
            </VStack>

            <Spacer />

            <Heatmap />
          </HStack>
        )}
      </VStack>
    </ZStack>
  );
};

export default createWidget('DabloonsExpenses', ExpensesWidget);
