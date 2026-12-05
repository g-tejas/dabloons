import {
  HStack,
  Image,
  RoundedRectangle,
  Spacer,
  Text,
  VStack,
  ZStack,
} from '@expo/ui/swift-ui';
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
  widgetURL,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

export type PendingReviewWidgetProps = {
  pendingCount: number;
  pendingCountLabel: string;
  pendingTotalLabel: string;
};

const PendingReviewWidget = (
  props: PendingReviewWidgetProps,
  environment: WidgetEnvironment,
) => {
  'widget';
  'use no memo';

  const isFullColor =
    environment.widgetRenderingMode == null || environment.widgetRenderingMode === 'fullColor';
  const primary = isFullColor ? '#F5F1EA' : '#FFFFFF';
  const secondary = isFullColor ? '#B1AAA0' : '#D1D1D6';
  const tertiary = isFullColor ? '#787168' : '#A1A1A6';
  const surface = isFullColor ? '#272521' : '#2C2C2E';
  const accent = isFullColor ? '#D2A56E' : primary;
  const accentSoft = isFullColor ? '#302419' : '#3A3A3C';

  return (
    <ZStack
      alignment="topLeading"
      modifiers={[
        containerBackground('#1B1A18', 'widget'),
        clipShape('containerRelativeShape'),
        frame({ maxHeight: Infinity, maxWidth: Infinity }),
        widgetURL('dabloons://queue'),
      ]}>
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[
          frame({ maxHeight: Infinity, maxWidth: Infinity, alignment: 'topLeading' }),
          padding({ all: 15 }),
        ]}>
        <HStack alignment="center" spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
          <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(primary)]}>
            dabloons
          </Text>
          <Spacer />
          <ZStack alignment="center" modifiers={[frame({ height: 27, width: 27 })]}>
            <RoundedRectangle
              cornerRadius={9}
              modifiers={[frame({ height: 27, width: 27 }), foregroundStyle(accentSoft)]}
            />
            <Image
              systemName={props.pendingCount > 0 ? 'checklist' : 'checkmark'}
              size={13}
              color={props.pendingCount > 0 ? accent : primary}
            />
          </ZStack>
        </HStack>

        {props.pendingCount > 0 ? (
          <VStack
            alignment="leading"
            spacing={0}
            modifiers={[frame({ maxHeight: Infinity, maxWidth: Infinity, alignment: 'topLeading' })]}>
            <Spacer modifiers={[frame({ height: 9 })]} />
            <Text modifiers={[font({ size: 11, weight: 'medium' }), foregroundStyle(secondary)]}>
              Pending review
            </Text>
            <Text
              modifiers={[
                font({ size: 42, weight: 'bold' }),
                foregroundStyle(accent),
                lineLimit(1),
                minimumScaleFactor(0.8),
                monospacedDigit(),
              ]}>
              {props.pendingCountLabel || '0'}
            </Text>
            <Text modifiers={[font({ size: 10, weight: 'medium' }), foregroundStyle(tertiary)]}>
              {props.pendingCount === 1 ? 'transaction' : 'transactions'}
            </Text>

            <Spacer />

            <ZStack alignment="center" modifiers={[frame({ height: 35, maxWidth: Infinity })]}>
              <RoundedRectangle
                cornerRadius={12}
                modifiers={[frame({ height: 35, maxWidth: Infinity }), foregroundStyle(surface)]}
              />
              <HStack
                alignment="center"
                spacing={6}
                modifiers={[frame({ height: 35, maxWidth: Infinity }), padding({ horizontal: 10 })]}>
                <VStack alignment="leading" spacing={0}>
                  <Text modifiers={[font({ size: 8, weight: 'medium' }), foregroundStyle(tertiary)]}>
                    Pending value
                  </Text>
                  <Text
                    modifiers={[
                      font({ size: 13, weight: 'semibold' }),
                      foregroundStyle(primary),
                      lineLimit(1),
                      minimumScaleFactor(0.64),
                      monospacedDigit(),
                    ]}>
                    {props.pendingTotalLabel || '$0.00'}
                  </Text>
                </VStack>
                <Spacer />
                <Image systemName="arrow.right" size={10} color={accent} />
              </HStack>
            </ZStack>
          </VStack>
        ) : (
          <VStack
            alignment="leading"
            spacing={4}
            modifiers={[frame({ maxHeight: Infinity, maxWidth: Infinity, alignment: 'bottomLeading' })]}>
            <Image systemName="checkmark.circle.fill" size={27} color={primary} />
            <Spacer modifiers={[frame({ height: 3 })]} />
            <Text modifiers={[font({ size: 16, weight: 'semibold' }), foregroundStyle(primary)]}>
              All caught up
            </Text>
            <Text
              modifiers={[
                font({ size: 10, weight: 'medium' }),
                foregroundStyle(tertiary),
                lineLimit(2),
              ]}>
              Nothing waiting for review.
            </Text>
          </VStack>
        )}
      </VStack>
    </ZStack>
  );
};

export default createWidget('DabloonsPendingReview', PendingReviewWidget);
