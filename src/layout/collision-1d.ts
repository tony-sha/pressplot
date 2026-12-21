import type { Label1DInput, Label1DPlaced } from "../types/index.js";

export interface Solve1DOptions {
  yMin: number;
  yMax: number;
  minGap?: number;
  defaultWidth?: number;
}

export interface Solve1DResult {
  placed: Label1DPlaced[];
  fits: boolean;
  requiredHeight: number;
  availableHeight: number;
}

interface PavBlock {
  start: number;
  end: number;
  sumZ: number;
  count: number;
  value: number;
}

/**
 * Computes whether a set of 1D labels can fit vertically inside `[yMin, yMax]`.
 */
export function labels1DFit(
  heights: readonly number[],
  yMin: number,
  yMax: number,
  minGap = 4,
): { fits: boolean; requiredHeight: number; availableHeight: number } {
  const availableHeight = Math.max(0, yMax - yMin);
  if (heights.length === 0) {
    return { fits: true, requiredHeight: 0, availableHeight };
  }
  let requiredHeight = 0;
  for (let i = 0; i < heights.length; i++) {
    requiredHeight += Math.max(1, heights[i]!);
  }
  requiredHeight += Math.max(0, heights.length - 1) * minGap;
  return {
    fits: requiredHeight <= availableHeight + 1e-6,
    requiredHeight,
    availableHeight,
  };
}

/**
 * Exact O(n) cumulative-offset Pool-Adjacent-Violators (PAV) 1D label solver.
 *
 * Guarantees strict monotonicity (zero leader crossings):
 *   `resolved[i].bottom + minGap <= resolved[i + 1].top`
 * whenever total required height fits inside `[yMin, yMax]`, and applies a
 * single deterministic forward/backward clamp pass to `[yMin, yMax]`.
 */
export function solveLabels1D(
  inputs: readonly Label1DInput[],
  opts: Solve1DOptions,
): Solve1DResult {
  const minGap = opts.minGap ?? 4;
  const yMin = Math.min(opts.yMin, opts.yMax);
  const yMax = Math.max(opts.yMin, opts.yMax);
  const availableHeight = Math.max(0, yMax - yMin);

  if (inputs.length === 0) {
    return {
      placed: [],
      fits: true,
      requiredHeight: 0,
      availableHeight,
    };
  }

  // Deterministic sort: anchorY ascending, priority descending, id ascending
  const items = inputs
    .map((item) => ({
      ...item,
      height: Math.max(1, item.height),
      width: item.width ?? opts.defaultWidth ?? 0,
      priority: item.priority ?? 0,
    }))
    .sort((a, b) => {
      if (a.anchorY !== b.anchorY) return a.anchorY - b.anchorY;
      if (a.priority !== b.priority) return b.priority - a.priority;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const n = items.length;
  const offsets = new Float64Array(n);
  offsets[0] = 0;
  for (let i = 1; i < n; i++) {
    offsets[i] =
      offsets[i - 1]! +
      (items[i - 1]!.height + items[i]!.height) / 2 +
      minGap;
  }

  // Transform targets: z[i] = anchorY[i] - offset[i]
  const blocks: PavBlock[] = [];
  for (let i = 0; i < n; i++) {
    const z = items[i]!.anchorY - offsets[i]!;
    blocks.push({ start: i, end: i, sumZ: z, count: 1, value: z });

    // Merge while monotonicity is violated (prev.value > cur.value)
    while (blocks.length >= 2) {
      const cur = blocks[blocks.length - 1]!;
      const prev = blocks[blocks.length - 2]!;
      if (prev.value <= cur.value) break;
      prev.end = cur.end;
      prev.sumZ += cur.sumZ;
      prev.count += cur.count;
      prev.value = prev.sumZ / prev.count;
      blocks.pop();
    }
  }

  // Restore centers: center[i] = pav[i] + offset[i]
  const centers = new Float64Array(n);
  for (let b = 0; b < blocks.length; b++) {
    const blk = blocks[b]!;
    for (let i = blk.start; i <= blk.end; i++) {
      centers[i] = blk.value + offsets[i]!;
    }
  }

  const fitCheck = labels1DFit(
    items.map((it) => it.height),
    yMin,
    yMax,
    minGap,
  );

  // Single deterministic clamp pass preserving monotonicity
  if (n === 1) {
    const half = items[0]!.height / 2;
    const minC = yMin + half;
    const maxC = yMax - half;
    centers[0] =
      minC <= maxC
        ? Math.max(minC, Math.min(maxC, centers[0]!))
        : (yMin + yMax) / 2;
  } else if (fitCheck.fits) {
    // Forward push down from top bound
    const firstMin = yMin + items[0]!.height / 2;
    if (centers[0]! < firstMin) {
      centers[0] = firstMin;
    }
    for (let i = 1; i < n; i++) {
      const minAllowed =
        centers[i - 1]! +
        (items[i - 1]!.height + items[i]!.height) / 2 +
        minGap;
      if (centers[i]! < minAllowed) {
        centers[i] = minAllowed;
      }
    }

    // Backward push up from bottom bound
    const lastMax = yMax - items[n - 1]!.height / 2;
    if (centers[n - 1]! > lastMax) {
      centers[n - 1] = lastMax;
    }
    for (let i = n - 2; i >= 0; i--) {
      const maxAllowed =
        centers[i + 1]! -
        (items[i]!.height + items[i + 1]!.height) / 2 -
        minGap;
      if (centers[i]! > maxAllowed) {
        centers[i] = maxAllowed;
      }
    }
  } else {
    // Overflow fallback: distribute evenly across [yMin, yMax] (callers should demote legend)
    const step = availableHeight / n;
    for (let i = 0; i < n; i++) {
      centers[i] = yMin + step * (i + 0.5);
    }
  }

  const placed: Label1DPlaced[] = [];
  for (let i = 0; i < n; i++) {
    const item = items[i]!;
    const y = centers[i]!;
    const diff = Math.abs(y - item.anchorY);
    placed.push({
      id: item.id,
      text: item.text,
      anchorY: item.anchorY,
      y,
      height: item.height,
      width: item.width,
      displaced: diff > 0.5,
      elbowNeeded: diff > 2,
      color: item.color,
      subtext: item.subtext,
    });
  }

  return {
    placed,
    fits: fitCheck.fits,
    requiredHeight: fitCheck.requiredHeight,
    availableHeight,
  };
}
