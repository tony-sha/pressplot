import { normalizeZero } from "./number-format.js";

export interface NiceScaleOptions {
  tickCount?: number;
  includeZero?: boolean;
  padFactor?: number;
}

export interface NiceScale {
  min: number;
  max: number;
  step: number;
  ticks: number[];
  map(value: number, rangeStart: number, rangeEnd: number): number;
  invert(pixel: number, rangeStart: number, rangeEnd: number): number;
}

/**
 * Wilkinson/Heckbert nice number helper.
 * Rounds `range` to 1, 2, 5, or 10 × 10^n.
 */
export function niceNum(range: number, round: boolean): number {
  if (!Number.isFinite(range) || range === 0) return 1;
  const absRange = Math.abs(range);
  const exponent = Math.floor(Math.log10(absRange));
  const fraction = absRange / 10 ** exponent;

  let niceFraction: number;
  if (round) {
    if (fraction < 1.5) niceFraction = 1;
    else if (fraction < 3) niceFraction = 2;
    else if (fraction < 7) niceFraction = 5;
    else niceFraction = 10;
  } else {
    if (fraction <= 1) niceFraction = 1;
    else if (fraction <= 2) niceFraction = 2;
    else if (fraction <= 5) niceFraction = 5;
    else niceFraction = 10;
  }

  return normalizeZero(niceFraction * 10 ** exponent);
}

/**
 * Computes a nice ceiling strictly `>= value` using Heckbert 1-2-5 steps.
 */
export function niceCeil(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const exponent = Math.floor(Math.log10(abs));
  const pow = 10 ** exponent;
  const frac = abs / pow;
  if (sign > 0) {
    const nice = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10;
    return normalizeZero(nice * pow);
  }
  const nice = frac >= 5 ? 5 : frac >= 2 ? 2 : frac >= 1 ? 1 : 0.5;
  return normalizeZero(-nice * pow);
}

/**
 * Computes a nice floor strictly `<= value` using Heckbert 1-2-5 steps.
 */
export function niceFloor(value: number): number {
  return normalizeZero(-niceCeil(-value));
}

/**
 * Linear mapping from `[domainMin, domainMax]` to `[rangeStart, rangeEnd]`.
 * Zero-span domains map safely to the midpoint of `[rangeStart, rangeEnd]`.
 */
export function linearScale(
  domainMin: number,
  domainMax: number,
  rangeStart: number,
  rangeEnd: number,
): (value: number) => number {
  const span = domainMax - domainMin;
  if (!Number.isFinite(span) || span === 0) {
    const mid = (rangeStart + rangeEnd) / 2;
    return () => mid;
  }
  const rangeSpan = rangeEnd - rangeStart;
  return (value: number) => rangeStart + ((value - domainMin) / span) * rangeSpan;
}

/**
 * Computes Wilkinson/Heckbert nice axis bounds and ticks with safe constant-domain handling.
 */
export function computeNiceScale(
  rawMin: number,
  rawMax: number,
  opts?: NiceScaleOptions,
): NiceScale {
  const targetTicks = Math.max(2, Math.min(20, Math.round(opts?.tickCount ?? 5)));
  const includeZero = opts?.includeZero ?? false;

  let min = Number.isFinite(rawMin) ? rawMin : 0;
  let max = Number.isFinite(rawMax) ? rawMax : 1;

  if (min > max) {
    const tmp = min;
    min = max;
    max = tmp;
  }

  if (includeZero) {
    if (min > 0) min = 0;
    if (max < 0) max = 0;
  }

  // Constant-domain safe expansion
  if (min === max) {
    const v = min;
    if (v === 0) {
      min = 0;
      max = 1;
    } else if (v > 0) {
      min = includeZero ? 0 : v * 0.9;
      max = includeZero ? niceCeil(v * 1.2) : v * 1.1;
    } else {
      min = includeZero ? niceFloor(v * 1.2) : v * 1.1;
      max = includeZero ? 0 : v * 0.9;
    }
  } else if (opts?.padFactor && opts.padFactor > 0) {
    const pad = (max - min) * opts.padFactor;
    if (!(includeZero && min === 0)) min -= pad;
    if (!(includeZero && max === 0)) max += pad;
  }

  const rawRange = niceNum(max - min, false);
  const step = niceNum(rawRange / (targetTicks - 1), true);

  let niceMin = Math.floor(min / step) * step;
  let niceMax = Math.ceil(max / step) * step;

  // Clean tiny floating-point noise on bounds
  const dec = step < 1 ? Math.min(10, Math.ceil(-Math.log10(step)) + 2) : 0;
  niceMin = normalizeZero(Number(niceMin.toFixed(dec)));
  niceMax = normalizeZero(Number(niceMax.toFixed(dec)));

  // Guard against degenerate equal bounds after rounding
  if (niceMin === niceMax) {
    niceMax = normalizeZero(niceMin + step);
  }

  const ticks: number[] = [];
  const maxIter = 50;
  const eps = step * 1e-6;
  for (let i = 0; i < maxIter; i++) {
    const val = normalizeZero(Number((niceMin + i * step).toFixed(dec)));
    if (val > niceMax + eps) break;
    ticks.push(val);
  }

  if (ticks.length === 0) {
    ticks.push(niceMin, niceMax);
  }

  return {
    min: niceMin,
    max: niceMax,
    step,
    ticks,
    map(value: number, rangeStart: number, rangeEnd: number): number {
      const span = niceMax - niceMin;
      if (span === 0) return (rangeStart + rangeEnd) / 2;
      return rangeStart + ((value - niceMin) / span) * (rangeEnd - rangeStart);
    },
    invert(pixel: number, rangeStart: number, rangeEnd: number): number {
      const rSpan = rangeEnd - rangeStart;
      if (rSpan === 0) return niceMin;
      return niceMin + ((pixel - rangeStart) / rSpan) * (niceMax - niceMin);
    },
  };
}
