import { useMemo, useState } from 'react';

import { indexTree, pathTo, type SpendNode } from '@/lib/spend-tree';

/**
 * Where the charts are: the node drilled into (focus) and the one under the
 * finger or picked (hover). Both are kept by id, so they survive a new period:
 * a focus missing there falls back to its nearest ancestor that exists.
 */
export function useDrill(tree: SpendNode | null, initial?: { focus?: string; hover?: string }) {
  const [trail, setTrail] = useState<string[]>(initial?.focus ? [initial.focus] : []);
  const [hoverId, setHoverId] = useState<string | null>(initial?.hover ?? null);
  const index = useMemo(() => (tree ? indexTree(tree) : new Map<string, SpendNode>()), [tree]);

  let focus = tree;
  for (let i = trail.length - 1; i >= 0; i -= 1) {
    const found = index.get(trail[i]);
    if (found) {
      focus = found;
      break;
    }
  }
  const candidate = hoverId ? index.get(hoverId) : undefined;
  const hover = candidate && focus && candidate !== focus && pathTo(candidate).includes(focus) ? candidate : null;

  return {
    index,
    focus,
    hover,
    /** Drill into a node (or come back out to an ancestor). */
    setFocus(node: SpendNode) {
      setTrail(pathTo(node).map((n) => n.id));
      setHoverId(null);
    },
    setHover(node: SpendNode | null) {
      setHoverId(node?.id ?? null);
    },
  };
}

export type Drill = ReturnType<typeof useDrill>;
