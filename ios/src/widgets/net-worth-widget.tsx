import { Chart, HStack, Rectangle, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  clipShape,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  offset,
  opacity,
  padding,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

export type NetWorthWidgetProps = {
  accountCountLabel: string;
  assetsLabel: string;
  liabilitiesLabel: string;
  netWorthCompactLabel: string;
  netWorthLabel: string;
  sparkline: { x: number; y: number }[];
  trendDirection: 'down' | 'flat' | 'up';
  trendLabel: string;
  updatedLabel: string;
};

const NetWorthWidget = (props: NetWorthWidgetProps, environment: WidgetEnvironment) => {
  'widget';

  const isFullColor =
    environment.widgetRenderingMode == null || environment.widgetRenderingMode === 'fullColor';
  const primary = isFullColor ? '#FFF3DB' : '#FFFFFF';
  const secondary = isFullColor ? '#BFB6C0' : '#D1D1D6';
  const tertiary = isFullColor ? '#BFB6C0' : '#A1A1A6';
  const trendColor =
    props.trendDirection === 'up'
      ? isFullColor
        ? '#9CD9B6'
        : primary
      : props.trendDirection === 'down'
        ? isFullColor
          ? '#FF9589'
          : primary
        : tertiary;
  return (
    <ZStack
      alignment="topLeading"
      modifiers={[
        containerBackground('#19161B', 'widget'),
        clipShape('containerRelativeShape'),
        frame({ maxHeight: Infinity, maxWidth: Infinity }),
      ]}>
      <ZStack
        modifiers={[
          frame({ height: 104 }),
          offset({ y: 32 }),
        ]}>
        <Chart
          animate={false}
          areaStyle={{ color: trendColor }}
          data={props.sparkline || []}
          showGrid={false}
          type="area"
          modifiers={[
            frame({ height: 104 }),
            opacity(isFullColor ? 0.24 : 0.13),
          ]}
        />

      </ZStack>

      <Rectangle
        modifiers={[
          frame({ maxHeight: Infinity, maxWidth: Infinity }),
          foregroundStyle({
            type: 'linearGradient',
            colors: ['#19161B00', '#19161B10', '#19161B90', '#19161BF0', '#19161BFF'],
            startPoint: { x: 0.5, y: 0 },
            endPoint: { x: 0.5, y: 1 },
          }),
        ]}
      />

      <Chart
        animate={false}
        data={props.sparkline || []}
        lineStyle={{ color: trendColor, pointSize: 0, width: 2.75 }}
        showGrid={false}
        type="line"
        modifiers={[
          frame({ height: 104 }),
          offset({ y: 32 }),
          opacity(isFullColor ? 0.42 : 0.24),
        ]}
      />

      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[
          frame({ maxHeight: Infinity, maxWidth: Infinity, alignment: 'topLeading' }),
          padding({ all: 16 }),
        ]}>
        <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
          <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(primary)]}>
            Penny
          </Text>
          <Spacer />
          <Text modifiers={[font({ size: 10, weight: 'medium' }), foregroundStyle(tertiary)]}>
            {props.updatedLabel || 'Open to refresh'}
          </Text>
        </HStack>

        <Spacer />

        {environment.widgetFamily === 'systemSmall' ? (
          <VStack alignment="leading" spacing={5}>
            <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(secondary)]}>
              Net worth
            </Text>
            <Text
              modifiers={[
                font({ size: 25, weight: 'semibold' }),
                foregroundStyle(primary),
                lineLimit(1),
                minimumScaleFactor(0.68),
                monospacedDigit(),
              ]}>
              {props.netWorthCompactLabel || '$0'}
            </Text>
            <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(trendColor)]}>
              {props.trendLabel || props.accountCountLabel || 'No accounts yet'}
            </Text>
          </VStack>
        ) : (
          <HStack spacing={22} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
            <VStack alignment="leading" spacing={5}>
              <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(secondary)]}>
                Net worth
              </Text>
              <Text
                modifiers={[
                  font({ size: 28, weight: 'semibold' }),
                  foregroundStyle(primary),
                  lineLimit(1),
                  minimumScaleFactor(0.72),
                  monospacedDigit(),
                ]}>
                {props.netWorthLabel || '$0.00'}
              </Text>
              <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(trendColor)]}>
                {props.trendLabel || props.accountCountLabel || 'No accounts yet'}
              </Text>
            </VStack>

            <Spacer />

            <VStack alignment="leading" spacing={10}>
              <VStack alignment="leading" spacing={2}>
                <Text modifiers={[font({ size: 10, weight: 'medium' }), foregroundStyle(tertiary)]}>
                  Assets
                </Text>
                <Text
                  modifiers={[
                    font({ size: 14, weight: 'semibold' }),
                    foregroundStyle(primary),
                    monospacedDigit(),
                  ]}>
                  {props.assetsLabel || '$0.00'}
                </Text>
              </VStack>
              <VStack alignment="leading" spacing={2}>
                <Text modifiers={[font({ size: 10, weight: 'medium' }), foregroundStyle(tertiary)]}>
                  Liabilities
                </Text>
                <Text
                  modifiers={[
                    font({ size: 14, weight: 'semibold' }),
                    foregroundStyle(primary),
                    monospacedDigit(),
                  ]}>
                  {props.liabilitiesLabel || '$0.00'}
                </Text>
              </VStack>
            </VStack>
          </HStack>
        )}
      </VStack>
    </ZStack>
  );
};

export default createWidget('DabloonsNetWorth', NetWorthWidget);
