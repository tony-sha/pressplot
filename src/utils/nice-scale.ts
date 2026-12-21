import { normalizeZero } from "./number-format.js";

export interface NiceScaleOptions {
  tickCount?: number;
  includeZero?: boolean;
  padFactor?: number;
  hasExplicitMin?: boolean;
  hasExplicitMax?: boolean;
  clampBounds?: { min?: number; max?: number };
}

/**
 * Returns percentage clamp bounds (`[0, 100]` or `[0, 1]` for fractional-point series)
 * without mutating raw values. Returns `undefined` for non-percent axes, negative data,
 * values above 100, or explicit out-of-range bounds.
 */
export function resolvePercentClampBounds(
  axis: { format?: string; suffix?: string; min?: number; max?: number } | undefined,
  dataMin: number,
  dataMax: number,
): { min?: number; max?: number } | undefined {
  if (!axis) return undefined;
  const isPercent = axis.format === "percent" || axis.suffix?.trim() === "%";
  if (!isPercent) return undefined;
  const hasExpMin = axis.min !== undefined && Number.isFinite(axis.min);
  const hasExpMax = axis.max !== undefined && Number.isFinite(axis.max);
  if (hasExpMin && axis.min! < 0) return undefined;
  if (hasExpMax && axis.max! > 100) return undefined;
  if (!Number.isFinite(dataMin) || !Number.isFinite(dataMax)) return undefined;
  if (dataMin < 0 || dataMax > 100) return undefined;
  return {
    min: 0,
    max: dataMax <= 1 && !hasExpMax ? 1 : 100,
  };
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
  const hasExpMin = Boolean(opts?.hasExplicitMin);
  const hasExpMax = Boolean(opts?.hasExplicitMax);
  const clampMin = opts?.clampBounds?.min;
  const clampMax = opts?.clampBounds?.max;

  let min = Number.isFinite(rawMin) ? rawMin : 0;
  let max = Number.isFinite(rawMax) ? rawMax : 1;

  if (min > max) {
    const tmp = min;
    min = max;
    max = tmp;
  }

  if (!hasExpMin && includeZero && min > 0) {
    min = 0;
  }
  if (!hasExpMax && includeZero && max < 0) {
    max = 0;
  }

  // Constant-domain safe expansion (never overrides explicit side when min < max)
  if (min === max) {
    const v = min;
    if (v === 0) {
      if (hasExpMin && !hasExpMax) {
        max = 1;
      } else if (!hasExpMin && hasExpMax) {
        min = -1;
      } else {
        min = 0;
        max = 1;
      }
    } else if (v > 0) {
      if (!hasExpMin) min = includeZero ? 0 : v * 0.9;
      if (!hasExpMax) max = includeZero ? niceCeil(v * 1.2) : v * 1.1;
    } else {
      if (!hasExpMin) min = includeZero ? niceFloor(v * 1.2) : v * 1.1;
      if (!hasExpMax) max = includeZero ? 0 : v * 0.9;
    }
    if (min === max) {
      if (!hasExpMax) max = min + 1;
      else min = max - 1;
    }
  } else if (opts?.padFactor && opts.padFactor > 0) {
    const pad = (max - min) * opts.padFactor;
    if (!hasExpMin && !(includeZero && min === 0)) min -= pad;
    if (!hasExpMax && !(includeZero && max === 0)) max += pad;
  }

  if (!hasExpMin && clampMin !== undefined && Number.isFinite(clampMin) && min < clampMin) {
    min = clampMin;
  }
  if (!hasExpMax && clampMax !== undefined && Number.isFinite(clampMax) && max > clampMax) {
    max = clampMax;
  }

  if (min >= max) {
    if (!hasExpMax) max = min + 1;
    else min = max - 1;
  }

  const rawRange = niceNum(max - min, false);
  const step = niceNum(rawRange / (targetTicks - 1), true);

  const dec = step < 1 ? Math.min(10, Math.ceil(-Math.log10(step)) + 2) : 0;
  const pinMin = hasExpMin;
  const pinMax = hasExpMax;

  let niceMin = pinMin ? normalizeZero(min) : Math.floor(min / step) * step;
  let niceMax = pinMax ? normalizeZero(max) : Math.ceil(max / step) * step;

  if (!pinMin) {
    niceMin = normalizeZero(Number(niceMin.toFixed(dec)));
    if (clampMin !== undefined && Number.isFinite(clampMin) && niceMin < clampMin) {
      niceMin = normalizeZero(clampMin);
    }
  }
  if (!pinMax) {
    niceMax = normalizeZero(Number(niceMax.toFixed(dec)));
    if (clampMax !== undefined && Number.isFinite(clampMax) && niceMax > clampMax) {
      niceMax = normalizeZero(clampMax);
    }
  }

  // Guard against degenerate equal bounds after rounding/clamping
  if (niceMin === niceMax) {
    niceMax = normalizeZero(niceMin + step);
  }

  const ticks: number[] = [];
  const maxIter = 50;
  const eps = step * 1e-6;
  const firstTick =
    pinMin || (clampMin !== undefined && niceMin > Math.floor(niceMin / step) * step + eps)
      ? Math.ceil((niceMin - eps) / step) * step
      : niceMin;
  for (let i = 0; i < maxIter; i++) {
    const val = normalizeZero(Number((firstTick + i * step).toFixed(dec)));
    if (val > niceMax + eps) break;
    if (val < niceMin - eps) continue;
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
