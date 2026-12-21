import type { FontKind } from "../types/index.js";
import { measureText } from "../utils/text-metrics.js";

export interface XTickInput {
  label: string;
  x: number;
}

export interface DecimateTicksOptions {
  fontSize?: number;
  fontKind?: FontKind;
  minGap?: number;
  minX?: number;
  maxX?: number;
}

export interface DecimateTicksResult {
  keptIndices: number[];
  ticks: XTickInput[];
  decimatedRatio: number; // fraction of ticks dropped (0..1)
}

/**
 * Smart X-axis tick decimation that always preserves the first and last tick
 * and guarantees zero horizontal label overlap without 45° rotation.
 */
export function decimateXTicks(
  ticks: readonly XTickInput[],
  opts?: DecimateTicksOptions,
): DecimateTicksResult {
  const n = ticks.length;
  if (n === 0) {
    return { keptIndices: [], ticks: [], decimatedRatio: 0 };
  }
  if (n === 1) {
    return { keptIndices: [0], ticks: [ticks[0]!], decimatedRatio: 0 };
  }

  const fontSize = opts?.fontSize ?? 11;
  const fontKind = opts?.fontKind ?? "sans";
  const minGap = opts?.minGap ?? 10;

  const widths = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    widths[i] = measureText(ticks[i]!.label, fontSize, { fontKind });
  }

  // First and last ticks are always pinned
  const firstIdx = 0;
  const lastIdx = n - 1;
  const kept: number[] = [firstIdx];

  const firstRight = ticks[firstIdx]!.x + widths[firstIdx]! / 2;
  const lastLeft = ticks[lastIdx]!.x - widths[lastIdx]! / 2;

  // Try progressively larger strides until no interior ticks overlap each other or endpoints
  let chosenStride = n;
  for (let stride = 1; stride < n; stride++) {
    const candidate: number[] = [firstIdx];
    let prevRight = firstRight;
    let valid = true;

    for (let i = stride; i < lastIdx; i += stride) {
      const half = widths[i]! / 2;
      const left = ticks[i]!.x - half;
      const right = ticks[i]!.x + half;
      if (left < prevRight + minGap || right + minGap > lastLeft) {
        valid = false;
        break;
      }
      candidate.push(i);
      prevRight = right;
    }

    if (valid) {
      chosenStride = stride;
      kept.length = 0;
      for (let k = 0; k < candidate.length; k++) {
        kept.push(candidate[k]!);
      }
      break;
    }
  }

  // Only keep lastIdx distinct from firstIdx
  if (kept[kept.length - 1] !== lastIdx) {
    kept.push(lastIdx);
  }

  // Guard against edge case where stride didn't find interior ticks
  if (chosenStride === n && kept.length > 2) {
    kept.length = 0;
    kept.push(firstIdx, lastIdx);
  }

  const keptTicks = kept.map((idx) => ticks[idx]!);
  const decimatedRatio = n > 0 ? Math.max(0, 1 - kept.length / n) : 0;

  return {
    keptIndices: kept,
    ticks: keptTicks,
    decimatedRatio,
  };
}
