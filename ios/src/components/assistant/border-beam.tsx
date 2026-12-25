import {
  BlurStyle,
  Canvas,
  createPicture,
  PaintStyle,
  Picture,
  Skia,
  StrokeCap,
  TileMode,
  type SkPicture,
} from '@shopify/react-native-skia';
import { useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import {
  AccessibilityInfo,
  AppState,
  type AppStateStatus,
  type LayoutChangeEvent,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

type BorderBeamProps = PropsWithChildren<{
  active?: boolean;
  borderRadius?: number;
  colorVariant?: 'colorful';
  duration?: number;
  size?: 'line';
  strength?: number;
  style?: StyleProp<ViewStyle>;
}>;

const COLORFUL_STOPS = [
  'rgba(255, 50, 100, 0)',
  'rgb(255, 50, 100)',
  'rgb(40, 140, 255)',
  'rgb(50, 200, 80)',
  'rgb(30, 185, 170)',
  'rgb(100, 70, 255)',
  'rgb(240, 50, 180)',
  'rgba(255, 50, 100, 0)',
];
const STOP_POSITIONS = [0, 0.13, 0.29, 0.45, 0.58, 0.73, 0.88, 1];
const FRAME_INTERVAL = 1000 / 30 - 2;
const START_PHASE = 0.22;

/**
 * Native renderer for border-beam's rotate-family `line` preset.
 *
 * The published package targets DOM/CSS. This keeps its colorful palette,
 * 3.1-second travel, edge fade, breathing width, and layered bloom on iOS.
 */
export function BorderBeam({
  active = true,
  borderRadius = 22,
  children,
  colorVariant = 'colorful',
  duration = 3.1,
  size = 'line',
  strength = 1,
  style,
}: BorderBeamProps) {
  const reducedMotion = useReducedMotion();
  const appActive = useAppActive();
  const [layout, setLayout] = useState({ height: 0, width: 0 });
  const [picture, setPicture] = useState<SkPicture | null>(null);
  const animationStart = useRef(nowMilliseconds());
  const lastFrame = useRef(0);
  const wasActive = useRef(false);
  const colors = useMemo(() => COLORFUL_STOPS.map((color) => Skia.Color(color)), []);
  const paints = useMemo(() => {
    const bloom = Skia.Paint();
    const glow = Skia.Paint();
    const stroke = Skia.Paint();

    for (const paint of [bloom, glow, stroke]) {
      paint.setAntiAlias(true);
      paint.setDither(true);
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeCap(StrokeCap.Round);
    }
    bloom.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 8, true));
    glow.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 3, true));
    return { bloom, glow, stroke };
  }, []);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { height, width } = event.nativeEvent.layout;
    setLayout((current) =>
      current.height === height && current.width === width ? current : { height, width },
    );
  }, []);

  useEffect(() => {
    const { height, width } = layout;
    if (!height || !width || colorVariant !== 'colorful' || size !== 'line') return;
    if (!active) {
      wasActive.current = false;
      return;
    }
    if (!wasActive.current) {
      animationStart.current = nowMilliseconds();
      wasActive.current = true;
    }

    const record = (elapsed: number) => {
      const progress = reducedMotion
        ? 0.5
        : (START_PHASE + elapsed / Math.max(0.1, duration * 1000)) % 1;
      const centerX = width * (0.06 + progress * 0.88);
      const widthScale = 0.5 + Math.sin(Math.PI * progress) ** 1.35;
      const breathe = 0.8 + 0.5 * ((1 - Math.cos(progress * Math.PI * 4)) / 2);
      const edgeOpacity = reducedMotion ? 1 : edgeFade(progress);
      const alpha = Math.min(1, Math.max(0, strength)) * edgeOpacity;
      const beamWidth = Math.min(width * 0.72, 104 * widthScale);
      const left = Math.max(1, centerX - beamWidth / 2);
      const right = Math.min(width - 1, centerX + beamWidth / 2);
      const y = height - 1.2;
      const shader = Skia.Shader.MakeLinearGradient(
        { x: centerX - beamWidth / 2, y },
        { x: centerX + beamWidth / 2, y },
        colors,
        STOP_POSITIONS,
        TileMode.Clamp,
      );

      const { bloom, glow, stroke } = paints;
      bloom.setShader(shader);
      bloom.setStrokeWidth(9 * breathe);
      bloom.setAlphaf(alpha * 0.42);
      glow.setShader(shader);
      glow.setStrokeWidth(4 * breathe);
      glow.setAlphaf(alpha * 0.64);
      stroke.setShader(shader);
      stroke.setStrokeWidth(1.45);
      stroke.setAlphaf(alpha);

      setPicture(
        createPicture((canvas) => {
          canvas.drawLine(left, y, right, y, bloom);
          canvas.drawLine(left, y, right, y, glow);
          canvas.drawLine(left, y, right, y, stroke);
        }, Skia.XYWHRect(0, 0, width, height)),
      );
    };

    record(reducedMotion ? duration * 500 : nowMilliseconds() - animationStart.current);
    if (reducedMotion || !appActive) return;

    let frameRequest = 0;
    let running = true;
    const animate = (timestamp: number) => {
      if (timestamp - lastFrame.current >= FRAME_INTERVAL) {
        lastFrame.current = timestamp;
        record(nowMilliseconds() - animationStart.current);
      }
      if (running) frameRequest = requestAnimationFrame(animate);
    };
    frameRequest = requestAnimationFrame(animate);
    return () => {
      running = false;
      cancelAnimationFrame(frameRequest);
    };
  }, [active, appActive, colors, colorVariant, duration, layout, paints, reducedMotion, size, strength]);

  return (
    <View onLayout={onLayout} style={[styles.container, { borderRadius }, style]}>
      {children}
      {active && picture ? (
        <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Picture picture={picture} />
        </Canvas>
      ) : null}
    </View>
  );
}

function edgeFade(progress: number) {
  if (progress <= 0.125 || progress >= 0.875) return 0;
  if (progress < 0.325) return smoothstep((progress - 0.125) / 0.2);
  if (progress > 0.675) return smoothstep((0.875 - progress) / 0.2);
  return 1;
}

function smoothstep(value: number) {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped * clamped * (3 - 2 * clamped);
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setReduced(value);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return reduced;
}

function useAppActive() {
  const isActive = (state: AppStateStatus) => state !== 'background';
  const [active, setActive] = useState(isActive(AppState.currentState));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setActive(isActive(state)));
    return () => subscription.remove();
  }, []);

  return active;
}

function nowMilliseconds() {
  return typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now();
}

const styles = StyleSheet.create({
  container: { overflow: 'hidden', position: 'relative' },
});
