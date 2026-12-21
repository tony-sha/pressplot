import { normalizeZero } from "./number-format.js";

export function sum(values: readonly number[]): number {
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    total += values[i]!;
  }
  return normalizeZero(total);
}

export function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return normalizeZero(sum(values) / values.length);
}

export function stdDev(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const m = mean(values)!;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i]! - m;
    sq += d * d;
  }
  return Math.sqrt(sq / n);
}

/**
 * Linear-interpolation quantile (`q` in `[0, 1]`).
 * Returns `null` for empty arrays.
 */
export function quantile(values: readonly number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return normalizeZero(sorted[0]!);

  const clampedQ = Math.max(0, Math.min(1, q));
  const pos = clampedQ * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return normalizeZero(sorted[lo]!);
  const weight = pos - lo;
  return normalizeZero(sorted[lo]! * (1 - weight) + sorted[hi]! * weight);
}

export interface RegressionResult {
  slope: number;
  intercept: number;
  r2: number;
  n: number;
}

/**
 * Guarded OLS linear regression.
 * Returns `null` if fewer than 2 points or X variance is zero.
 */
export function linearRegression(
  xs: readonly number[],
  ys: readonly number[],
): RegressionResult | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return null;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i]!;
    sumY += ys[i]!;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx <= 0 || !Number.isFinite(sxx)) return null;

  const slope = normalizeZero(sxy / sxx);
  const intercept = normalizeZero(meanY - slope * meanX);
  const r2 =
    syy <= 0 ? 1 : Math.max(0, Math.min(1, (sxy * sxy) / (sxx * syy)));

  return {
    slope,
    intercept,
    r2: normalizeZero(r2),
    n,
  };
}

export interface KdeOptions {
  min?: number;
  max?: number;
  bins?: number;
  gridPoints?: number;
  bandwidth?: number;
}

export interface KdeResult {
  grid: number[];
  density: number[];
  min: number;
  max: number;
  bandwidth: number;
  p50: number;
  p95: number;
  maxDensity: number;
  isImpulse: boolean;
}

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

/**
 * Deterministic 256-bin histogram-preaggregated Gaussian KDE.
 * Avoids O(n * gridPoints) Math.exp calls (10k rows runs well under 50ms).
 * Uses Silverman's rule of thumb for default bandwidth, safely pads
 * `globalSpan === 0`, and emits a sharp impulse peak for `n === 1`.
 */
export function histogramKde(
  values: readonly number[],
  opts?: KdeOptions,
): KdeResult {
  const n = values.length;
  const gridPoints = Math.max(16, Math.min(256, Math.round(opts?.gridPoints ?? 96)));
  const bins = Math.max(32, Math.min(512, Math.round(opts?.bins ?? 256)));

  if (n === 0) {
    const grid: number[] = [];
    const density: number[] = [];
    for (let i = 0; i < gridPoints; i++) {
      grid.push(i / (gridPoints - 1));
      density.push(0);
    }
    return {
      grid,
      density,
      min: 0,
      max: 1,
      bandwidth: 0.1,
      p50: 0,
      p95: 0,
      maxDensity: 0,
      isImpulse: false,
    };
  }

  let dataMin = Infinity;
  let dataMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = values[i]!;
    if (v < dataMin) dataMin = v;
    if (v > dataMax) dataMax = v;
  }

  let min = opts?.min !== undefined && Number.isFinite(opts.min) ? opts.min : dataMin;
  let max = opts?.max !== undefined && Number.isFinite(opts.max) ? opts.max : dataMax;
  if (min > max) {
    const tmp = min;
    min = max;
    max = tmp;
  }

  let span = max - min;
  if (span <= 0) {
    const pad = Math.max(0.05 * Math.abs(min), 1e-3);
    min -= pad;
    max += pad;
    span = max - min;
  }

  const p50 = quantile(values, 0.5) ?? dataMin;
  const p95 = quantile(values, 0.95) ?? dataMax;

  const grid: number[] = new Array<number>(gridPoints);
  const step = span / (gridPoints - 1);
  for (let i = 0; i < gridPoints; i++) {
    grid[i] = normalizeZero(min + i * step);
  }

  // Single value: deterministic sharp Gaussian impulse peak
  if (n === 1) {
    const center = values[0]!;
    const bw = Math.max(
      opts?.bandwidth !== undefined && opts.bandwidth > 0
        ? opts.bandwidth
        : 0.03 * span,
      1e-6,
    );
    const density: number[] = new Array<number>(gridPoints);
    let maxDensity = 0;
    for (let i = 0; i < gridPoints; i++) {
      const z = (grid[i]! - center) / bw;
      const d = (INV_SQRT_2PI / bw) * Math.exp(-0.5 * z * z);
      density[i] = d;
      if (d > maxDensity) maxDensity = d;
    }
    return {
      grid,
      density,
      min,
      max,
      bandwidth: bw,
      p50: center,
      p95: center,
      maxDensity,
      isImpulse: true,
    };
  }

  // Silverman's rule of thumb with constant-variance fallback
  const sd = stdDev(values);
  let bandwidth: number;
  if (opts?.bandwidth !== undefined && opts.bandwidth > 0 && Number.isFinite(opts.bandwidth)) {
    bandwidth = opts.bandwidth;
  } else if (sd <= 0) {
    bandwidth = Math.max(0.05 * span, 1e-3);
  } else {
    bandwidth = Math.max(1.06 * sd * Math.pow(n, -0.2), 0.03 * span);
  }

  // Pre-aggregate observations into 256 equal-width bins
  const counts = new Float64Array(bins);
  const binWidth = span / bins;
  const invBinWidth = 1 / binWidth;
  for (let i = 0; i < n; i++) {
    const v = values[i]!;
    let idx = Math.floor((v - min) * invBinWidth);
    if (idx < 0) idx = 0;
    else if (idx >= bins) idx = bins - 1;
    counts[idx] = counts[idx]! + 1;
  }

  // Keep only non-empty bins for maximum speed on sparse data
  const activeCenters: number[] = [];
  const activeWeights: number[] = [];
  const invN = 1 / n;
  for (let b = 0; b < bins; b++) {
    const c = counts[b]!;
    if (c > 0) {
      activeCenters.push(min + (b + 0.5) * binWidth);
      activeWeights.push(c * invN);
    }
  }

  const invBw = 1 / bandwidth;
  const norm = INV_SQRT_2PI * invBw;
  const density: number[] = new Array<number>(gridPoints);
  let maxDensity = 0;

  for (let i = 0; i < gridPoints; i++) {
    const gx = grid[i]!;
    let acc = 0;
    for (let j = 0; j < activeCenters.length; j++) {
      const z = (gx - activeCenters[j]!) * invBw;
      if (z > -5 && z < 5) {
        acc += activeWeights[j]! * Math.exp(-0.5 * z * z);
      }
    }
    const d = acc * norm;
    density[i] = d;
    if (d > maxDensity) maxDensity = d;
  }

  return {
    grid,
    density,
    min,
    max,
    bandwidth,
    p50,
    p95,
    maxDensity,
    isImpulse: false,
  };
}
