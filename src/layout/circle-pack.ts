export interface BubblePackInput {
  id: string;
  value: number;
  label?: string;
  group?: string;
  isFocal?: boolean;
}

export interface BubblePackNode {
  id: string;
  value: number;
  label?: string;
  group?: string;
  isFocal: boolean;
  x: number;
  y: number;
  r: number;
}

export interface PackBubblesOptions {
  cx: number;
  cy: number;
  width: number;
  height: number;
  minPad?: number;
  maxRadius?: number;
  minRadius?: number;
  iterations?: number;
  padding?: number;
}

export interface PackBubblesResult {
  nodes: BubblePackNode[];
  scaleFactor: number;
  overlaps: number;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function countOverlaps(nodes: readonly BubblePackNode[], minPad: number): number {
  let count = 0;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist + 0.01 < a.r + b.r + minPad) {
        count++;
      }
    }
  }
  return count;
}

function clampNode(
  node: BubblePackNode,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  const loX = minX + node.r;
  const hiX = maxX - node.r;
  const loY = minY + node.r;
  const hiY = maxY - node.r;
  node.x = loX <= hiX ? Math.max(loX, Math.min(hiX, node.x)) : (minX + maxX) / 2;
  node.y = loY <= hiY ? Math.max(loY, Math.min(hiY, node.y)) : (minY + maxY) / 2;
}

/**
 * Deterministic focal-bubble circle packer:
 * 1. Radius strictly proportional to `Math.sqrt(value)`.
 * 2. Focal node pinned at `(cx, cy)`.
 * 3. Satellites sorted descending by radius and seeded on a golden-angle spiral.
 * 4. 60 deterministic collision relaxation passes (`minPad` default 6px).
 * 5. Hard viewport clamp; if clamping causes any overlap, iteratively scales
 *    satellite radii by `0.90` until strictly zero overlaps remain.
 */
export function packFocalBubbles(
  inputs: readonly BubblePackInput[],
  opts: PackBubblesOptions,
): PackBubblesResult {
  if (inputs.length === 0) {
    return { nodes: [], scaleFactor: 1, overlaps: 0 };
  }

  const minPad = opts.minPad ?? 6;
  const iterations = opts.iterations ?? 60;
  const edgePad = opts.padding ?? 8;
  const halfW = Math.max(10, opts.width / 2 - edgePad);
  const halfH = Math.max(10, opts.height / 2 - edgePad);
  const minX = opts.cx - halfW;
  const maxX = opts.cx + halfW;
  const minY = opts.cy - halfH;
  const maxY = opts.cy + halfH;

  // Choose focal node: explicit isFocal, else largest value (deterministic id tie-break)
  let maxVal = 0;
  let focalIdx = 0;
  let hasExplicitFocal = false;
  for (let i = 0; i < inputs.length; i++) {
    const it = inputs[i]!;
    if (it.value > maxVal) maxVal = it.value;
    if (it.isFocal && !hasExplicitFocal) {
      focalIdx = i;
      hasExplicitFocal = true;
    }
  }
  if (!hasExplicitFocal) {
    let bestVal = -Infinity;
    let bestId = "";
    for (let i = 0; i < inputs.length; i++) {
      const it = inputs[i]!;
      if (it.value > bestVal || (it.value === bestVal && it.id < bestId)) {
        bestVal = it.value;
        bestId = it.id;
        focalIdx = i;
      }
    }
  }

  const safeMaxVal = Math.max(maxVal, 1e-9);
  const minDim = Math.min(halfW, halfH);
  const baseMaxR = opts.maxRadius ?? Math.max(18, minDim * (inputs.length === 1 ? 0.65 : 0.42));
  const baseMinR = opts.minRadius ?? 6;

  // Area-proportional radii strictly via Math.sqrt(value / maxVal)
  const rawNodes = inputs.map((it, i) => {
    const ratio = Math.sqrt(Math.max(0, it.value) / safeMaxVal);
    const r = Math.max(baseMinR, Math.min(baseMaxR, ratio * baseMaxR));
    return {
      id: it.id,
      value: it.value,
      label: it.label,
      group: it.group,
      isFocal: i === focalIdx,
      baseR: r,
    };
  });

  const focalRaw = rawNodes.find((n) => n.isFocal)!;
  const satellitesRaw = rawNodes
    .filter((n) => !n.isFocal)
    .sort((a, b) => {
      if (b.baseR !== a.baseR) return b.baseR - a.baseR;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  // Single bubble case
  if (satellitesRaw.length === 0) {
    const r = Math.min(focalRaw.baseR, halfW, halfH);
    return {
      nodes: [
        {
          id: focalRaw.id,
          value: focalRaw.value,
          label: focalRaw.label,
          group: focalRaw.group,
          isFocal: true,
          x: opts.cx,
          y: opts.cy,
          r,
        },
      ],
      scaleFactor: r / Math.max(focalRaw.baseR, 1e-9),
      overlaps: 0,
    };
  }

  let scaleFactor = 1;
  let finalNodes: BubblePackNode[] = [];
  let finalOverlaps = 0;

  for (let attempt = 0; attempt < 24; attempt++) {
    const focalScale = attempt < 4 ? Math.max(0.55, scaleFactor) : scaleFactor;
    const focalR = Math.min(Math.max(4, focalRaw.baseR * focalScale), halfW, halfH);
    const nodes: BubblePackNode[] = [
      {
        id: focalRaw.id,
        value: focalRaw.value,
        label: focalRaw.label,
        group: focalRaw.group,
        isFocal: true,
        x: opts.cx,
        y: opts.cy,
        r: focalR,
      },
    ];

    // Golden-angle spiral initialization for satellites
    for (let i = 0; i < satellitesRaw.length; i++) {
      const s = satellitesRaw[i]!;
      const r = Math.max(2, s.baseR * scaleFactor);
      const angle = i * GOLDEN_ANGLE;
      const dist = focalR + r + minPad + Math.sqrt(i + 1) * (minPad * 1.4 + r * 0.35);
      nodes.push({
        id: s.id,
        value: s.value,
        label: s.label,
        group: s.group,
        isFocal: false,
        x: opts.cx + Math.cos(angle) * dist,
        y: opts.cy + Math.sin(angle) * dist,
        r,
      });
    }

    // Deterministic relaxation passes with annealed attraction followed by pure separation
    const attractEnd = Math.floor(iterations * 0.65);
    const totalPasses = iterations + 24;
    for (let iter = 0; iter < totalPasses; iter++) {
      if (iter < attractEnd) {
        const pull = 0.04 * (1 - iter / attractEnd);
        for (let i = 1; i < nodes.length; i++) {
          const node = nodes[i]!;
          node.x += (opts.cx - node.x) * pull;
          node.y += (opts.cy - node.y) * pull;
        }
      }

      // Pairwise satellite separation first
      for (let i = 1; i < nodes.length; i++) {
        const a = nodes[i]!;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j]!;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          const minDist = a.r + b.r + minPad + 0.02;
          if (dist < minDist) {
            if (dist < 1e-4) {
              const fallbackAngle = (i * 7 + j) * GOLDEN_ANGLE;
              dx = Math.cos(fallbackAngle);
              dy = Math.sin(fallbackAngle);
              dist = 1;
            }
            const push = (minDist - dist) * 0.55;
            const nx = dx / dist;
            const ny = dy / dist;
            a.x -= nx * push;
            a.y -= ny * push;
            b.x += nx * push;
            b.y += ny * push;
          }
        }
      }

      // Enforce focal clearance last so satellites never encroach on the pinned center
      const focal = nodes[0]!;
      for (let i = 1; i < nodes.length; i++) {
        const b = nodes[i]!;
        let dx = b.x - focal.x;
        let dy = b.y - focal.y;
        let dist = Math.hypot(dx, dy);
        const minDist = focal.r + b.r + minPad + 0.02;
        if (dist < minDist) {
          if (dist < 1e-4) {
            const fallbackAngle = i * GOLDEN_ANGLE;
            dx = Math.cos(fallbackAngle);
            dy = Math.sin(fallbackAngle);
            dist = 1;
          }
          const nx = dx / dist;
          const ny = dy / dist;
          b.x = focal.x + nx * minDist;
          b.y = focal.y + ny * minDist;
        }
      }

      // Hard-clamp satellites inside viewport bounds
      for (let i = 1; i < nodes.length; i++) {
        clampNode(nodes[i]!, minX, maxX, minY, maxY);
      }
      focal.x = opts.cx;
      focal.y = opts.cy;
    }

    const overlaps = countOverlaps(nodes, minPad);
    finalNodes = nodes;
    finalOverlaps = overlaps;
    if (overlaps === 0) {
      break;
    }

    // Iteratively scale radii by 0.90 until zero overlaps
    scaleFactor *= 0.9;
  }

  return {
    nodes: finalNodes,
    scaleFactor,
    overlaps: finalOverlaps,
  };
}
