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
  /** This month's running total per day so far, 0–1 of the chart's height. */
  current: number[];
  /** Last month's running total for every day of this month, same scale. */
  ghost: number[];
  lastMonthLabel: string;
  monthLabel: string;
  paceDirection: 'down' | 'flat' | 'up';
  paceLabel: string;
  totalCompactLabel: string;
  totalLabel: string;
  updatedLabel: string;
};

/** Month-to-date spending against last month's pace: a burn-up of daily columns. */
const ExpensesWidget = (props: ExpensesWidgetProps, environment: WidgetEnvironment) => {
  'widget';
  'use no memo';

  const isSmall = environment.widgetFamily === 'systemSmall';
  const isFullColor =
    environment.widgetRenderingMode == null || environment.widgetRenderingMode === 'fullColor';
  const primary = isFullColor ? '#F5F1EA' : '#FFFFFF';
  const tertiary = isFullColor ? '#787168' : '#A1A1A6';
  const ghostColor = isFullColor ? '#34312C' : '#FFFFFF40';
  const under = isFullColor ? '#E6E0D6' : '#FFFFFF';
  const over = isFullColor ? '#FF827A' : '#FFFFFF';
  // Spending less is positive.
  const paceColor =
    props.paceDirection === 'down'
      ? isFullColor
        ? '#8FB69B'
        : primary
      : props.paceDirection === 'up'
        ? isFullColor
          ? '#FF827A'
          : primary
        : tertiary;
  const ghost = props.ghost || [];
  const current = props.current || [];
  const height = isSmall ? 46 : 62;

  const Burnup = () => {
    'use no memo';

    return (
      <HStack alignment="bottom" spacing={isSmall ? 1 : 2} modifiers={[frame({ height, maxWidth: Infinity })]}>
        {ghost.map((g, i) => {
          const c = i < current.length ? current[i] : -1;
          return (
            <ZStack key={i} alignment="bottom" modifiers={[frame({ height, maxWidth: Infinity, alignment: 'bottom' })]}>
              <RoundedRectangle
                cornerRadius={1}
                modifiers={[frame({ height: Math.max(1, g * height) }), foregroundStyle(ghostColor)]}
              />
              {c >= 0 ? (
                <RoundedRectangle
                  cornerRadius={1}
                  modifiers={[
                    frame({ height: Math.max(1.5, c * height) }),
                    foregroundStyle(c > g + 0.001 ? over : under),
                  ]}
                />
              ) : null}
            </ZStack>
          );
        })}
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
          padding({ all: isSmall ? 14 : 16 }),
        ]}>
        <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
          <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(primary), lineLimit(1)]}>
            {isSmall ? 'Spent' : props.monthLabel || 'This month'}
          </Text>
          <Spacer />
          <Text modifiers={[font({ size: 10, weight: 'medium' }), foregroundStyle(tertiary)]}>
            {props.updatedLabel || 'Open to refresh'}
          </Text>
        </HStack>

        <Spacer />

        {isSmall ? (
          <VStack alignment="leading" spacing={6}>
            <VStack alignment="leading" spacing={1}>
              <Text
                modifiers={[
                  font({ size: 24, weight: 'semibold' }),
                  foregroundStyle(primary),
                  lineLimit(1),
                  minimumScaleFactor(0.7),
                  monospacedDigit(),
                ]}>
                {props.totalCompactLabel || '$0'}
              </Text>
              <Text
                modifiers={[
                  font({ size: 10, weight: 'medium' }),
                  foregroundStyle(paceColor),
                  lineLimit(1),
                  minimumScaleFactor(0.75),
                ]}>
                {props.paceLabel}
              </Text>
            </VStack>
            <Burnup />
          </VStack>
        ) : (
          <HStack alignment="bottom" spacing={16} modifiers={[frame({ maxWidth: Infinity })]}>
            <VStack alignment="leading" spacing={3} modifiers={[frame({ width: 118, alignment: 'leading' })]}>
              <Text
                modifiers={[
                  font({ size: 26, weight: 'semibold' }),
                  foregroundStyle(primary),
                  lineLimit(1),
                  minimumScaleFactor(0.6),
                  monospacedDigit(),
                ]}>
                {props.totalLabel || '$0'}
              </Text>
              <Text
                modifiers={[
                  font({ size: 11, weight: 'medium' }),
                  foregroundStyle(paceColor),
                  lineLimit(1),
                  minimumScaleFactor(0.7),
                ]}>
                {props.paceLabel}
              </Text>
              <Text
                modifiers={[
                  font({ size: 10, weight: 'medium' }),
                  foregroundStyle(tertiary),
                  lineLimit(1),
                  minimumScaleFactor(0.7),
                ]}>
                {props.lastMonthLabel}
              </Text>
            </VStack>
            <Burnup />
          </HStack>
        )}
      </VStack>
    </ZStack>
  );
};

export default createWidget('DabloonsExpenses', ExpensesWidget);
