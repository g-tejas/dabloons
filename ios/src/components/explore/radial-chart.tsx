/* eslint-disable react-hooks/refs -- Gesture callbacks run after render; the ref holds the gesture's own state. */
import { Canvas, CornerPathEffect, FillType, Path, Skia, type SkPath } from '@shopify/react-native-skia';
import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Easing, type SharedValue, useDerivedValue, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { AppColors } from '@/constants/theme';
import { isUnder, share, type SpendNode } from '@/lib/spend-tree';

import { haptics } from './haptics';

export type RadialMode = 'ring' | 'sunburst';

/**
 * How long a zoom or a change of period takes. Every moving part uses the
 * same curve, so the slices of a ring always add up to the whole ring mid-move.
 */
export const MOVE = { duration: 560, easing: Easing.bezier(0.22, 1, 0.36, 1) };
const POP = { damping: 12, mass: 0.6, stiffness: 260 };
const GAP = 2.5;
const TAU = Math.PI * 2;
/** How long to hold before sliding the finger explores the chart. */
export const HOLD_MS = 200;

/** Inner and outer radius (fractions of the chart's) of the ring `d` levels below the focus; `d` is fractional mid-zoom. */
function band(mode: RadialMode, d: number): [number, number] {
  'worklet';
  if (mode === 'ring') return [0.62 + 0.36 * (d - 1), 0.95 + 0.36 * (d - 1)];
  const inner = 0.31 + 0.23 * (d - 1);
  return [inner, inner + 0.215];
}

/** How visible the ring `d` levels down is: the ring shows one level, the sunburst three. */
function presence(mode: RadialMode, d: number) {
  'worklet';
  if (mode === 'ring') return Math.max(0, 1 - Math.abs(d - 1));
  if (d < 1) return Math.max(0, d);
  if (d > 3) return Math.max(0, 4 - d);
  return 1;
}

/** An annular sector from t0 to t1 (fractions of the circle, clockwise from 12 o'clock), trimmed for an even gap to its neighbours. */
export function sector(cx: number, cy: number, r0: number, r1: number, t0: number, t1: number, gap: number): SkPath {
  'worklet';
  const path = Skia.Path.Make();
  if (t1 - t0 < 0.0025 || r1 - r0 < 0.5 || r1 <= 0) return path;
  if (t1 - t0 > 0.9999) {
    path.addCircle(cx, cy, r1);
    if (r0 > 0.5) path.addCircle(cx, cy, r0);
    path.setFillType(FillType.EvenOdd);
    return path;
  }
  const start = -Math.PI / 2 + t0 * TAU;
  const end = -Math.PI / 2 + t1 * TAU;
  const inner = Math.max(r0, 0.5);
  const outerTrim = gap / 2 / r1;
  const innerTrim = gap / 2 / inner;
  if (end - start <= 2 * outerTrim) return path;
  const deg = 180 / Math.PI;
  path.addArc(Skia.XYWHRect(cx - r1, cy - r1, 2 * r1, 2 * r1), (start + outerTrim) * deg, (end - start - 2 * outerTrim) * deg);
  if (end - start > 2 * innerTrim) {
    path.arcToOval(Skia.XYWHRect(cx - inner, cy - inner, 2 * inner, 2 * inner), (end - innerTrim) * deg, -(end - start - 2 * innerTrim) * deg, false);
  } else {
    const middle = (start + end) / 2;
    path.lineTo(cx + inner * Math.cos(middle), cy + inner * Math.sin(middle));
  }
  path.close();
  return path;
}

type Live = { armed: boolean; center: boolean; hover: SpendNode | null; focus: SpendNode | null };

/**
 * The spending tree as rings. `ring` shows one level as a thick donut;
 * `sunburst` shows three levels at once. Both zoom: every node keeps its
 * global span and the focus's span is stretched to the whole circle, so
 * drilling in bursts a slice open into its children and coming out folds them
 * back.
 *
 * Tap picks a slice (the ring; a second tap drills in) or zooms into it (the
 * sunburst); tap the middle to come back out. Touch and hold, then slide: the
 * slice under the finger lifts with a tick (heavier for bigger slices); slide
 * out past the ring to drill into it, back into the middle to come out.
 */
export function RadialChart({
  focus,
  hover,
  mode,
  size,
  ghost,
  colorOf,
  center,
  onHover,
  onFocus,
  onInteracting,
}: {
  focus: SpendNode;
  hover: SpendNode | null;
  mode: RadialMode;
  size: number;
  /** The previous period's focus node: drawn as a thin inner ring (the ring only). */
  ghost?: SpendNode | null;
  colorOf?: (node: SpendNode) => string;
  center: ReactNode;
  onHover: (node: SpendNode | null) => void;
  onFocus: (node: SpendNode) => void;
  onInteracting?: (active: boolean) => void;
}) {
  const R = size / 2 - 12;
  const c = size / 2;
  const z0 = useSharedValue(focus.a0);
  const z1 = useSharedValue(focus.a1);
  const zd = useSharedValue(focus.depth);
  useEffect(() => {
    z0.value = withTiming(focus.a0, MOVE);
    z1.value = withTiming(focus.a1, MOVE);
    zd.value = withTiming(focus.depth, MOVE);
  }, [focus.a0, focus.a1, focus.depth, z0, z1, zd]);

  // The arcs that can show now or mid-zoom: from the focus's grandparent down to the ring after the last visible one.
  const deepest = focus.depth + (mode === 'ring' ? 2 : 4);
  const arcs = useMemo(() => {
    const scope = focus.parent?.parent ?? focus.parent ?? focus;
    const list: SpendNode[] = [];
    const walk = (node: SpendNode) => {
      if (node.depth > deepest) return;
      if (node.depth >= Math.max(1, focus.depth)) list.push(node);
      node.children.forEach(walk);
    };
    walk(scope);
    return list;
  }, [focus, deepest]);

  const ghostArcs = useMemo(() => {
    if (mode !== 'ring' || !ghost?.weight) return [];
    let at = 0;
    return ghost.children.map((child) => {
      const t0 = at;
      at += child.weight / ghost.weight;
      return { id: child.id, color: colorOf?.(child) ?? child.color, path: sector(c, c, R * 0.505, R * 0.555, t0, at, 2) };
    });
  }, [ghost, mode, c, R, colorOf]);

  const live = useRef<Live>({ armed: false, center: false, hover: null, focus: null });

  const hit = (x: number, y: number, at: SpendNode) => {
    const r = Math.hypot(x - c, y - c) / R;
    let t = (Math.atan2(y - c, x - c) + Math.PI / 2) / TAU;
    if (t < 0) t += 1;
    const global = at.a0 + t * (at.a1 - at.a0);
    const levels = mode === 'ring' ? 1 : 3;
    if (r < band(mode, 1)[0] * (mode === 'ring' ? 0.8 : 0.92)) return { zone: 'center' as const, node: null };
    if (r > band(mode, levels)[1] + (mode === 'ring' ? 0.16 : 0.1)) return { zone: 'outside' as const, node: null };
    let level = 1;
    for (let k = 2; k <= levels; k += 1) if (r >= band(mode, k)[0] - 0.01) level = k;
    let node: SpendNode | null = null;
    let parent: SpendNode | undefined = at;
    for (let k = 0; k < level && parent; k += 1) {
      parent = parent.children.find((child) => global >= child.a0 && global < child.a1);
      if (parent) node = parent;
    }
    return { zone: 'ring' as const, node };
  };

  const track = (x: number, y: number) => {
    const s = live.current;
    const at = s.focus ?? focus;
    const { zone, node } = hit(x, y, at);
    if (zone === 'center') {
      if (s.center && at.parent) {
        haptics.back();
        Object.assign(s, { focus: at.parent, hover: null, armed: false, center: false });
        onHover(null);
        onFocus(at.parent);
      }
      return;
    }
    s.center = true;
    if (zone === 'outside') {
      if (!s.armed) return;
      s.armed = false;
      if (s.hover?.children.length) {
        haptics.drill();
        const next = s.hover;
        Object.assign(s, { focus: next, hover: null });
        onHover(null);
        onFocus(next);
      } else if (s.hover) {
        haptics.limit();
      }
      return;
    }
    s.armed = true;
    if (node && node !== s.hover) {
      haptics.tick(share(node));
      s.hover = node;
      onHover(node);
    }
  };

  const tap = (x: number, y: number) => {
    const { zone, node } = hit(x, y, focus);
    if (zone === 'center') {
      if (hover) {
        haptics.select();
        onHover(null);
      } else if (focus.parent) {
        haptics.back();
        onFocus(focus.parent);
      } else {
        haptics.limit();
      }
      return;
    }
    if (!node) {
      if (hover) onHover(null);
      return;
    }
    if ((mode === 'sunburst' || hover === node) && node.children.length) {
      haptics.drill();
      onFocus(node);
      return;
    }
    if (hover === node) {
      haptics.limit();
      return;
    }
    haptics.tick(share(node));
    onHover(node);
  };

  const pan = Gesture.Pan()
    .runOnJS(true)
    .maxPointers(1)
    .activateAfterLongPress(HOLD_MS)
    .onStart((event) => {
      live.current = { armed: false, center: false, hover, focus: null };
      onInteracting?.(true);
      track(event.x, event.y);
      if (live.current.hover === hover) haptics.grab();
    })
    .onUpdate((event) => track(event.x, event.y))
    .onFinalize(() => onInteracting?.(false));
  const press = Gesture.Tap()
    .runOnJS(true)
    .onEnd((event, success) => {
      if (success) tap(event.x, event.y);
    });
  const gesture = Gesture.Exclusive(pan, press);

  const lit = (node: SpendNode) => {
    if (!hover) return true;
    if (mode === 'ring') return node === hover;
    return isUnder(hover, node) || isUnder(node, hover);
  };
  const [trackInner, trackOuter] = band(mode, 1);
  const summary = focus.children.map((child) => `${child.label} ${Math.round(share(child) * 100)} percent`).join(', ');

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityHint="Tap a slice to pick it, tap again to open it. Tap the middle to go back."
        accessibilityLabel={`${focus.kind === 'root' ? 'All spending' : focus.label}: ${summary}`}
        accessible
        style={[styles.box, { height: size, width: size }]}>
        <Canvas style={StyleSheet.absoluteFill}>
          {focus.weight ? null : <Path color={AppColors.surfaceMuted} path={sector(c, c, trackInner * R, trackOuter * R, 0, 1, 0)} />}
          {arcs.map((node) => (
            <Arc
              c={c}
              dimmed={!lit(node)}
              key={node.id}
              lifted={mode === 'ring' && node === hover}
              mode={mode}
              node={node}
              R={R}
              z0={z0}
              z1={z1}
              zd={zd}
            />
          ))}
          {ghostArcs.map((arc) => (
            <Path color={arc.color} key={arc.id} opacity={0.6} path={arc.path} />
          ))}
        </Canvas>
        {center}
      </View>
    </GestureDetector>
  );
}

function Arc({
  node,
  mode,
  c,
  R,
  z0,
  z1,
  zd,
  lifted,
  dimmed,
}: {
  node: SpendNode;
  mode: RadialMode;
  c: number;
  R: number;
  z0: SharedValue<number>;
  z1: SharedValue<number>;
  zd: SharedValue<number>;
  lifted: boolean;
  dimmed: boolean;
}) {
  // A new arc grows from zero width at its start, so a new month's slices sweep in.
  const a0 = useSharedValue(node.a0);
  const a1 = useSharedValue(node.a0);
  const lift = useSharedValue(0);
  const dim = useSharedValue(1);
  useEffect(() => {
    a0.value = withTiming(node.a0, MOVE);
    a1.value = withTiming(node.a1, MOVE);
  }, [node.a0, node.a1, a0, a1]);
  useEffect(() => {
    lift.value = withSpring(lifted ? 1 : 0, POP);
  }, [lifted, lift]);
  useEffect(() => {
    dim.value = withTiming(dimmed ? 0.22 : 1, { duration: 180 });
  }, [dimmed, dim]);

  const depth = node.depth;
  const path = useDerivedValue(() => {
    const span = Math.max(1e-6, z1.value - z0.value);
    const t0 = Math.min(1, Math.max(0, (a0.value - z0.value) / span));
    const t1 = Math.min(1, Math.max(0, (a1.value - z0.value) / span));
    const [inner, outer] = band(mode, depth - zd.value);
    return sector(c, c, Math.max(0, inner + 0.015 * lift.value) * R, Math.max(0, outer + 0.075 * lift.value) * R, t0, t1, GAP);
  });
  const opacity = useDerivedValue(() => presence(mode, depth - zd.value) * dim.value);
  return (
    <Path color={node.color} opacity={opacity} path={path}>
      <CornerPathEffect r={3} />
    </Path>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', alignSelf: 'center', justifyContent: 'center' },
});
