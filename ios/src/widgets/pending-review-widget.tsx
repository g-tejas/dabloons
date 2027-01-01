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
  const primary = isFullColor ? '#F6F1EA' : '#FFFFFF';
  const secondary = isFullColor ? '#BFB6C0' : '#D1D1D6';
  const surface = isFullColor ? '#342F37' : '#2C2C2E';
  const accent = isFullColor ? '#FF8843' : primary;

  return (
    <ZStack
      alignment="topLeading"
      modifiers={[
        containerBackground('#19161B', 'widget'),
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
          <Text modifiers={[font({ size: 15, weight: 'semibold' }), foregroundStyle(primary)]}>To review</Text>
          <Spacer />
          <Image systemName="checklist" size={17} color={props.pendingCount > 0 ? accent : secondary} />
        </HStack>

        {props.pendingCount > 0 ? (
          <VStack
            alignment="leading"
            spacing={0}
            modifiers={[frame({ maxHeight: Infinity, maxWidth: Infinity, alignment: 'topLeading' })]}>
            <Spacer />
            <Text
              modifiers={[
                font({ size: 44, weight: 'bold' }),
                foregroundStyle(accent),
                lineLimit(1),
                minimumScaleFactor(0.8),
                monospacedDigit(),
              ]}>
              {props.pendingCountLabel || '0'}
            </Text>
            <Text modifiers={[font({ size: 13, weight: 'medium' }), foregroundStyle(secondary)]}>
              {props.pendingCount === 1 ? 'transaction' : 'transactions'}
            </Text>

            <Spacer />

            <ZStack alignment="center" modifiers={[frame({ height: 35 })]}>
              <RoundedRectangle
                cornerRadius={12}
                modifiers={[frame({ height: 35 }), foregroundStyle(surface)]}
              />
              <HStack
                alignment="center"
                spacing={6}
                modifiers={[frame({ height: 35 }), padding({ horizontal: 10 })]}>
                <Text modifiers={[
                  font({ size: 15, weight: 'semibold' }), foregroundStyle(primary),
                  lineLimit(1), minimumScaleFactor(0.64), monospacedDigit(),
                ]}>
                  {props.pendingTotalLabel}
                </Text>
                <Spacer />
                <Image systemName="arrow.right" size={13} color={primary} />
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
                foregroundStyle(secondary),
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
