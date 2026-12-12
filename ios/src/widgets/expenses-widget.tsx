import { Chart, HStack, RoundedRectangle, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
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
  /** A usual month's running total for every day of this month, same scale. */
  ghost: number[];
  monthLabel: string;
  paceDirection: 'down' | 'flat' | 'up';
  paceLabel: string;
  totalCompactLabel: string;
  totalLabel: string;
  usualLabel: string;
};

/** Month-to-date spending against a usual month's pace, as two areas. */
const ExpensesWidget = (props: ExpensesWidgetProps, environment: WidgetEnvironment) => {
  'widget';
  'use no memo';

  const isSmall = environment.widgetFamily === 'systemSmall';
  const isFullColor =
    environment.widgetRenderingMode == null || environment.widgetRenderingMode === 'fullColor';
  const primary = isFullColor ? '#F5F1EA' : '#FFFFFF';
  const secondary = isFullColor ? '#B1AAA0' : '#D1D1D6';
  const tertiary = isFullColor ? '#787168' : '#A1A1A6';
  const usualColor = isFullColor ? '#9C958B' : '#FFFFFF99';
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
        : secondary;
  const ghost = props.ghost || [];
  const current = props.current || [];
  const height = isSmall ? 54 : 96;

  const usualLine = ghost.map((g, i) => ({ x: String(i), y: g }));

  const Pace = () => {
    'use no memo';

    return (
      <ZStack alignment="bottom" modifiers={[frame({ height, maxWidth: Infinity })]}>
        <HStack alignment="bottom" spacing={isSmall ? 1.5 : 2.5} modifiers={[frame({ height, maxWidth: Infinity, alignment: 'bottom' })]}>
          {ghost.map((g, i) => {
            const c = i < current.length ? current[i] : -1;
            return (
              <RoundedRectangle
                key={i}
                cornerRadius={isSmall ? 1 : 1.5}
                modifiers={[
                  frame({ height: c >= 0 ? Math.max(2, c * height) : 0, maxWidth: Infinity }),
                  foregroundStyle(c > g + 0.001 ? over : under),
                ]}
              />
            );
          })}
        </HStack>
        {/* A usual month's running total, on the same 0–1 scale (the invisible rules pin it). */}
        <Chart
          animate={false}
          data={usualLine}
          lineStyle={{ color: usualColor, dashArray: [3, 3], pointSize: 0, width: 1.5 }}
          referenceLines={[
            { x: 'bottom', y: 0 },
            { x: 'top', y: 1 },
          ]}
          ruleStyle={{ color: '#00000000', lineWidth: 0 }}
          showGrid={false}
          type="line"
          modifiers={[frame({ height, maxWidth: Infinity })]}
        />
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
      {isSmall ? (
        <VStack
          alignment="leading"
          spacing={0}
          modifiers={[frame({ maxHeight: Infinity, maxWidth: Infinity, alignment: 'topLeading' }), padding({ all: 16 })]}>
          <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(secondary), lineLimit(1)]}>
            {props.monthLabel || 'This month'}
          </Text>
          <Text
            modifiers={[
              font({ size: 28, weight: 'semibold', design: 'rounded' }),
              foregroundStyle(primary),
              lineLimit(1),
              minimumScaleFactor(0.6),
              monospacedDigit(),
            ]}>
            {props.totalCompactLabel || '$0'}
          </Text>
          <Text
            modifiers={[
              font({ size: 11, weight: 'semibold' }),
              foregroundStyle(paceColor),
              lineLimit(1),
              minimumScaleFactor(0.75),
            ]}>
            {props.paceLabel}
          </Text>
          <Spacer />
          <Pace />
        </VStack>
      ) : (
        <HStack alignment="bottom" spacing={16} modifiers={[frame({ maxHeight: Infinity, maxWidth: Infinity }), padding({ all: 16 })]}>
          <VStack alignment="leading" spacing={2} modifiers={[frame({ maxHeight: Infinity, width: 128, alignment: 'topLeading' })]}>
            <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(secondary), lineLimit(1)]}>
              {props.monthLabel || 'This month'}
            </Text>
            <Spacer />
            <Text
              modifiers={[
                font({ size: 28, weight: 'semibold', design: 'rounded' }),
                foregroundStyle(primary),
                lineLimit(1),
                minimumScaleFactor(0.55),
                monospacedDigit(),
              ]}>
              {props.totalLabel || '$0'}
            </Text>
            <Text
              modifiers={[
                font({ size: 12, weight: 'semibold' }),
                foregroundStyle(paceColor),
                lineLimit(1),
                minimumScaleFactor(0.7),
              ]}>
              {props.paceLabel}
            </Text>
            <Text
              modifiers={[
                font({ size: 11, weight: 'medium' }),
                foregroundStyle(tertiary),
                lineLimit(1),
                minimumScaleFactor(0.7),
              ]}>
              {props.usualLabel}
            </Text>
          </VStack>
          <Pace />
        </HStack>
      )}
    </ZStack>
  );
};

export default createWidget('DabloonsExpenses', ExpensesWidget);
