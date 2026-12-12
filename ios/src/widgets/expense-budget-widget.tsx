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

export type BudgetWidgetProps = {
  /** Segments filled by this month's spend (capped at `segments`). */
  filled: number;
  hasTarget: boolean;
  leftLabel: string;
  over: boolean;
  /** The segment an even spread of the target would have reached today. */
  paceSegment: number;
  perDayLabel: string;
  segments: number;
  targetLabel: string;
  targetNote: string;
  totalCompactLabel: string;
  totalLabel: string;
};

/** This month's spending against a target (the 3-month average), as a segmented meter. */
const BudgetWidget = (props: BudgetWidgetProps, environment: WidgetEnvironment) => {
  'widget';
  'use no memo';

  const isSmall = environment.widgetFamily === 'systemSmall';
  const isFullColor =
    environment.widgetRenderingMode == null || environment.widgetRenderingMode === 'fullColor';
  const primary = isFullColor ? '#F5F1EA' : '#FFFFFF';
  const secondary = isFullColor ? '#B1AAA0' : '#D1D1D6';
  const tertiary = isFullColor ? '#787168' : '#A1A1A6';
  const track = isFullColor ? '#2A2724' : '#FFFFFF26';
  const ahead = props.filled > props.paceSegment + 1;
  const fill = isFullColor ? (props.over ? '#FF827A' : ahead ? '#D2A56E' : '#E6E0D6') : '#FFFFFF';
  const statusColor = isFullColor ? (props.over ? '#FF827A' : ahead ? '#D2A56E' : '#8FB69B') : primary;
  const segments = Array.from({ length: props.segments || 24 }, (_, i) => i);
  const barHeight = isSmall ? 16 : 18;
  const spacing = isSmall ? 2 : 3;

  const Meter = () => {
    'use no memo';

    return (
      <HStack spacing={spacing} modifiers={[frame({ height: barHeight + 8, maxWidth: Infinity })]}>
        {segments.map((i) => (
          <RoundedRectangle
            key={i}
            cornerRadius={2}
            modifiers={[
              // Today's even-spread mark: a taller segment.
              frame({ height: i === props.paceSegment && props.hasTarget ? barHeight + 8 : barHeight, maxWidth: Infinity }),
              foregroundStyle(i < props.filled ? fill : i === props.paceSegment && props.hasTarget ? tertiary : track),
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
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[frame({ maxHeight: Infinity, maxWidth: Infinity, alignment: 'topLeading' }), padding({ all: 16 })]}>
        <HStack spacing={6} modifiers={[frame({ maxWidth: Infinity })]}>
          <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(secondary), lineLimit(1)]}>
            Budget
          </Text>
          <Spacer />
          {isSmall ? null : (
            <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(tertiary), lineLimit(1)]}>
              {props.targetNote}
            </Text>
          )}
        </HStack>
        <HStack alignment="lastTextBaseline" spacing={5}>
          <Text
            modifiers={[
              font({ size: 28, weight: 'semibold', design: 'rounded' }),
              foregroundStyle(primary),
              lineLimit(1),
              minimumScaleFactor(0.55),
              monospacedDigit(),
            ]}>
            {isSmall ? props.totalCompactLabel || '$0' : props.totalLabel || '$0'}
          </Text>
          {isSmall ? null : (
            <Text modifiers={[font({ size: 14, weight: 'medium' }), foregroundStyle(tertiary), lineLimit(1), monospacedDigit()]}>
              {props.hasTarget ? props.targetLabel : ''}
            </Text>
          )}
        </HStack>
        {isSmall ? (
          <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(tertiary), lineLimit(1), monospacedDigit()]}>
            {props.hasTarget ? props.targetLabel : ''}
          </Text>
        ) : null}
        <Spacer />
        <Meter />
        <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity }), padding({ top: 6 })]}>
          <Text
            modifiers={[
              font({ size: isSmall ? 11 : 12, weight: 'semibold' }),
              foregroundStyle(props.hasTarget ? statusColor : tertiary),
              lineLimit(1),
              minimumScaleFactor(0.7),
            ]}>
            {props.leftLabel}
          </Text>
          <Spacer />
          {isSmall ? null : (
            <Text modifiers={[font({ size: 12, weight: 'medium' }), foregroundStyle(tertiary), lineLimit(1), minimumScaleFactor(0.7)]}>
              {props.perDayLabel}
            </Text>
          )}
        </HStack>
      </VStack>
    </ZStack>
  );
};

export default createWidget('DabloonsBudget', BudgetWidget);
