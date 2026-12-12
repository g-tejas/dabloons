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

export type DailyWidgetProps = {
  averageLabel: string;
  /** Every day of the month: its spend as 0–1 of the biggest day, or -1 for days still to come. */
  bars: number[];
  biggestLabel: string;
  dayIndex: number;
  monthLabel: string;
  todayLabel: string;
  totalCompactLabel: string;
  totalLabel: string;
};

/** This month's spending as a bar per day, today highlighted. */
const DailyWidget = (props: DailyWidgetProps, environment: WidgetEnvironment) => {
  'widget';
  'use no memo';

  const isSmall = environment.widgetFamily === 'systemSmall';
  const isFullColor =
    environment.widgetRenderingMode == null || environment.widgetRenderingMode === 'fullColor';
  const primary = isFullColor ? '#F5F1EA' : '#FFFFFF';
  const secondary = isFullColor ? '#B1AAA0' : '#D1D1D6';
  const tertiary = isFullColor ? '#787168' : '#A1A1A6';
  const past = isFullColor ? '#6F6A62' : '#FFFFFF99';
  const accent = isFullColor ? '#D2A56E' : '#FFFFFF';
  const future = isFullColor ? '#2A2724' : '#FFFFFF26';
  const bars = props.bars || [];
  const height = isSmall ? 54 : 96;

  const Bars = () => {
    'use no memo';

    return (
      <HStack alignment="bottom" spacing={isSmall ? 1.5 : 2.5} modifiers={[frame({ height, maxWidth: Infinity })]}>
        {bars.map((value, i) => (
          <RoundedRectangle
            key={i}
            cornerRadius={isSmall ? 1 : 1.5}
            modifiers={[
              frame({ height: value < 0 ? 2 : Math.max(2, value * height), maxWidth: Infinity }),
              foregroundStyle(value < 0 ? future : i === props.dayIndex ? accent : past),
            ]}
          />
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
            modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(accent), lineLimit(1), minimumScaleFactor(0.75)]}>
            {props.todayLabel}
          </Text>
          <Spacer />
          <Bars />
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
              modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(accent), lineLimit(1), minimumScaleFactor(0.7)]}>
              {props.todayLabel}
            </Text>
            <Text
              modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(tertiary), lineLimit(1), minimumScaleFactor(0.7)]}>
              {props.averageLabel}
            </Text>
          </VStack>
          <Bars />
        </HStack>
      )}
    </ZStack>
  );
};

export default createWidget('DabloonsDailySpend', DailyWidget);
