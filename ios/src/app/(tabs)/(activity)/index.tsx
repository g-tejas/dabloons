/* eslint-disable react-hooks/immutability -- Reanimated shared values are intentionally mutated on the UI thread. */

/**
 * Transactions as a semantic-zoom timeline: Time → Year → Month → Day → Entry.
 *
 * Every level fills the screen. Pinching outward (or tapping) zooms into the
 * element under the fingers: the pinch follows the fingers live, then the
 * element grows into the next level while the parent flies past. Pinching
 * inward (or the back button) shrinks the current level back into its tile in
 * the parent. Tiles are tinted by the day's dominant spending category and
 * intensity, so the whole history reads at a glance.
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { Stack } from 'expo-router';
import { memo, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AccountRoute, HoldForLedgerNames } from '@/components/account-name';
import { TransactionDetail } from '@/components/transaction-detail';
import { AppColors, Numerals } from '@/constants/theme';
import { formatMoney, today } from '@/lib/format';
import type { DayStats } from '@/lib/ledger-db';
import type { Transaction } from '@/lib/types';
import { useDabloons } from '@/state/dabloons';
import { homeCurrency } from '@/lib/settings';

type Level = 'time' | 'year' | 'month' | 'day' | 'entry';
type Focus = { year: number; month: string; date: string; entryId: string | null };
type ZoomView = { level: Level; focus: Focus };
type Rect = { x: number; y: number; width: number; height: number };
type Box = { tx: number; ty: number; sx: number; sy: number };
type Geometry = { width: number; height: number; top: number; bottom: number };
// in/out zoom between levels; next/prev slide to the neighbouring day, month or year.
type Transition = { from: ZoomView; to: ZoomView; direction: 'in' | 'out' | 'next' | 'prev' };
type PinchState = { k: number; fx: number; fy: number };
type Target =
  | { level: 'year'; year: number }
  | { level: 'month'; month: string }
  | { level: 'day'; date: string }
  | { level: 'entry'; id: string };
type ZoomMemory = {
  timeScrollY: number;
  dayScrollY: number;
  // The day list's scroll offset, readable from gesture worklets (pull-down only at the top).
  dayScroll: SharedValue<number>;
};

const IDENTITY: Box = { tx: 0, ty: 0, sx: 1, sy: 1 };
const PAD = 16;
const HEADER_HEIGHT = 52;
const TAB_BAR_CLEARANCE = 96;
const TIME_GAP = 8;
const TIME_LABEL = 30;
const TIME_SECTION_GAP = 22;
const YEAR_GAP = 10;
const MONTH_GAP = 5;
const WEEKDAY_ROW = 22;
const DAY_ROW = 60;
const DAY_GAP = 8;
const ZOOM_IN_AT = 1.22;
const ZOOM_OUT_AT = 0.82;
const TRANSITION = { duration: 440, easing: Easing.bezier(0.2, 0.85, 0.15, 1) };
const SPRING_BACK = { damping: 20, mass: 0.7, stiffness: 240 };
// A horizontal swipe past this share of the width (or flicked) moves to the neighbour.
const SWIPE_DISTANCE = 0.22;
const SWIPE_VELOCITY = 600;
// Dragging down past this distance (or flicked down) zooms out one level.
const PULL_DISTANCE = 88;
const PULL_VELOCITY = 700;
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const PARENT: Record<Level, Level | null> = {
  time: null,
  year: 'time',
  month: 'year',
  day: 'month',
  entry: 'day',
};

export default function TransactionsScreen() {
  const { reconciled, dayStats, loading, error, online } = useDabloons();
  const insets = useSafeAreaInsets();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const geometry = useMemo<Geometry>(
    () => ({
      width: size.width,
      height: size.height,
      top: insets.top + HEADER_HEIGHT,
      bottom: TAB_BAR_CLEARANCE,
    }),
    [insets.top, size],
  );

  const ledger = useMemo(() => buildLedgerIndex(reconciled, dayStats), [reconciled, dayStats]);
  const initialDate = ledger.latestDate || today();
  // Until the user navigates, the view follows the newest transaction as data
  // arrives; after that it is whatever the user zoomed to.
  const [userView, setUserView] = useState<ZoomView | null>(null);
  const view = useMemo<ZoomView>(
    () => userView ?? { level: 'month', focus: focusForDate(initialDate) },
    [initialDate, userView],
  );
  const [transition, setTransition] = useState<Transition | null>(null);
  // Mutable, render-independent bookkeeping: scroll offsets drive zoom geometry.
  const dayScroll = useSharedValue(0);
  const [memory] = useState<ZoomMemory>(() => ({ dayScrollY: 0, timeScrollY: 0, dayScroll }));

  const progress = useSharedValue(1);
  const outFrom = useSharedValue<Box>(IDENTITY);
  const outTo = useSharedValue<Box>(IDENTITY);
  const inFrom = useSharedValue<Box>(IDENTITY);
  const pinchK = useSharedValue(1);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);
  const busy = useSharedValue(false);
  // Horizontal swipe: the current page follows the finger; slides don't fade.
  const dragX = useSharedValue(0);
  const sliding = useSharedValue(false);
  // Downward drag: the current page follows the finger and shrinks a little.
  const pullY = useSharedValue(0);
  const layerSize = useSharedValue({ width: 1, height: 1 });

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      layerSize.value = { width, height };
      setSize({ width, height });
    },
    [layerSize],
  );

  const finishTransition = useCallback(() => {
    pinchK.value = 1;
    dragX.value = 0;
    pullY.value = 0;
    sliding.value = false;
    busy.value = false;
    setTransition((current) => {
      if (current) setUserView(current.to);
      return null;
    });
  }, [busy, dragX, pinchK, pullY, sliding]);

  useEffect(() => {
    if (!transition) return;
    progress.value = 0;
    progress.value = withTiming(1, TRANSITION, (finished) => {
      if (finished) runOnJS(finishTransition)();
    });
  }, [finishTransition, progress, transition]);

  const startBox = useCallback(
    (pinch?: PinchState) => (pinch ? pinchBox(geometry, pinch.k, pinch.fx, pinch.fy) : IDENTITY),
    [geometry],
  );

  const zoomInto = useCallback(
    (target: Target, pinch?: PinchState) => {
      if (busy.value || !geometry.width) return;
      const rect = targetRect(view, target, geometry, ledger, memory.timeScrollY, memory.dayScrollY);
      if (!rect) return;
      if (target.level === 'day') {
        memory.dayScrollY = 0;
        memory.dayScroll.value = 0;
      }
      busy.value = true;
      outFrom.value = startBox(pinch);
      outTo.value = boxFillingFrom(geometry, rect);
      inFrom.value = boxForRect(geometry, rect);
      setTransition({ from: view, to: childView(view, target), direction: 'in' });
      void (target.level === 'entry'
        ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        : Haptics.selectionAsync());
    },
    [busy, geometry, inFrom, ledger, memory, outFrom, outTo, startBox, view],
  );

  const zoomOut = useCallback(
    (pinch?: PinchState, from?: Box) => {
      if (busy.value || !geometry.width) return;
      const parentLevel = PARENT[view.level];
      if (!parentLevel) return;
      const parent: ZoomView = { level: parentLevel, focus: view.focus };
      if (parentLevel === 'time') {
        memory.timeScrollY = timeOffsetFor(geometry, ledger.years, view.focus.year);
      }
      const rect = childRectInParent(view, geometry, ledger, memory.timeScrollY, memory.dayScrollY);
      if (!rect) return;
      busy.value = true;
      outFrom.value = from ?? startBox(pinch);
      outTo.value = boxForRect(geometry, rect);
      inFrom.value = boxFillingFrom(geometry, rect);
      setTransition({ from: view, to: parent, direction: 'out' });
      void Haptics.selectionAsync();
    },
    [busy, geometry, inFrom, ledger, memory, outFrom, outTo, startBox, view],
  );

  /** Slide to the next (+1) or previous (-1) day, month or year. */
  const step = useCallback(
    (delta: 1 | -1) => {
      const sibling = siblingView(view, delta, ledger);
      if (busy.value || !geometry.width || !sibling) {
        dragX.value = withSpring(0, SPRING_BACK);
        return;
      }
      if (sibling.level === 'day') {
        memory.dayScrollY = 0;
        memory.dayScroll.value = 0;
      }
      busy.value = true;
      sliding.value = true;
      outFrom.value = { ...IDENTITY, tx: dragX.value };
      outTo.value = { ...IDENTITY, tx: -delta * geometry.width };
      inFrom.value = { ...IDENTITY, tx: delta * geometry.width + dragX.value };
      setTransition({ from: view, to: sibling, direction: delta > 0 ? 'next' : 'prev' });
      void Haptics.selectionAsync();
    },
    [busy, dragX, geometry.width, inFrom, ledger, memory, outFrom, outTo, sliding, view],
  );

  const onSwipeEnd = useCallback(
    (translationX: number, velocityX: number) => {
      const far = Math.abs(translationX) > geometry.width * SWIPE_DISTANCE;
      const flick = Math.abs(velocityX) > SWIPE_VELOCITY && Math.sign(velocityX) === Math.sign(translationX);
      if (translationX !== 0 && (far || flick)) {
        // Content follows the finger: dragging left brings in the next period.
        step(translationX < 0 ? 1 : -1);
        return;
      }
      dragX.value = withSpring(0, SPRING_BACK);
    },
    [dragX, geometry.width, step],
  );

  const onPullEnd = useCallback(
    (translationY: number, velocityY: number) => {
      if (translationY > PULL_DISTANCE || (velocityY > PULL_VELOCITY && translationY > 24)) {
        const scale = pullScale(translationY, geometry.height);
        zoomOut(undefined, { tx: 0, ty: translationY, sx: scale, sy: scale });
        return;
      }
      pullY.value = withSpring(0, SPRING_BACK);
    },
    [geometry.height, pullY, zoomOut],
  );

  const onPinchEnd = useCallback(
    (k: number, fx: number, fy: number) => {
      if (k >= ZOOM_IN_AT) {
        const target = hitTest(view, geometry, ledger, fx, fy, memory.timeScrollY, memory.dayScrollY);
        if (target) {
          zoomInto(target, { k, fx, fy });
          return;
        }
      } else if (k <= ZOOM_OUT_AT && PARENT[view.level]) {
        zoomOut({ k, fx, fy });
        return;
      }
      pinchK.value = withSpring(1, SPRING_BACK);
    },
    [geometry, ledger, memory, pinchK, view, zoomInto, zoomOut],
  );

  const swipeable = view.level === 'day' || view.level === 'month' || view.level === 'year';
  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .enabled(swipeable)
        .maxPointers(1)
        .activeOffsetX([-16, 16])
        .failOffsetY([-14, 14])
        .onUpdate((event) => {
          if (busy.value) return;
          dragX.value = event.translationX;
        })
        .onEnd((event) => {
          if (busy.value) return;
          runOnJS(onSwipeEnd)(event.translationX, event.velocityX);
        }),
    [busy, dragX, onSwipeEnd, swipeable],
  );

  const pullable = Boolean(PARENT[view.level]);
  const pull = useMemo(
    () =>
      Gesture.Pan()
        .enabled(pullable)
        .maxPointers(1)
        .activeOffsetY(18)
        .failOffsetX([-14, 14])
        .onUpdate((event) => {
          // Only from the top of the day list, so scrolling it still works.
          if (busy.value || dayScroll.value > 2) return;
          pullY.value = Math.max(0, event.translationY);
        })
        .onEnd((event) => {
          if (busy.value || pullY.value === 0) return;
          runOnJS(onPullEnd)(event.translationY, event.velocityY);
        }),
    [busy, dayScroll, onPullEnd, pullY, pullable],
  );

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onBegin((event) => {
          if (busy.value) return;
          focalX.value = event.focalX;
          focalY.value = event.focalY;
        })
        .onUpdate((event) => {
          if (busy.value) return;
          pinchK.value = Math.min(2.8, Math.max(0.4, event.scale));
          focalX.value = event.focalX;
          focalY.value = event.focalY;
        })
        .onEnd(() => {
          if (busy.value) return;
          runOnJS(onPinchEnd)(pinchK.value, focalX.value, focalY.value);
        }),
    [busy, focalX, focalY, onPinchEnd, pinchK],
  );
  const gestures = useMemo(() => Gesture.Simultaneous(pinch, swipe, pull), [pinch, swipe, pull]);

  const shared = { progress, outFrom, outTo, inFrom, pinchK, focalX, focalY, dragX, pullY, sliding, layerSize };
  const renderLevel = (zoom: ZoomView) => (
    <LevelContent
      geometry={geometry}
      ledger={ledger}
      memory={memory}
      onSelect={zoomInto}
      view={zoom}
    />
  );

  let layers: ReactNode;
  if (transition && (transition.direction === 'next' || transition.direction === 'prev')) {
    layers = [
      <ZoomLayer key={viewKey(transition.from)} role="outgoing" {...shared}>
        {renderLevel(transition.from)}
      </ZoomLayer>,
      <ZoomLayer key={viewKey(transition.to)} role="incoming" {...shared}>
        {renderLevel(transition.to)}
      </ZoomLayer>,
    ];
  } else if (transition) {
    const parent = transition.direction === 'in' ? transition.from : transition.to;
    const child = transition.direction === 'in' ? transition.to : transition.from;
    const parentRole = transition.direction === 'in' ? 'outgoing' : 'incoming';
    const childRole = transition.direction === 'in' ? 'incoming' : 'outgoing';
    layers = [
      <ZoomLayer key={viewKey(parent)} role={parentRole} {...shared}>
        {renderLevel(parent)}
      </ZoomLayer>,
      <ZoomLayer key={viewKey(child)} role={childRole} {...shared}>
        {renderLevel(child)}
      </ZoomLayer>,
    ];
  } else {
    layers = (
      <ZoomLayer key={viewKey(view)} role="current" {...shared}>
        {renderLevel(view)}
      </ZoomLayer>
    );
  }

  const headerView = transition ? transition.to : view;
  const entry = headerView.level === 'entry' && headerView.focus.entryId
    ? ledger.byId.get(headerView.focus.entryId)
    : undefined;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.screen}>
        <GestureDetector gesture={gestures}>
          <View
            accessibilityHint="Pinch outward to zoom into a period or transaction, inward to zoom out. Swipe left or right for the next or previous day, month or year; drag down to zoom out."
            accessibilityLabel="Transaction timeline"
            onLayout={onLayout}
            style={StyleSheet.absoluteFill}>
            {size.width ? layers : null}
          </View>
        </GestureDetector>

        <View pointerEvents="box-none" style={[styles.header, { paddingTop: insets.top }]}>
          {PARENT[headerView.level] ? (
            <HeaderButton
              accessibilityLabel={`Zoom out to ${levelTitle({
                level: PARENT[headerView.level] as Level,
                focus: headerView.focus,
              }, ledger)}`}
              icon="chevron-back"
              onPress={() => zoomOut()}
              tinted={headerView.level === 'entry'}
            />
          ) : null}
          <View style={styles.headerCopy}>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={[
                styles.headerTitle,
                entry && { color: readableOn(transactionColor(entry, ledger.maxAmount)) },
              ]}>
              {levelTitle(headerView, ledger)}
            </Text>
          </View>
          <View style={styles.headerButtonSpacer} />
        </View>

        {loading && !reconciled.length ? (
          <View pointerEvents="none" style={styles.centered}>
            <ActivityIndicator color={AppColors.textSecondary} />
          </View>
        ) : null}
        {!online && error ? (
          <View accessibilityRole="alert" pointerEvents="none" style={styles.notice}>
            <Ionicons color={AppColors.warning} name="cloud-offline-outline" size={16} />
            <Text numberOfLines={2} style={styles.noticeText}>{error}</Text>
          </View>
        ) : null}
      </View>
    </>
  );
}

// ---------------------------------------------------------------------------
// Zoom layer

type LayerProps = {
  role: 'current' | 'outgoing' | 'incoming';
  progress: SharedValue<number>;
  outFrom: SharedValue<Box>;
  outTo: SharedValue<Box>;
  inFrom: SharedValue<Box>;
  pinchK: SharedValue<number>;
  focalX: SharedValue<number>;
  focalY: SharedValue<number>;
  dragX: SharedValue<number>;
  pullY: SharedValue<number>;
  sliding: SharedValue<boolean>;
  layerSize: SharedValue<{ width: number; height: number }>;
  children: ReactNode;
};

function ZoomLayer({
  role,
  progress,
  outFrom,
  outTo,
  inFrom,
  pinchK,
  focalX,
  focalY,
  dragX,
  pullY,
  sliding,
  layerSize,
  children,
}: LayerProps) {
  const style = useAnimatedStyle(() => {
    let box: Box;
    let opacity = 1;
    if (role === 'outgoing') {
      const p = progress.value;
      box = lerpBox(outFrom.value, outTo.value, p);
      opacity = sliding.value ? 1 : interpolate(p, [0, 0.7], [1, 0], Extrapolation.CLAMP);
    } else if (role === 'incoming') {
      const p = progress.value;
      box = lerpBox(inFrom.value, IDENTITY, p);
      opacity = sliding.value ? 1 : interpolate(p, [0.04, 0.55], [0, 1], Extrapolation.CLAMP);
    } else {
      const k = pinchK.value;
      const cx = layerSize.value.width / 2;
      const cy = layerSize.value.height / 2;
      const pull = pullY.value;
      const ps = pullScale(pull, layerSize.value.height);
      box = {
        tx: (focalX.value - cx) * (1 - k) + dragX.value,
        ty: (focalY.value - cy) * (1 - k) + pull,
        sx: k * ps,
        sy: k * ps,
      };
      opacity = k < 1 ? interpolate(k, [0.45, 1], [0.5, 1], Extrapolation.CLAMP) : 1;
    }
    return {
      opacity,
      transform: [
        { translateX: box.tx },
        { translateY: box.ty },
        { scaleX: box.sx },
        { scaleY: box.sy },
      ],
    };
  });

  return (
    <Animated.View
      importantForAccessibility={role === 'outgoing' ? 'no-hide-descendants' : 'auto'}
      pointerEvents={role === 'current' ? 'auto' : 'none'}
      style={[StyleSheet.absoluteFill, style]}>
      {children}
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// Levels

type LevelProps = {
  view: ZoomView;
  geometry: Geometry;
  ledger: LedgerIndex;
  onSelect: (target: Target) => void;
  memory: ZoomMemory;
};

function LevelContent({ view, geometry, ledger, onSelect, memory }: LevelProps) {
  switch (view.level) {
    case 'time':
      return <TimeLevel geometry={geometry} ledger={ledger} memory={memory} onSelect={onSelect} />;
    case 'year':
      return <YearLevel geometry={geometry} ledger={ledger} onSelect={onSelect} year={view.focus.year} />;
    case 'month':
      return (
        <MonthLevel
          geometry={geometry}
          ledger={ledger}
          month={view.focus.month}
          onSelect={onSelect}
          selectedDate={view.focus.date}
        />
      );
    case 'day':
      return (
        <DayLevel
          date={view.focus.date}
          geometry={geometry}
          ledger={ledger}
          memory={memory}
          onSelect={onSelect}
        />
      );
    case 'entry': {
      const transaction = view.focus.entryId ? ledger.byId.get(view.focus.entryId) : undefined;
      return transaction ? (
        <EntryLevel geometry={geometry} maxAmount={ledger.maxAmount} transaction={transaction} />
      ) : null;
    }
  }
}

function TimeLevel({
  geometry,
  ledger,
  memory,
  onSelect,
}: {
  geometry: Geometry;
  ledger: LedgerIndex;
  memory: ZoomMemory;
  onSelect: (target: Target) => void;
}) {
  const metrics = timeMetrics(geometry);
  const [initialOffset] = useState(() => ({ x: 0, y: memory.timeScrollY }));
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    memory.timeScrollY = event.nativeEvent.contentOffset.y;
  };
  return (
    <ScrollView
      contentContainerStyle={{
        paddingBottom: geometry.bottom + PAD,
        paddingHorizontal: PAD,
        paddingTop: geometry.top + PAD,
      }}
      contentOffset={initialOffset}
      onScroll={onScroll}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      style={styles.fill}>
      {ledger.years.map((year) => (
        <Pressable
          accessibilityHint="Zooms into this year"
          accessibilityLabel={`${year}`}
          accessibilityRole="button"
          key={year}
          onPress={() => onSelect({ level: 'year', year })}
          style={{ height: metrics.section }}>
          <Text style={styles.timeYearLabel}>{year}</Text>
          <View style={styles.timeGrid}>
            {MONTH_INDEXES.map((monthIndex) => {
              const month = monthKey(year, monthIndex);
              return (
                <View
                  key={month}
                  style={[
                    styles.timeBlock,
                    {
                      height: metrics.blockHeight,
                      marginBottom: monthIndex < 9 ? TIME_GAP : 0,
                      marginRight: monthIndex % 3 < 2 ? TIME_GAP : 0,
                      width: metrics.blockWidth,
                    },
                  ]}>
                  <MiniMonth
                    fills={ledger.dayFills}
                    gap={2}
                    height={metrics.blockHeight}
                    month={month}
                    pad={6}
                    radius={2}
                    width={metrics.blockWidth}
                  />
                </View>
              );
            })}
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function YearLevel({
  geometry,
  ledger,
  onSelect,
  year,
}: {
  geometry: Geometry;
  ledger: LedgerIndex;
  onSelect: (target: Target) => void;
  year: number;
}) {
  return (
    <View style={styles.fill}>
      {MONTH_INDEXES.map((monthIndex) => {
        const month = monthKey(year, monthIndex);
        const rect = yearMonthRect(geometry, monthIndex);
        const active = ledger.activeMonths.has(month);
        return (
          <Pressable
            accessibilityHint="Zooms into this month"
            accessibilityLabel={formatMonthYear(month)}
            accessibilityRole="button"
            key={month}
            onPress={() => onSelect({ level: 'month', month })}
            style={[styles.yearTile, rectStyle(rect)]}>
            <MiniMonth
              fills={ledger.dayFills}
              gap={3}
              height={rect.height}
              month={month}
              pad={9}
              radius={3}
              showEmpty
              width={rect.width}
            />
            <Text style={[styles.yearTileLabel, active && styles.yearTileLabelActive]}>
              {shortMonth(month)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function MonthLevel({
  geometry,
  ledger,
  month,
  onSelect,
  selectedDate,
}: {
  geometry: Geometry;
  ledger: LedgerIndex;
  month: string;
  onSelect: (target: Target) => void;
  selectedDate: string;
}) {
  const { width } = monthMetrics(geometry);
  const cells = calendarCells(month);
  return (
    <View style={styles.fill}>
      {WEEKDAYS.map((label, index) => (
        <Text
          key={`${label}-${index}`}
          style={[
            styles.weekday,
            {
              left: PAD + index * (width + MONTH_GAP),
              top: geometry.top + PAD,
              width,
            },
          ]}>
          {label}
        </Text>
      ))}
      {cells.map((date, index) => {
        if (!date.startsWith(month)) return null;
        const rect = monthDayRect(geometry, index);
        const fill = ledger.dayFills.get(date);
        const stat = ledger.days.get(date);
        return (
          <Pressable
            accessibilityHint="Zooms into this day"
            accessibilityLabel={`${formatAccessibleDate(date)}${
              stat ? `, ${stat.count} transaction${stat.count === 1 ? '' : 's'}` : ''
            }`}
            accessibilityRole="button"
            key={date}
            onPress={() => onSelect({ level: 'day', date })}
            style={[
              styles.monthTile,
              rectStyle(rect),
              fill ? { backgroundColor: fill } : null,
              date === selectedDate && styles.monthTileSelected,
            ]}>
            <Text
              style={[
                styles.monthTileNumber,
                fill && styles.monthTileNumberActive,
                fill ? { color: readableOn(fill) } : null,
              ]}>
              {Number(date.slice(8))}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function DayLevel({
  date,
  geometry,
  ledger,
  memory,
  onSelect,
}: {
  date: string;
  geometry: Geometry;
  ledger: LedgerIndex;
  memory: ZoomMemory;
  onSelect: (target: Target) => void;
}) {
  const transactions = ledger.byDate.get(date) || [];
  const [initialOffset] = useState(() => ({ x: 0, y: memory.dayScrollY }));
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    memory.dayScrollY = event.nativeEvent.contentOffset.y;
    memory.dayScroll.value = event.nativeEvent.contentOffset.y;
  };
  if (!transactions.length) {
    return (
      <View style={[styles.fill, styles.emptyDay, { paddingTop: geometry.top }]}>
        <Text style={styles.emptyText}>No transactions</Text>
      </View>
    );
  }
  return (
    <ScrollView
      contentContainerStyle={{
        paddingBottom: geometry.bottom + PAD,
        paddingHorizontal: PAD,
        paddingTop: geometry.top + PAD,
      }}
      contentOffset={initialOffset}
      onScroll={onScroll}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      style={styles.fill}>
      {transactions.map((transaction) => {
        const { amount, commodity } = transactionValue(transaction);
        const color = transactionColor(transaction, ledger.maxAmount);
        return (
          <HoldForLedgerNames key={transaction.id}>
            {(flip) => (
              <Pressable
                accessibilityHint="Zooms into this transaction"
                accessibilityLabel={`${transaction.statement_description}, ${formatMoney(amount, commodity)}`}
                accessibilityRole="button"
                onLongPress={flip}
                onPress={() => onSelect({ level: 'entry', id: transaction.id })}
                style={[styles.dayRow, { backgroundColor: withAlpha(color, 0.3) }]}>
                <View style={[styles.dayRowAccent, { backgroundColor: color }]} />
                <View style={styles.dayRowCopy}>
                  <Text numberOfLines={1} style={styles.dayRowTitle}>
                    {transaction.statement_description}
                  </Text>
                  <Text numberOfLines={1} style={styles.dayRowSubtitle}>
                    {transaction.note || <AccountRoute transaction={transaction} />}
                  </Text>
                </View>
                <Text numberOfLines={1} style={[styles.dayRowAmount, amount > 0 && styles.positiveText]}>
                  {formatMoney(amount, commodity)}
                </Text>
              </Pressable>
            )}
          </HoldForLedgerNames>
        );
      })}
    </ScrollView>
  );
}

function EntryLevel({
  geometry,
  maxAmount,
  transaction,
}: {
  geometry: Geometry;
  maxAmount: number;
  transaction: Transaction;
}) {
  const color = transactionColor(transaction, maxAmount);
  return (
    <View style={[styles.fill, { backgroundColor: color }]}>
      <ScrollView
        contentContainerStyle={{
          paddingBottom: geometry.bottom + PAD * 2,
          paddingHorizontal: PAD + 4,
          paddingTop: geometry.top + 8,
        }}
        showsVerticalScrollIndicator={false}>
        <TransactionDetail background={color} ink={readableOn(color)} transaction={transaction} />
      </ScrollView>
    </View>
  );
}

const MiniMonth = memo(function MiniMonth({
  month,
  width,
  height,
  fills,
  pad,
  gap,
  radius,
  showEmpty = false,
}: {
  month: string;
  width: number;
  height: number;
  fills: Map<string, string>;
  pad: number;
  gap: number;
  radius: number;
  showEmpty?: boolean;
}) {
  const cells = calendarCells(month);
  const cellWidth = (width - pad * 2 - gap * 6) / 7;
  const cellHeight = (height - pad * 2 - gap * 5) / 6;
  return (
    <>
      {cells.map((date, index) => {
        if (!date.startsWith(month)) return null;
        const fill = fills.get(date);
        if (!fill && !showEmpty) return null;
        return (
          <View
            key={date}
            style={{
              backgroundColor: fill || AppColors.backgroundElement,
              borderRadius: radius,
              height: cellHeight,
              left: pad + (index % 7) * (cellWidth + gap),
              opacity: fill ? 1 : 0.55,
              position: 'absolute',
              top: pad + Math.floor(index / 7) * (cellHeight + gap),
              width: cellWidth,
            }}
          />
        );
      })}
    </>
  );
});

function HeaderButton({
  accessibilityLabel,
  icon,
  onPress,
  tinted,
}: {
  accessibilityLabel: string;
  icon: 'chevron-back' | 'add';
  onPress: () => void;
  tinted: boolean;
}) {
  const content = <Ionicons color={AppColors.text} name={icon} size={icon === 'add' ? 22 : 20} />;
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      hitSlop={6}
      onPress={onPress}>
      {isGlassEffectAPIAvailable() ? (
        <GlassView colorScheme="dark" glassEffectStyle="clear" isInteractive style={styles.headerButton}>
          {content}
        </GlassView>
      ) : (
        <View
          style={[
            styles.headerButton,
            { backgroundColor: tinted ? 'rgba(0,0,0,0.18)' : AppColors.surfaceElevated },
          ]}>
          {content}
        </View>
      )}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Ledger index

type LedgerIndex = ReturnType<typeof buildLedgerIndex>;

/**
 * Lookup tables for the timeline. The numbers (per-day spend, income, count
 * and top category; each transaction's amount and category) come from SQL in
 * lib/ledger-db.ts; this only groups transactions by date and maps spend to
 * heatmap colours.
 */
function buildLedgerIndex(transactions: Transaction[], stats: DayStats) {
  const byDate = new Map<string, Transaction[]>();
  const byId = new Map<string, Transaction>();
  let latestDate = '';

  // Already in journal order (seq), so each day's list is too.
  for (const transaction of transactions) {
    byId.set(transaction.id, transaction);
    const list = byDate.get(transaction.date) || [];
    list.push(transaction);
    byDate.set(transaction.date, list);
    if (transaction.date > latestDate) latestDate = transaction.date;
  }

  const { days, maxSpend, maxAmount } = stats;
  const dayFills = new Map<string, string>();
  const activeMonths = new Set<string>();
  for (const [date, stat] of days) {
    // Ember heatmap: relative log scale against the biggest spending day, so one
    // large day does not wash every other day out. Days with only income or
    // transfers take the coolest stop.
    const intensity =
      stat.spend > 0 && maxSpend > 0 ? Math.log1p(stat.spend) / Math.log1p(maxSpend) : 0;
    dayFills.set(date, heatColor(intensity));
    activeMonths.add(date.slice(0, 7));
  }

  const currentYear = Number(today().slice(0, 4));
  const yearsWithData = [...days.keys()].map((date) => Number(date.slice(0, 4)));
  const firstYear = Math.min(currentYear, ...yearsWithData);
  const lastYear = Math.max(currentYear, ...yearsWithData);
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index);

  return { activeMonths, byDate, byId, dayFills, days, latestDate, maxAmount, years };
}

/** The transaction's headline amount in S$: spend, else income, else what moved. */
function transactionValue(transaction: Transaction) {
  return { amount: transaction.amount, commodity: homeCurrency() };
}

/**
 * Ember heatmap by size, whatever the sign: log(|amount|) against the biggest
 * transaction, so a S$43 expense and a S$43 refund look the same.
 */
function transactionColor(transaction: Transaction, maxAmount: number) {
  const size = Math.abs(transaction.amount);
  return heatColor(size > 0 && maxAmount > 0 ? Math.log1p(size) / Math.log1p(maxAmount) : 0);
}

const HEAT_STOPS = ['#3A3128', '#E8B04A', '#E9762E', '#D8432F', '#A51D2D'];

function heatColor(intensity: number) {
  const t = Math.max(0, Math.min(1, intensity)) * (HEAT_STOPS.length - 1);
  const index = Math.min(HEAT_STOPS.length - 2, Math.floor(t));
  const local = t - index;
  const from = HEAT_STOPS[index].slice(1);
  const to = HEAT_STOPS[index + 1].slice(1);
  let hex = '#';
  for (const offset of [0, 2, 4]) {
    const a = parseInt(from.slice(offset, offset + 2), 16);
    const b = parseInt(to.slice(offset, offset + 2), 16);
    hex += Math.round(a + (b - a) * local)
      .toString(16)
      .padStart(2, '0');
  }
  return hex.toUpperCase();
}

function withAlpha(hex: string, alpha: number) {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function readableOn(hex: string) {
  const value = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16) / 255);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.6 ? '#171512' : '#FFFFFF';
}

// ---------------------------------------------------------------------------
// Navigation model

function focusForDate(date: string): Focus {
  return { year: Number(date.slice(0, 4)), month: date.slice(0, 7), date, entryId: null };
}

function childView(view: ZoomView, target: Target): ZoomView {
  const focus = { ...view.focus };
  switch (target.level) {
    case 'year':
      if (focus.year !== target.year) {
        focus.year = target.year;
        focus.month = monthKey(target.year, 0);
        focus.date = `${focus.month}-01`;
      }
      break;
    case 'month':
      focus.month = target.month;
      focus.year = Number(target.month.slice(0, 4));
      if (!focus.date.startsWith(target.month)) focus.date = `${target.month}-01`;
      break;
    case 'day':
      focus.date = target.date;
      focus.month = target.date.slice(0, 7);
      focus.year = Number(target.date.slice(0, 4));
      focus.entryId = null;
      break;
    case 'entry':
      focus.entryId = target.id;
      break;
  }
  return { level: target.level, focus };
}

/** The same level one day, month or year later (+1) or earlier (-1). */
function siblingView(view: ZoomView, delta: 1 | -1, ledger: LedgerIndex): ZoomView | null {
  const { focus } = view;
  switch (view.level) {
    case 'day': {
      const next = new Date(`${focus.date}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + delta);
      return { level: 'day', focus: focusForDate(next.toISOString().slice(0, 10)) };
    }
    case 'month': {
      const year = Number(focus.month.slice(0, 4));
      const index = year * 12 + Number(focus.month.slice(5, 7)) - 1 + delta;
      const month = monthKey(Math.floor(index / 12), index % 12);
      return { level: 'month', focus: focusForDate(`${month}-01`) };
    }
    case 'year': {
      const year = focus.year + delta;
      if (year < ledger.years[0] || year > ledger.years[ledger.years.length - 1]) return null;
      return { level: 'year', focus: focusForDate(`${monthKey(year, 0)}-01`) };
    }
    default:
      return null;
  }
}

function viewKey(view: ZoomView) {
  const { focus } = view;
  switch (view.level) {
    case 'time':
      return 'time';
    case 'year':
      return `year-${focus.year}`;
    case 'month':
      return `month-${focus.month}`;
    case 'day':
      return `day-${focus.date}`;
    case 'entry':
      return `entry-${focus.entryId}`;
  }
}

function levelTitle(view: ZoomView, ledger: LedgerIndex) {
  const { focus } = view;
  switch (view.level) {
    case 'time':
      return 'Time';
    case 'year':
      return `${focus.year}`;
    case 'month':
      return formatMonthYear(focus.month);
    case 'day':
      return formatDayTitle(focus.date);
    case 'entry': {
      const transaction = focus.entryId ? ledger.byId.get(focus.entryId) : undefined;
      return transaction ? formatDayTitle(transaction.date) : 'Transaction';
    }
  }
}

// ---------------------------------------------------------------------------
// Geometry (layer coordinates: the full-screen stage, header included)

function timeMetrics(geometry: Geometry) {
  const blockWidth = (geometry.width - PAD * 2 - TIME_GAP * 2) / 3;
  const blockHeight = Math.round(blockWidth * 0.66);
  const grid = blockHeight * 4 + TIME_GAP * 3;
  return { blockHeight, blockWidth, grid, section: TIME_LABEL + grid + TIME_SECTION_GAP };
}

function timeYearRect(geometry: Geometry, years: number[], year: number, scrollY: number): Rect | null {
  const index = years.indexOf(year);
  if (index < 0) return null;
  const metrics = timeMetrics(geometry);
  return {
    height: TIME_LABEL + metrics.grid,
    width: geometry.width - PAD * 2,
    x: PAD,
    y: geometry.top + PAD + index * metrics.section - scrollY,
  };
}

function timeOffsetFor(geometry: Geometry, years: number[], year: number) {
  const metrics = timeMetrics(geometry);
  const index = Math.max(0, years.indexOf(year));
  const visible = geometry.height - geometry.top - geometry.bottom;
  const content = PAD * 2 + years.length * metrics.section;
  const maxOffset = Math.max(0, content - visible);
  const centered = index * metrics.section - (visible - metrics.section) / 2;
  return Math.max(0, Math.min(maxOffset, centered));
}

function yearMonthRect(geometry: Geometry, monthIndex: number): Rect {
  const width = (geometry.width - PAD * 2 - YEAR_GAP * 2) / 3;
  const height = (geometry.height - geometry.top - geometry.bottom - PAD * 2 - YEAR_GAP * 3) / 4;
  return {
    height,
    width,
    x: PAD + (monthIndex % 3) * (width + YEAR_GAP),
    y: geometry.top + PAD + Math.floor(monthIndex / 3) * (height + YEAR_GAP),
  };
}

function monthMetrics(geometry: Geometry) {
  const width = (geometry.width - PAD * 2 - MONTH_GAP * 6) / 7;
  const height =
    (geometry.height - geometry.top - geometry.bottom - PAD * 2 - WEEKDAY_ROW - MONTH_GAP * 5) / 6;
  return { height, width };
}

function monthDayRect(geometry: Geometry, cellIndex: number): Rect {
  const { width, height } = monthMetrics(geometry);
  return {
    height,
    width,
    x: PAD + (cellIndex % 7) * (width + MONTH_GAP),
    y: geometry.top + PAD + WEEKDAY_ROW + Math.floor(cellIndex / 7) * (height + MONTH_GAP),
  };
}

function dayRowRect(geometry: Geometry, index: number, scrollY: number): Rect {
  return {
    height: DAY_ROW,
    width: geometry.width - PAD * 2,
    x: PAD,
    y: geometry.top + PAD + index * (DAY_ROW + DAY_GAP) - scrollY,
  };
}

/** Rect, in the current view, of the element that `target` zooms into. */
function targetRect(
  view: ZoomView,
  target: Target,
  geometry: Geometry,
  ledger: LedgerIndex,
  timeScrollY: number,
  dayScrollY: number,
): Rect | null {
  switch (target.level) {
    case 'year':
      return timeYearRect(geometry, ledger.years, target.year, timeScrollY);
    case 'month':
      return yearMonthRect(geometry, Number(target.month.slice(5)) - 1);
    case 'day': {
      const index = calendarCells(view.focus.month).indexOf(target.date);
      return index < 0 ? null : monthDayRect(geometry, index);
    }
    case 'entry': {
      const list = ledger.byDate.get(view.focus.date) || [];
      const index = list.findIndex((transaction) => transaction.id === target.id);
      return index < 0 ? null : dayRowRect(geometry, index, dayScrollY);
    }
  }
}

/** Rect, in the parent view, of the element the current view grew out of. */
function childRectInParent(
  view: ZoomView,
  geometry: Geometry,
  ledger: LedgerIndex,
  timeScrollY: number,
  dayScrollY: number,
): Rect | null {
  const { focus } = view;
  switch (view.level) {
    case 'year':
      return timeYearRect(geometry, ledger.years, focus.year, timeScrollY);
    case 'month':
      return yearMonthRect(geometry, Number(focus.month.slice(5)) - 1);
    case 'day': {
      const index = calendarCells(focus.month).indexOf(focus.date);
      return index < 0 ? null : monthDayRect(geometry, index);
    }
    case 'entry': {
      const list = ledger.byDate.get(focus.date) || [];
      const index = list.findIndex((transaction) => transaction.id === focus.entryId);
      return index < 0 ? null : dayRowRect(geometry, index, dayScrollY);
    }
    default:
      return null;
  }
}

function hitTest(
  view: ZoomView,
  geometry: Geometry,
  ledger: LedgerIndex,
  x: number,
  y: number,
  timeScrollY: number,
  dayScrollY: number,
): Target | null {
  const inside = (rect: Rect | null) =>
    !!rect && x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  switch (view.level) {
    case 'time': {
      const metrics = timeMetrics(geometry);
      const index = Math.floor((y - geometry.top - PAD + timeScrollY) / metrics.section);
      const year = ledger.years[Math.max(0, Math.min(ledger.years.length - 1, index))];
      return year === undefined ? null : { level: 'year', year };
    }
    case 'year': {
      const monthIndex = MONTH_INDEXES.find((index) => inside(yearMonthRect(geometry, index)));
      return monthIndex === undefined
        ? null
        : { level: 'month', month: monthKey(view.focus.year, monthIndex) };
    }
    case 'month': {
      const cells = calendarCells(view.focus.month);
      const index = cells.findIndex(
        (date, cellIndex) =>
          date.startsWith(view.focus.month) && inside(monthDayRect(geometry, cellIndex)),
      );
      return index < 0 ? null : { level: 'day', date: cells[index] };
    }
    case 'day': {
      const list = ledger.byDate.get(view.focus.date) || [];
      const index = list.findIndex((_, rowIndex) => inside(dayRowRect(geometry, rowIndex, dayScrollY)));
      return index < 0 ? null : { level: 'entry', id: list[index].id };
    }
    default:
      return null;
  }
}

function boxForRect(geometry: Geometry, rect: Rect): Box {
  return {
    sx: rect.width / geometry.width,
    sy: rect.height / geometry.height,
    tx: rect.x + rect.width / 2 - geometry.width / 2,
    ty: rect.y + rect.height / 2 - geometry.height / 2,
  };
}

function boxFillingFrom(geometry: Geometry, rect: Rect): Box {
  const sx = geometry.width / rect.width;
  const sy = geometry.height / rect.height;
  return {
    sx,
    sy,
    tx: -sx * (rect.x + rect.width / 2 - geometry.width / 2),
    ty: -sy * (rect.y + rect.height / 2 - geometry.height / 2),
  };
}

function pinchBox(geometry: Geometry, k: number, fx: number, fy: number): Box {
  return {
    sx: k,
    sy: k,
    tx: (fx - geometry.width / 2) * (1 - k),
    ty: (fy - geometry.height / 2) * (1 - k),
  };
}

/** How much the page shrinks while being dragged down (to 88% at full height). */
function pullScale(pull: number, height: number) {
  'worklet';
  return 1 - Math.min(Math.max(pull, 0) / Math.max(height, 1), 1) * 0.12;
}

function lerpBox(from: Box, to: Box, p: number): Box {
  'worklet';
  return {
    sx: from.sx + (to.sx - from.sx) * p,
    sy: from.sy + (to.sy - from.sy) * p,
    tx: from.tx + (to.tx - from.tx) * p,
    ty: from.ty + (to.ty - from.ty) * p,
  };
}

function rectStyle(rect: Rect) {
  return { height: rect.height, left: rect.x, position: 'absolute' as const, top: rect.y, width: rect.width };
}

// ---------------------------------------------------------------------------
// Dates

const MONTH_INDEXES = Array.from({ length: 12 }, (_, index) => index);

function parseDate(date: string) {
  return new Date(`${date}T12:00:00`);
}

function isoDate(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function monthKey(year: number, monthIndex: number) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
}

const calendarCache = new Map<string, string[]>();
function calendarCells(month: string) {
  const cached = calendarCache.get(month);
  if (cached) return cached;
  const first = parseDate(`${month}-01`);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  const cells = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return isoDate(date);
  });
  calendarCache.set(month, cells);
  return cells;
}

function shortMonth(month: string) {
  return new Intl.DateTimeFormat(undefined, { month: 'short' })
    .format(parseDate(`${month}-01`))
    .toUpperCase();
}

function formatMonthYear(month: string) {
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(
    parseDate(`${month}-01`),
  );
}

function formatDayTitle(date: string) {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', weekday: 'long' }).format(
    parseDate(date),
  );
}

function formatAccessibleDate(date: string) {
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'long',
    weekday: 'long',
    year: 'numeric',
  }).format(parseDate(date));
}

// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    justifyContent: 'center',
  },
  dayRow: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 12,
    height: DAY_ROW,
    marginBottom: DAY_GAP,
    overflow: 'hidden',
    paddingRight: 14,
  },
  dayRowAccent: { alignSelf: 'stretch', width: 4 },
  dayRowAmount: { color: AppColors.text, fontSize: 15, ...Numerals, fontWeight: '600' },
  dayRowCopy: { flex: 1, gap: 2 },
  dayRowSubtitle: { color: AppColors.textSecondary, fontSize: 12 },
  dayRowTitle: { color: AppColors.text, fontSize: 15, fontWeight: '600' },
  emptyDay: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 0 },
  emptyText: {
    color: AppColors.textTertiary,
    fontSize: 15,
    fontWeight: '500',
    textAlign: 'center',
  },
  fill: { flex: 1 },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    left: 0,
    paddingHorizontal: PAD,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  headerButtonSpacer: { height: 40, width: 40 },
  headerButton: {
    alignItems: 'center',
    borderRadius: 20,
    height: 40,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 40,
  },
  headerCopy: { flex: 1, height: HEADER_HEIGHT, justifyContent: 'center' },
  headerTitle: { color: AppColors.text, fontSize: 17, fontWeight: '600' },
  monthTile: {
    backgroundColor: AppColors.surface,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingTop: 5,
  },
  monthTileNumber: { color: AppColors.textTertiary, fontSize: 12, fontWeight: '600' },
  monthTileNumberActive: { color: AppColors.text },
  monthTileSelected: { borderColor: AppColors.textSecondary, borderWidth: 1 },
  notice: {
    alignItems: 'center',
    backgroundColor: AppColors.warningSoft,
    borderRadius: 12,
    bottom: TAB_BAR_CLEARANCE,
    flexDirection: 'row',
    gap: 8,
    left: PAD,
    paddingHorizontal: 12,
    paddingVertical: 10,
    position: 'absolute',
    right: PAD,
  },
  noticeText: { color: AppColors.text, flex: 1, fontSize: 13 },
  positiveText: { color: AppColors.positive },
  screen: { backgroundColor: AppColors.background, flex: 1 },
  timeBlock: {
    backgroundColor: AppColors.surface,
    borderRadius: 6,
    overflow: 'hidden',
  },
  timeGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  timeYearLabel: {
    color: AppColors.textSecondary,
    fontSize: 15,
    fontWeight: '700',
    height: TIME_LABEL,
  },
  weekday: {
    color: AppColors.textTertiary,
    fontSize: 11,
    fontWeight: '600',
    height: WEEKDAY_ROW,
    position: 'absolute',
    textAlign: 'center',
  },
  yearTile: {
    alignItems: 'center',
    backgroundColor: AppColors.surface,
    borderRadius: 12,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  yearTileLabel: {
    color: AppColors.textTertiary,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  yearTileLabelActive: { color: AppColors.text },
});
