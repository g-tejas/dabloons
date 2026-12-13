/* eslint-disable react-hooks/refs -- Gesture callbacks run after render; the ref holds the gesture's own state. */
/* eslint-disable react-hooks/immutability -- Reanimated shared values are intentionally mutated by the pinch. */
import { Canvas, RoundedRect, Skia } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, type SharedValue, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming } from 'react-native-reanimated';

import { Numerals } from '@/constants/theme';
import { ink, share, type SpendNode } from '@/lib/spend-tree';

import { haptics } from './haptics';
import { Delta, NodeName, percent, useAmounts } from './node-name';

/** How every zoom moves. */
const MOVE = { duration: 560, easing: Easing.bezier(0.22, 1, 0.36, 1) };
/** How long a touch is held before sliding reads the tiles. */
const HOLD_MS = 200;

type Box = { x: number; y: number; w: number; h: number };
type Zoom = { x: SharedValue<number>; y: SharedValue<number>; w: SharedValue<number>; h: SharedValue<number>; d: SharedValue<number> };

/** Squarified treemap of `values` (largest first) in a rectangle. */
function squarify(values: number[], box: Box): Box[] {
  const total = values.reduce((sum, v) => sum + v, 0);
  const out: Box[] = [];
  if (!total) return values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
  const areas = values.map((v) => (v / total) * box.w * box.h);
  let { x, y, w, h } = box;
  const worst = (row: number[], side: number) => {
    const sum = row.reduce((a, b) => a + b, 0);
    return Math.max(...row.map((a) => Math.max((side * side * a) / (sum * sum), (sum * sum) / (side * side * a))));
  };
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    const row = [areas[i]];
    let j = i + 1;
    while (j < areas.length && worst([...row, areas[j]], side) <= worst(row, side)) row.push(areas[j++]);
    const sum = row.reduce((a, b) => a + b, 0);
    if (w >= h) {
      const strip = sum / h;
      let at = y;
      for (const area of row) {
        out.push({ x, y: at, w: strip, h: area / strip });
        at += area / strip;
      }
      x += strip;
      w -= strip;
    } else {
      const strip = sum / w;
      let at = x;
      for (const area of row) {
        out.push({ x: at, y, w: area / strip, h: strip });
        at += area / strip;
      }
      y += strip;
      h -= strip;
    }
    i = j;
  }
  return out;
}

/**
 * Every node's box in the root's unit square. Each node's children are laid
 * out for the screen's aspect and then squeezed into its box, so they come out
 * well-proportioned when it is zoomed to fill the screen.
 */
function layout(root: SpendNode, aspect: number) {
  const boxes = new Map<string, Box>();
  const place = (node: SpendNode, box: Box) => {
    boxes.set(node.id, box);
    const tiles = squarify(
      node.children.map((child) => child.weight),
      { x: 0, y: 0, w: aspect, h: 1 },
    );
    node.children.forEach((child, i) => {
      const t = tiles[i];
      place(child, { x: box.x + (t.x / aspect) * box.w, y: box.y + t.y * box.h, w: (t.w / aspect) * box.w, h: t.h * box.h });
    });
  };
  place(root, { x: 0, y: 0, w: 1, h: 1 });
  return boxes;
}

/**
 * Spending as nested rectangles: the focus's children as solid tiles. Tap a
 * tile (or pinch out on it) to zoom in; pinch in to come back out, following
 * the fingers. Touch and hold, then
 * slide, to read the tiles with a tick each.
 */
export function Treemap({
  tree,
  focus,
  hover,
  width,
  height,
  previous,
  compare,
  scale = 1,
  onHover,
  onFocus,
  onInteracting,
}: {
  tree: SpendNode;
  focus: SpendNode;
  hover: SpendNode | null;
  width: number;
  height: number;
  previous?: Map<string, SpendNode>;
  compare?: boolean;
  /** What the labels' amounts are multiplied by: 1 / months for a monthly average. */
  scale?: number;
  onHover: (node: SpendNode | null) => void;
  onFocus: (node: SpendNode) => void;
  onInteracting?: (active: boolean) => void;
}) {
  const boxes = useMemo(() => layout(tree, width / height), [tree, width, height]);
  const home = boxes.get(focus.id) ?? { x: 0, y: 0, w: 1, h: 1 };
  const zoom: Zoom = {
    x: useSharedValue(home.x),
    y: useSharedValue(home.y),
    w: useSharedValue(home.w),
    h: useSharedValue(home.h),
    d: useSharedValue(focus.depth),
  };
  const zoomTo = (box: Box, depth: number) => {
    zoom.x.value = withTiming(box.x, MOVE);
    zoom.y.value = withTiming(box.y, MOVE);
    zoom.w.value = withTiming(box.w, MOVE);
    zoom.h.value = withTiming(box.h, MOVE);
    zoom.d.value = withTiming(depth, MOVE);
  };
  useEffect(() => {
    zoomTo(home, focus.depth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home.x, home.y, home.w, home.h, focus.depth]);

  const tiles = useMemo(() => {
    const scope = focus.parent?.parent ?? focus.parent ?? focus;
    const list: SpendNode[] = [];
    const walk = (node: SpendNode) => {
      if (node.depth > focus.depth + 3) return;
      if (node.depth >= Math.max(1, focus.depth)) list.push(node);
      node.children.forEach(walk);
    };
    walk(scope);
    return list;
  }, [focus]);

  /** The focus's child under a point, at rest. */
  const hit = (x: number, y: number) =>
    focus.children.find((child) => {
      const b = boxes.get(child.id);
      if (!b) return false;
      const left = ((b.x - home.x) / home.w) * width;
      const top = ((b.y - home.y) / home.h) * height;
      return x >= left && x < left + (b.w / home.w) * width && y >= top && y < top + (b.h / home.h) * height;
    }) ?? null;

  const live = useRef<{ hover: SpendNode | null; target: SpendNode | null; progress: number }>({ hover: null, target: null, progress: 0 });

  const pan = Gesture.Pan()
    .runOnJS(true)
    .maxPointers(1)
    .activateAfterLongPress(HOLD_MS)
    .onStart((event) => {
      live.current.hover = hover;
      onInteracting?.(true);
      const node = hit(event.x, event.y);
      if (node && node !== hover) {
        haptics.tick(share(node));
        live.current.hover = node;
        onHover(node);
      } else haptics.grab();
    })
    .onUpdate((event) => {
      const node = hit(event.x, event.y);
      if (node && node !== live.current.hover) {
        haptics.tick(share(node));
        live.current.hover = node;
        onHover(node);
      }
    })
    .onFinalize(() => onInteracting?.(false));

  const press = Gesture.Tap()
    .runOnJS(true)
    .onEnd((event, success) => {
      if (!success) return;
      const node = hit(event.x, event.y);
      if (!node) return;
      if (node.children.length) {
        haptics.drill();
        onFocus(node);
      } else if (node === hover) {
        haptics.limit();
      } else {
        haptics.tick(share(node));
        onHover(node);
      }
    });

  // Pinch follows the fingers: out zooms into the tile under them, in zooms out to the parent.
  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onStart((event) => {
      live.current.target = null;
      live.current.progress = 0;
      const under = hit(event.focalX, event.focalY);
      live.current.hover = under?.children.length ? under : null;
      onInteracting?.(true);
    })
    .onUpdate((event) => {
      const s = live.current;
      const target = event.scale >= 1 ? s.hover : focus.parent;
      if (!target) return;
      const box = boxes.get(target.id);
      if (!box) return;
      const progress = Math.min(1, event.scale >= 1 ? (event.scale - 1) / 1.3 : (1 - event.scale) / 0.45);
      if ((progress > 0.35) !== (s.progress > 0.35)) haptics.select();
      s.target = target;
      s.progress = progress;
      zoom.x.value = home.x + (box.x - home.x) * progress;
      zoom.y.value = home.y + (box.y - home.y) * progress;
      zoom.w.value = home.w + (box.w - home.w) * progress;
      zoom.h.value = home.h + (box.h - home.h) * progress;
      zoom.d.value = focus.depth + (target.depth - focus.depth) * progress;
    })
    .onEnd(() => {
      const { target, progress } = live.current;
      if (target && progress > 0.35) {
        if (target.depth > focus.depth) haptics.drill();
        else haptics.back();
        onFocus(target);
      } else {
        zoomTo(home, focus.depth);
      }
    })
    .onFinalize(() => onInteracting?.(false));

  const gesture = Gesture.Simultaneous(pinch, Gesture.Exclusive(pan, press));

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityHint="Tap a tile to open it. Pinch in to go back."
        accessibilityLabel={`${focus.kind === 'root' ? 'All spending' : focus.label}: ${focus.children.map((c) => `${c.label} ${Math.round(share(c) * 100)} percent`).join(', ')}`}
        accessible
        style={[styles.box, { height, width }]}>
        <Canvas style={StyleSheet.absoluteFill}>
          {tiles.map((node) => (
            <Tile box={boxes.get(node.id)!} height={height} hovered={node === hover} key={node.id} node={node} width={width} zoom={zoom} dimmed={!!hover && node.parent === focus && node !== hover} />
          ))}
        </Canvas>
        {focus.children.map((node) => (
          <TileLabel
            box={boxes.get(node.id)!}
            compare={!!compare}
            dimmed={!!hover && node !== hover}
            height={height}
            key={node.id}
            node={node}
            previous={previous?.get(node.id)?.amount}
            scale={scale}
            width={width}
            zoom={zoom}
          />
        ))}
      </View>
    </GestureDetector>
  );
}

/** A box in the screen's coordinates, through the zoom. */
function onScreen(box: { x: number; y: number; w: number; h: number }, zoom: Zoom, width: number, height: number) {
  'worklet';
  return {
    x: ((box.x - zoom.x.value) / zoom.w.value) * width,
    y: ((box.y - zoom.y.value) / zoom.h.value) * height,
    w: (box.w / zoom.w.value) * width,
    h: (box.h / zoom.h.value) * height,
  };
}

function useBox(box: Box) {
  const x = useSharedValue(box.x);
  const y = useSharedValue(box.y);
  const w = useSharedValue(box.w);
  const h = useSharedValue(box.h);
  useEffect(() => {
    x.value = withTiming(box.x, MOVE);
    y.value = withTiming(box.y, MOVE);
    w.value = withTiming(box.w, MOVE);
    h.value = withTiming(box.h, MOVE);
  }, [box.x, box.y, box.w, box.h, x, y, w, h]);
  return { x, y, w, h };
}

function Tile({ node, box, zoom, width, height, hovered, dimmed }: { node: SpendNode; box: Box; zoom: Zoom; width: number; height: number; hovered: boolean; dimmed: boolean }) {
  const b = useBox(box);
  const dim = useSharedValue(1);
  const lit = useSharedValue(0);
  useEffect(() => {
    dim.value = withTiming(dimmed ? 0.35 : 1, { duration: 180 });
    lit.value = withTiming(hovered ? 1 : 0, { duration: 160 });
  }, [dimmed, hovered, dim, lit]);
  const depth = node.depth;
  const rect = useDerivedValue(() => {
    const s = onScreen({ x: b.x.value, y: b.y.value, w: b.w.value, h: b.h.value }, zoom, width, height);
    const d = depth - zoom.d.value;
    const inset = d < 1.5 ? 2 : 1;
    const radius = Math.max(2, Math.min(12 - 7 * Math.max(0, d - 1), s.w / 2 - inset, s.h / 2 - inset));
    return Skia.RRectXY(Skia.XYWHRect(s.x + inset, s.y + inset, Math.max(0, s.w - 2 * inset), Math.max(0, s.h - 2 * inset)), radius, radius);
  });
  const fill = useDerivedValue(() => Math.max(0, 1 - Math.abs(depth - zoom.d.value - 1)) * dim.value);
  const ring = useDerivedValue(() => lit.value * Math.max(0, 1 - Math.abs(depth - zoom.d.value - 1)));
  return (
    <>
      <RoundedRect color={node.color} opacity={fill} rect={rect} />
      <RoundedRect color="#F5F1EA" opacity={ring} rect={rect} strokeWidth={2.5} style="stroke" />
    </>
  );
}

function TileLabel({
  node,
  box,
  zoom,
  width,
  height,
  dimmed,
  compare,
  previous,
  scale,
}: {
  node: SpendNode;
  box: Box;
  zoom: Zoom;
  width: number;
  height: number;
  dimmed: boolean;
  compare: boolean;
  previous: number | undefined;
  scale: number;
}) {
  const b = useBox(box);
  const amounts = useAmounts();
  const depth = node.depth;
  const frame = useAnimatedStyle(() => {
    const s = onScreen({ x: b.x.value, y: b.y.value, w: b.w.value, h: b.h.value }, zoom, width, height);
    const level = Math.max(0, 1 - Math.abs(depth - zoom.d.value - 1));
    return {
      left: s.x + 10,
      opacity: (s.w > 64 && s.h > 34 ? level : 0) * (dimmed ? 0.45 : 1),
      top: s.y + 8,
      width: Math.max(0, s.w - 20),
    };
  });
  const detail = useAnimatedStyle(() => {
    const s = onScreen({ x: b.x.value, y: b.y.value, w: b.w.value, h: b.h.value }, zoom, width, height);
    return { opacity: s.h > 56 ? 1 : 0 };
  });
  const color = ink(node.color);
  return (
    <Animated.View pointerEvents="none" style={[styles.label, frame]}>
      <NodeName color={color} faint={color} node={node} style={styles.labelName} />
      <Animated.View style={[styles.labelDetail, detail]}>
        <Text numberOfLines={1} style={[styles.labelAmount, { color }]}>
          {amounts.round(node.amount * scale)} <Text style={styles.labelShare}>{percent(share(node))}</Text>
        </Text>
        {compare ? <Delta before={previous} now={node.amount} style={[styles.labelDelta, { color }]} /> : null}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: 'center', overflow: 'hidden' },
  label: { position: 'absolute' },
  labelName: { fontSize: 13, fontWeight: '700' },
  labelDetail: { marginTop: 1 },
  labelAmount: { fontSize: 12, ...Numerals, fontWeight: '600' },
  labelShare: { fontWeight: '500', opacity: 0.7 },
  labelDelta: { marginTop: 2 },
});
