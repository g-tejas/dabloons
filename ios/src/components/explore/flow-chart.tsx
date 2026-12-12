/* eslint-disable react-hooks/refs -- Gesture callbacks run after render; the ref holds the gesture's own state. */
import { Canvas, LinearGradient, Path, RoundedRect, Skia, vec } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, type TextStyle, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming } from 'react-native-reanimated';

import { AccountName } from '@/components/account-name';
import { AppColors } from '@/constants/theme';
import { mix, share, type SpendNode } from '@/lib/spend-tree';

import { haptics } from './haptics';
import { NodeName, percent, roundMoney } from './node-name';
import { HOLD_MS, MOVE } from './radial-chart';

type Kind = 'income' | 'hub' | 'spend' | 'saved' | 'draw' | 'back';
type FlowNode = { id: string; kind: Kind; value: number; color: string; col: number; account?: string; label?: string; node?: SpendNode; x: number; y0: number; y1: number };
type FlowLink = { id: string; from: FlowNode; to: FlowNode; value: number; s0: number; s1: number; t0: number; t1: number };

const NODE = 9;
const LABEL = 128;
const INCOME = '#8FB69B';

/**
 * Where the money went, as a Sankey. At the top: income by source flows into
 * the month's money in, and out to each category and to what was saved.
 * Drilled into a category: it splits into its children and theirs.
 */
function build(focus: SpendNode, sources: { account: string; amount: number }[], width: number, height: number) {
  const cols: FlowNode[][] = [];
  const links: { from: FlowNode; to: FlowNode; value: number }[] = [];
  const make = (props: Omit<FlowNode, 'x' | 'y0' | 'y1'>): FlowNode => ({ ...props, x: 0, y0: 0, y1: 0 });
  if (focus.kind === 'root') {
    const income = sources.reduce((sum, s) => sum + s.amount, 0);
    const back = Math.max(0, focus.weight - focus.amount);
    const saved = income - focus.amount;
    const left = sources.map((s, i) => make({ id: `in:${s.account}`, kind: 'income', value: s.amount, color: i ? mix(INCOME, '#141311', 0.25 * i) : INCOME, col: 0, account: s.account }));
    if (back > 0.5) left.push(make({ id: 'back', kind: 'back', value: back, color: '#7FA6C4', col: 0, label: 'Money back' }));
    if (saved < -0.5) left.push(make({ id: 'draw', kind: 'draw', value: -saved, color: AppColors.danger, col: 0, label: 'From savings' }));
    const total = left.reduce((sum, n) => sum + n.value, 0);
    const hub = make({ id: 'hub', kind: 'hub', value: total, color: AppColors.accent, col: 1, label: income > 0 ? 'Money in' : 'Spent' });
    const right = focus.children.map((node) => make({ id: node.id, kind: 'spend', value: node.weight, color: node.color, col: 2, node }));
    if (saved > 0.5) right.push(make({ id: 'saved', kind: 'saved', value: saved, color: INCOME, col: 2, label: 'Saved' }));
    cols.push(left, [hub], right);
    left.forEach((n) => links.push({ from: n, to: hub, value: n.value }));
    right.forEach((n) => links.push({ from: hub, to: n, value: n.value }));
  } else {
    const head = make({ id: focus.id, kind: 'spend', value: focus.weight, color: focus.color, col: 0, node: focus });
    const mid = focus.children.map((node) => make({ id: node.id, kind: 'spend', value: node.weight, color: node.color, col: 1, node }));
    const last = mid.flatMap((parent) =>
      parent.node!.children.map((node) => {
        const child = make({ id: node.id, kind: 'spend', value: node.weight, color: node.color, col: 2, node });
        links.push({ from: parent, to: child, value: node.weight });
        return child;
      }),
    );
    mid.forEach((n) => links.push({ from: head, to: n, value: n.value }));
    cols.push([head], mid);
    if (last.length) cols.push(last);
  }

  // Columns spread across, the last one's labels to its right; heights to scale, each column centred.
  const span = width - LABEL - NODE;
  cols.forEach((col, i) => col.forEach((n) => (n.x = cols.length > 1 ? (i / (cols.length - 1)) * span : 0)));
  const most = Math.max(...cols.map((col) => col.length));
  const gap = Math.max(1.5, Math.min(7, (height * 0.22) / Math.max(1, most - 1)));
  const scale = Math.min(...cols.map((col) => (height - gap * (col.length - 1)) / Math.max(1e-6, col.reduce((sum, n) => sum + n.value, 0))));
  for (const col of cols) {
    const heights = col.map((n) => Math.max(1.5, n.value * scale));
    let y = (height - heights.reduce((a, b) => a + b, 0) - gap * (col.length - 1)) / 2;
    col.forEach((n, i) => {
      n.y0 = y;
      n.y1 = y + heights[i];
      y = n.y1 + gap;
    });
  }

  // Ribbons leave each node in the order of their targets and arrive in the order of their sources.
  const placed: FlowLink[] = links.map((l) => ({ id: `${l.from.id}>${l.to.id}`, ...l, s0: 0, s1: 0, t0: 0, t1: 0 }));
  const stack = (side: 'from' | 'to') => {
    const groups = new Map<FlowNode, FlowLink[]>();
    for (const link of placed) groups.set(link[side], [...(groups.get(link[side]) ?? []), link]);
    for (const [node, list] of groups) {
      const other = side === 'from' ? 'to' : 'from';
      list.sort((a, b) => a[other].y0 - b[other].y0);
      const total = list.reduce((sum, l) => sum + l.value, 0) || 1;
      let at = node.y0;
      for (const link of list) {
        const h = ((node.y1 - node.y0) * link.value) / total;
        if (side === 'from') [link.s0, link.s1] = [at, at + h];
        else [link.t0, link.t1] = [at, at + h];
        at += h;
      }
    }
  };
  stack('from');
  stack('to');
  return { nodes: cols.flat(), links: placed, columns: cols.length };
}

function ribbon(x0: number, x1: number, s0: number, s1: number, t0: number, t1: number) {
  'worklet';
  const path = Skia.Path.Make();
  const m = (x0 + x1) / 2;
  path.moveTo(x0, s0);
  path.cubicTo(m, s0, m, t0, x1, t0);
  path.lineTo(x1, t1);
  path.cubicTo(m, t1, m, s1, x0, s1);
  path.close();
  return path;
}

/** Where a ribbon's band is at x: its top and bottom edge. */
function bandAt(link: FlowLink, x: number) {
  const x0 = link.from.x + NODE;
  const x1 = link.to.x;
  const m = (x0 + x1) / 2;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i += 1) {
    const s = (lo + hi) / 2;
    const at = (1 - s) ** 3 * x0 + 3 * (1 - s) ** 2 * s * m + 3 * (1 - s) * s * s * m + s ** 3 * x1;
    if (at < x) lo = s;
    else hi = s;
  }
  const s = (lo + hi) / 2;
  const ease = 3 * s * s - 2 * s * s * s;
  return [link.s0 + (link.t0 - link.s0) * ease, link.s1 + (link.t1 - link.s1) * ease];
}

export function FlowChart({
  focus,
  hover,
  sources,
  width,
  height,
  onHover,
  onFocus,
  onInteracting,
}: {
  focus: SpendNode;
  hover: SpendNode | null;
  sources: { account: string; amount: number }[];
  width: number;
  height: number;
  onHover: (node: SpendNode | null) => void;
  onFocus: (node: SpendNode) => void;
  onInteracting?: (active: boolean) => void;
}) {
  const chartHeight = height - 44;
  const { nodes, links } = useMemo(() => build(focus, sources, width, chartHeight), [focus, sources, width, chartHeight]);
  const [hot, setHot] = useState<string | null>(null);
  const hotId = hover && nodes.some((n) => n.id === hover.id) ? hover.id : hot;
  const live = useRef<string | null>(null);

  const pick = (x: number, y: number): string | null => {
    const node = nodes.find((n) => x >= n.x - 12 && x <= n.x + NODE + 12 && y >= n.y0 - 4 && y <= n.y1 + 4);
    if (node) return node.id;
    const link = links.find((l) => {
      if (x <= l.from.x + NODE || x >= l.to.x) return false;
      const [top, bottom] = bandAt(l, x);
      return y >= top - 2 && y <= bottom + 2;
    });
    return link?.id ?? null;
  };
  const shareOf = (id: string) => {
    const node = nodes.find((n) => n.id === id);
    const link = links.find((l) => l.id === id);
    const value = node?.value ?? link?.value ?? 0;
    const whole = nodes.find((n) => n.col === 0)?.value ?? 1;
    return value / Math.max(whole, 1e-6);
  };
  const choose = (id: string | null) => {
    setHot(id);
    const node = nodes.find((n) => n.id === id)?.node ?? links.find((l) => l.id === id)?.to.node ?? null;
    onHover(node && node !== focus ? node : null);
  };

  const pan = Gesture.Pan()
    .runOnJS(true)
    .maxPointers(1)
    .activateAfterLongPress(HOLD_MS)
    .onStart((event) => {
      live.current = hotId;
      onInteracting?.(true);
      const id = pick(event.x, event.y - 44);
      if (id && id !== live.current) {
        haptics.tick(shareOf(id));
        live.current = id;
        choose(id);
      } else haptics.grab();
    })
    .onUpdate((event) => {
      const id = pick(event.x, event.y - 44);
      if (id && id !== live.current) {
        haptics.tick(shareOf(id));
        live.current = id;
        choose(id);
      }
    })
    .onFinalize(() => onInteracting?.(false));

  const press = Gesture.Tap()
    .runOnJS(true)
    .onEnd((event, success) => {
      if (!success) return;
      const id = pick(event.x, event.y - 44);
      const node = nodes.find((n) => n.id === id);
      if (!id) {
        if (hotId) choose(null);
        return;
      }
      if (node?.node && node.node === focus && focus.parent) {
        haptics.back();
        setHot(null);
        onFocus(focus.parent);
      } else if (node?.node && node.node !== focus && node.node.children.length) {
        haptics.drill();
        setHot(null);
        onFocus(node.node);
      } else {
        haptics.tick(shareOf(id));
        choose(id === hotId ? null : id);
      }
    });

  const connected = (link: FlowLink) => !hotId || link.id === hotId || link.from.id === hotId || link.to.id === hotId;
  const lit = (node: FlowNode) => !hotId || node.id === hotId || links.some((l) => connected(l) && (l.from === node || l.to === node));

  return (
    <View style={{ height, width }}>
      <Readout focus={focus} hotId={hotId} links={links} nodes={nodes} />
      <GestureDetector gesture={Gesture.Exclusive(pan, press)}>
        <Animated.View entering={FadeIn.duration(260)} key={focus.id} style={{ height: chartHeight, width }}>
          <Canvas style={StyleSheet.absoluteFill}>
            {links.map((link) => (
              <Ribbon active={connected(link)} focused={!!hotId} key={link.id} link={link} />
            ))}
            {nodes.map((node) => (
              <Bar active={lit(node)} key={node.id} node={node} />
            ))}
          </Canvas>
          {nodes.map((node) => (
            <FlowLabel active={lit(node)} focus={focus} key={node.id} last={node.x >= width - LABEL - NODE - 1} node={node} width={width} />
          ))}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

/** The line above the chart: what is under the finger, else the month's story. */
function Readout({ focus, nodes, links, hotId }: { focus: SpendNode; nodes: FlowNode[]; links: FlowLink[]; hotId: string | null }) {
  const node = nodes.find((n) => n.id === hotId);
  const link = links.find((l) => l.id === hotId);
  const head = nodes.find((n) => n.col === 0 && n.kind === 'spend');
  const whole = focus.kind === 'root' ? (nodes.find((n) => n.kind === 'hub')?.value ?? 0) : (head?.value ?? 0);
  const saved = nodes.find((n) => n.kind === 'saved');
  const income = nodes.filter((n) => n.kind === 'income').reduce((sum, n) => sum + n.value, 0);
  return (
    <View style={styles.readout}>
      {link ? (
        <Text numberOfLines={1} style={styles.readoutText}>
          <Name node={link.from} focus={focus} /> <Text style={styles.dim}>→</Text> <Name node={link.to} focus={focus} />
          <Text style={styles.readoutValue}>  {roundMoney(link.value)}</Text>
          <Text style={styles.dim}>  {percent(link.value / Math.max(whole, 1e-6))}</Text>
        </Text>
      ) : node ? (
        <Text numberOfLines={1} style={styles.readoutText}>
          <Name node={node} focus={focus} />
          <Text style={styles.readoutValue}>  {roundMoney(node.value)}</Text>
          <Text style={styles.dim}>  {percent(node.value / Math.max(whole, 1e-6))} of {focus.kind === 'root' ? 'money in' : 'this'}</Text>
        </Text>
      ) : focus.kind === 'root' ? (
        <Text numberOfLines={1} style={styles.readoutText}>
          <Text style={styles.dim}>In </Text>
          {roundMoney(income)}
          <Text style={styles.dim}>  ·  spent </Text>
          {roundMoney(focus.amount)}
          {saved && income > 0 ? (
            <>
              <Text style={styles.dim}>  ·  saved </Text>
              <Text style={{ color: AppColors.positive }}>{percent(saved.value / income)}</Text>
            </>
          ) : null}
        </Text>
      ) : (
        <Text numberOfLines={1} style={styles.readoutText}>
          <NodeName color={AppColors.text} node={focus} style={styles.readoutText} />
          <Text style={styles.dim}>
            {'  '}
            {percent(share(focus))} of{' '}
          </Text>
          {focus.parent && focus.parent.kind !== 'root' ? (
            <NodeName color={AppColors.textTertiary} node={focus.parent} style={styles.dim} />
          ) : (
            <Text style={styles.dim}>all spending</Text>
          )}
        </Text>
      )}
    </View>
  );
}

function Name({ node, focus, style = styles.readoutText }: { node: FlowNode; focus: SpendNode; style?: TextStyle }) {
  if (node.node) return node.node === focus && focus.kind === 'root' ? <Text style={style}>Spent</Text> : <NodeName color={AppColors.text} node={node.node} style={style} />;
  if (node.account) return <AccountName account={node.account} color={AppColors.text} from="revenues" style={style} />;
  return <Text style={style}>{node.label}</Text>;
}

function Ribbon({ link, active, focused }: { link: FlowLink; active: boolean; focused: boolean }) {
  const s0 = useSharedValue(link.s0);
  const s1 = useSharedValue(link.s0);
  const t0 = useSharedValue(link.t0);
  const t1 = useSharedValue(link.t0);
  const opacity = useSharedValue(0.3);
  useEffect(() => {
    s0.value = withTiming(link.s0, MOVE);
    s1.value = withTiming(link.s1, MOVE);
    t0.value = withTiming(link.t0, MOVE);
    t1.value = withTiming(link.t1, MOVE);
  }, [link.s0, link.s1, link.t0, link.t1, s0, s1, t0, t1]);
  useEffect(() => {
    opacity.value = withTiming(!focused ? 0.42 : active ? 0.8 : 0.07, { duration: 180 });
  }, [active, focused, opacity]);
  const x0 = link.from.x + NODE;
  const x1 = link.to.x;
  const color = link.to.kind === 'hub' ? link.from.color : link.to.color;
  const path = useDerivedValue(() => ribbon(x0, x1, s0.value, s1.value, t0.value, t1.value));
  return (
    <Path opacity={opacity} path={path}>
      <LinearGradient colors={[mix(color, '#141311', 0.25), color]} end={vec(x1, 0)} start={vec(x0, 0)} />
    </Path>
  );
}

function Bar({ node, active }: { node: FlowNode; active: boolean }) {
  const y0 = useSharedValue((node.y0 + node.y1) / 2);
  const y1 = useSharedValue((node.y0 + node.y1) / 2);
  const opacity = useSharedValue(1);
  useEffect(() => {
    y0.value = withTiming(node.y0, MOVE);
    y1.value = withTiming(node.y1, MOVE);
  }, [node.y0, node.y1, y0, y1]);
  useEffect(() => {
    opacity.value = withTiming(active ? 1 : 0.3, { duration: 180 });
  }, [active, opacity]);
  const x = node.x;
  const rect = useDerivedValue(() => Skia.RRectXY(Skia.XYWHRect(x, y0.value, NODE, Math.max(1.5, y1.value - y0.value)), 2.5, 2.5));
  return <RoundedRect color={node.color} opacity={opacity} rect={rect} />;
}

function FlowLabel({ node, focus, last, width, active }: { node: FlowNode; focus: SpendNode; last: boolean; width: number; active: boolean }) {
  const middle = useSharedValue((node.y0 + node.y1) / 2);
  useEffect(() => {
    middle.value = withTiming((node.y0 + node.y1) / 2, MOVE);
  }, [node.y0, node.y1, middle]);
  const height = node.y1 - node.y0;
  const lines = height >= 24 ? 2 : height >= 11 ? 1 : 0;
  const style = useAnimatedStyle(() => ({ top: middle.value - (lines === 2 ? 16 : 8) }));
  if (!lines) return null;
  const left = node.x + NODE + 6;
  return (
    <Animated.View pointerEvents="none" style={[styles.label, { left, opacity: active ? 1 : 0.35, width: last ? width - left : 96 }, style]}>
      <Text numberOfLines={1} style={[styles.labelName, !last && styles.onRibbon]}>
        <Name focus={focus} node={node} style={styles.labelName} />
        {lines === 1 && !last ? <Text style={styles.labelValue}>  {roundMoney(node.value)}</Text> : null}
      </Text>
      {lines === 2 ? <Text style={[styles.labelValue, !last && styles.onRibbon]}>{roundMoney(node.value)}</Text> : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  readout: { height: 44, justifyContent: 'center', paddingHorizontal: 2 },
  readoutText: { color: AppColors.text, fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '600' },
  readoutValue: { color: AppColors.text, fontWeight: '700' },
  dim: { color: AppColors.textTertiary, fontWeight: '500' },
  label: { position: 'absolute' },
  labelName: { color: AppColors.text, fontSize: 12, fontWeight: '600' },
  labelValue: { color: AppColors.textSecondary, fontSize: 11, fontVariant: ['tabular-nums'], fontWeight: '500' },
  onRibbon: { textShadowColor: 'rgba(0,0,0,0.85)', textShadowOffset: { height: 0, width: 0 }, textShadowRadius: 4 },
});
