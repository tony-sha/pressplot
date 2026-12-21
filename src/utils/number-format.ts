import type { AxisFormat } from "../types/index.js";

const STRICT_NUMBER_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const UNICODE_MINUS = "\u2212";

/**
 * Normalizes `-0` to `0`.
 */
export function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

/**
 * Formats an SVG coordinate deterministically:
 * rounds to at most 2 decimal places, strips trailing zeros, and turns `-0` into `"0"`.
 */
export function fmtCoord(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Number(normalizeZero(n).toFixed(2));
  if (rounded === 0) return "0";
  return rounded.toFixed(2).replace(/\.?0+$/, "");
}

/**
 * Strictly parses a finite numeric value.
 * Accepts finite `number` or trimmed strict decimal/scientific string.
 * Rejects `boolean`, `""`, whitespace-only, `null`, `undefined`, `NaN`, `Infinity`,
 * hex strings, or trailing junk.
 */
export function parseStrictNumber(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return normalizeZero(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    if (!STRICT_NUMBER_RE.test(trimmed)) return null;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return null;
    return normalizeZero(n);
  }
  return null;
}

/**
 * Strictly parses a boolean set-membership flag (used by `upset`).
 * Accepts ONLY: `true`, `false`, `1`, `0`, `"true"`, `"false"`, `"1"`, `"0"`.
 */
export function parseBooleanFlag(value: unknown): boolean | null {
  if (value === true || value === 1 || value === "true" || value === "1") {
    return true;
  }
  if (value === false || value === 0 || value === "false" || value === "0") {
    return false;
  }
  return null;
}

function addThousandsSeparators(intPart: string): string {
  let out = "";
  const len = intPart.length;
  for (let i = 0; i < len; i++) {
    if (i > 0 && (len - i) % 3 === 0) {
      out += ",";
    }
    out += intPart.charAt(i);
  }
  return out;
}

function formatFixedClean(absVal: number, maxDecimals: number, fixed = false): string {
  const rounded = Number(absVal.toFixed(maxDecimals));
  const raw = rounded.toFixed(maxDecimals);
  const dotIdx = raw.indexOf(".");
  if (dotIdx === -1) {
    return addThousandsSeparators(raw);
  }
  const intPart = addThousandsSeparators(raw.slice(0, dotIdx));
  const fracPart = fixed ? raw.slice(dotIdx + 1) : raw.slice(dotIdx + 1).replace(/0+$/, "");
  return fracPart.length > 0 ? `${intPart}.${fracPart}` : intPart;
}

export interface FormatValueOptions {
  prefix?: string;
  suffix?: string;
  decimals?: number;
  unicodeMinus?: boolean;
  explicitSign?: boolean;
}

function applySign(
  formattedAbs: string,
  isNegative: boolean,
  isZero: boolean,
  opts?: FormatValueOptions,
): string {
  const minus = opts?.unicodeMinus ? UNICODE_MINUS : "-";
  if (isNegative && !isZero) return `${minus}${formattedAbs}`;
  if (opts?.explicitSign && !isZero) return `+${formattedAbs}`;
  return formattedAbs;
}

/**
 * Pure-JS locale-independent number formatter (zero `Intl.NumberFormat`).
 * Supports `auto | number | compact | percent | currency-usd | currency-eur | currency-cny | ms | seconds | bytes | integer`.
 */
export function formatValue(
  value: number,
  format: AxisFormat = "auto",
  opts?: FormatValueOptions,
): string {
  if (!Number.isFinite(value)) return "—";
  const norm = normalizeZero(value);
  const isNeg = norm < 0;
  const abs = Math.abs(norm);
  const isZero = abs === 0;
  const prefix = opts?.prefix ?? "";
  const suffix = opts?.suffix ?? "";

  let core: string;
  let unitPrefix = "";
  let unitSuffix = "";

  switch (format) {
    case "integer":
      core = addThousandsSeparators(String(Math.round(abs)));
      break;
    case "compact": {
      if (abs >= 1e12) {
        core = `${formatFixedClean(abs / 1e12, opts?.decimals ?? 1)}T`;
      } else if (abs >= 1e9) {
        core = `${formatFixedClean(abs / 1e9, opts?.decimals ?? 1)}B`;
      } else if (abs >= 1e6) {
        core = `${formatFixedClean(abs / 1e6, opts?.decimals ?? 1)}M`;
      } else if (abs >= 1e3) {
        core = `${formatFixedClean(abs / 1e3, opts?.decimals ?? 1)}K`;
      } else {
        core = formatFixedClean(abs, opts?.decimals ?? (abs < 10 && !Number.isInteger(abs) ? 1 : 0));
      }
      break;
    }
    case "percent": {
      // Values already in percentage points (0..100) stay as-is; fractional heuristics avoided
      // so specs stay deterministic. Wait: callers supply percent values directly (e.g. 42.5 -> "42.5%").
      const dec = opts?.decimals ?? (Number.isInteger(abs) ? 0 : abs < 10 ? 1 : 1);
      core = formatFixedClean(abs, dec);
      unitSuffix = "%";
      break;
    }
    case "currency-usd":
      unitPrefix = "$";
      core = formatCurrencyCore(abs, opts?.decimals);
      break;
    case "currency-eur":
      unitPrefix = "€";
      core = formatCurrencyCore(abs, opts?.decimals);
      break;
    case "currency-cny":
      unitPrefix = "¥";
      core = formatCurrencyCore(abs, opts?.decimals);
      break;
    case "ms":
      core = formatFixedClean(abs, opts?.decimals ?? (abs < 10 ? 1 : 0));
      unitSuffix = "ms";
      break;
    case "seconds":
      core = formatFixedClean(abs, opts?.decimals ?? (abs < 10 ? 2 : 1));
      unitSuffix = "s";
      break;
    case "bytes": {
      if (abs >= 1024 ** 4) {
        core = `${formatFixedClean(abs / 1024 ** 4, opts?.decimals ?? 1)} TB`;
      } else if (abs >= 1024 ** 3) {
        core = `${formatFixedClean(abs / 1024 ** 3, opts?.decimals ?? 1)} GB`;
      } else if (abs >= 1024 ** 2) {
        core = `${formatFixedClean(abs / 1024 ** 2, opts?.decimals ?? 1)} MB`;
      } else if (abs >= 1024) {
        core = `${formatFixedClean(abs / 1024, opts?.decimals ?? 1)} KB`;
      } else {
        core = `${Math.round(abs)} B`;
      }
      break;
    }
    case "number": {
      const dec = opts?.decimals ?? (Number.isInteger(abs) ? 0 : 2);
      core = formatFixedClean(abs, dec);
      break;
    }
    case "auto":
    default: {
      if (opts?.decimals !== undefined) {
        core = formatFixedClean(abs, opts.decimals);
      } else if (abs >= 1e9) {
        core = `${formatFixedClean(abs / 1e9, 1)}B`;
      } else if (abs >= 1e6) {
        core = `${formatFixedClean(abs / 1e6, 1)}M`;
      } else if (abs >= 10_000) {
        core = `${formatFixedClean(abs / 1e3, 1)}K`;
      } else if (Number.isInteger(abs)) {
        core = addThousandsSeparators(String(abs));
      } else if (abs >= 100) {
        core = formatFixedClean(abs, 1);
      } else if (abs >= 1) {
        core = formatFixedClean(abs, 2);
      } else if (abs >= 0.01) {
        core = formatFixedClean(abs, 3);
      } else {
        core = formatFixedClean(abs, 4);
      }
      break;
    }
  }

  const body = `${unitPrefix}${core}${unitSuffix}`;
  const signed = applySign(body, isNeg, isZero, opts);
  return `${prefix}${signed}${suffix}`;
}

function formatCurrencyCore(abs: number, decimals?: number): string {
  if (decimals !== undefined) {
    return formatFixedClean(abs, decimals, true);
  }
  if (abs >= 1e9) return `${formatFixedClean(abs / 1e9, 1)}B`;
  if (abs >= 1e6) return `${formatFixedClean(abs / 1e6, 1)}M`;
  if (abs >= 1e4) return `${formatFixedClean(abs / 1e3, 1)}K`;
  if (Number.isInteger(abs)) return addThousandsSeparators(String(abs));
  return formatFixedClean(abs, 2, true);
}

/**
 * Formats signed deltas consistently for slope, dumbbell, and waterfall charts.
 */
export function formatDelta(
  delta: number,
  opts?: {
    mode?: "auto" | "absolute" | "percent" | "pp";
    format?: AxisFormat;
    baseValue?: number;
    unicodeMinus?: boolean;
  },
): string {
  if (!Number.isFinite(delta)) return "—";
  const norm = normalizeZero(delta);
  const mode = opts?.mode ?? "auto";
  const fmt = opts?.format ?? "auto";
  const effectiveMode =
    mode === "auto" ? (fmt === "percent" ? "pp" : "absolute") : mode;

  if (effectiveMode === "pp") {
    const abs = Math.abs(norm);
    const body = `${formatFixedClean(abs, abs < 10 ? 1 : 1)}pp`;
    return applySign(body, norm < 0, norm === 0, {
      unicodeMinus: opts?.unicodeMinus,
      explicitSign: true,
    });
  }

  if (effectiveMode === "percent") {
    const base = opts?.baseValue;
    if (base !== undefined && base !== 0 && Number.isFinite(base)) {
      const pct = (norm / Math.abs(base)) * 100;
      return formatValue(pct, "percent", {
        unicodeMinus: opts?.unicodeMinus,
        explicitSign: true,
      });
    }
    return formatValue(norm, "percent", {
      unicodeMinus: opts?.unicodeMinus,
      explicitSign: true,
    });
  }

  return formatValue(norm, fmt, {
    unicodeMinus: opts?.unicodeMinus,
    explicitSign: true,
  });
}
