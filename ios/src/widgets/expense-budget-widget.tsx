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
  updatedLabel: string;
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
  const onTrack = props.filled <= props.paceSegment + 1;
  const fill = isFullColor ? (props.over ? '#FF827A' : onTrack ? '#E6E0D6' : '#D2A56E') : '#FFFFFF';
  const statusColor = isFullColor
    ? props.over
      ? '#FF827A'
      : onTrack
        ? '#8FB69B'
        : '#D2A56E'
    : primary;
  const segments = Array.from({ length: props.segments || 24 }, (_, i) => i);
  const barHeight = isSmall ? 12 : 14;
  const spacing = isSmall ? 2 : 3;

  const Meter = () => {
    'use no memo';

    return (
      <VStack spacing={3} modifiers={[frame({ maxWidth: Infinity })]}>
        <HStack spacing={spacing} modifiers={[frame({ maxWidth: Infinity })]}>
          {segments.map((i) => (
            <RoundedRectangle
              key={i}
              cornerRadius={2}
              modifiers={[
                frame({ height: barHeight, maxWidth: Infinity }),
                foregroundStyle(i < props.filled ? fill : track),
              ]}
            />
          ))}
        </HStack>
        {/* Today's even-spread mark, under its segment. */}
        <HStack spacing={spacing} modifiers={[frame({ maxWidth: Infinity })]}>
          {segments.map((i) => (
            <RoundedRectangle
              key={i}
              cornerRadius={1}
              modifiers={[
                frame({ height: 4, maxWidth: Infinity }),
                foregroundStyle(i === props.paceSegment && props.hasTarget ? secondary : '#00000000'),
              ]}
            />
          ))}
        </HStack>
      </VStack>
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
            Budget
          </Text>
          {isSmall ? null : (
            <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(tertiary), lineLimit(1)]}>
              {props.targetNote}
            </Text>
          )}
          <Spacer />
          <Text modifiers={[font({ size: 10, weight: 'medium' }), foregroundStyle(tertiary)]}>
            {props.updatedLabel || 'Open to refresh'}
          </Text>
        </HStack>

        <Spacer />

        <VStack alignment="leading" spacing={isSmall ? 6 : 8}>
          {isSmall ? (
            <VStack alignment="leading" spacing={0}>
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
                  font({ size: 11, weight: 'medium' }),
                  foregroundStyle(secondary),
                  lineLimit(1),
                  minimumScaleFactor(0.7),
                  monospacedDigit(),
                ]}>
                {props.hasTarget ? props.targetLabel : ''}
              </Text>
            </VStack>
          ) : (
            <HStack alignment="lastTextBaseline" spacing={6}>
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
                  font({ size: 13, weight: 'medium' }),
                  foregroundStyle(secondary),
                  lineLimit(1),
                  monospacedDigit(),
                ]}>
                {props.hasTarget ? props.targetLabel : ''}
              </Text>
            </HStack>
          )}
          <Meter />
          <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
            <Text
              modifiers={[
                font({ size: isSmall ? 10 : 11, weight: 'medium' }),
                foregroundStyle(props.hasTarget ? statusColor : tertiary),
                lineLimit(1),
                minimumScaleFactor(0.7),
              ]}>
              {props.leftLabel}
            </Text>
            <Spacer />
            {isSmall ? null : (
              <Text
                modifiers={[
                  font({ size: 11, weight: 'medium' }),
                  foregroundStyle(tertiary),
                  lineLimit(1),
                  minimumScaleFactor(0.7),
                ]}>
                {props.perDayLabel}
              </Text>
            )}
          </HStack>
        </VStack>
      </VStack>
    </ZStack>
  );
};

export default createWidget('DabloonsBudget', BudgetWidget);
