import type {
  ChartSpec,
  ConcreteThemeId,
  DataRow,
  RenderResult,
  RenderTelemetry,
  ReportLocale,
  ThemeFrameResult,
  ThemeTokens,
} from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { contrastRatio, resolveTheme } from "../../../themes/index.js";
import { lintChart } from "../../../linter/index.js";
import { isSafeHexColor } from "../../../utils/escape.js";
import { fmtCoord, parseStrictNumber } from "../../../utils/number-format.js";
import { buildThemeFrame, seriesFill } from "../../chrome.js";

export interface BespokeRenderContext {
  width?: number;
  height?: number;
  theme?: ChartSpec["theme"];
  adaptiveDark?: boolean;
  compact?: boolean;
  title?: string;
  subtitle?: string;
  source?: string;
  hashSeed?: string;
  locale?: ReportLocale;
}

export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/**
 * Pure-JS UTF-8 byte length calculation (zero Node Buffer / DOM TextEncoder).
 */
export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < str.length) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Safely reads a property from a data row while rejecting prototype keys.
 */
export function readCell(row: DataRow | undefined, field: string | undefined): unknown {
  if (!row || !field) return undefined;
  if (FORBIDDEN_KEYS.has(field)) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Forbidden field name "${field}".`,
      { field },
    );
  }
  if (!Object.prototype.hasOwnProperty.call(row, field)) return undefined;
  return row[field];
}

export function readStringCell(
  row: DataRow | undefined,
  field: string | undefined,
): string | null {
  const raw = readCell(row, field);
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    const t = raw.trim();
    return t.length > 0 ? t : null;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return String(raw);
  }
  return null;
}

export function readNumberCell(
  row: DataRow | undefined,
  field: string | undefined,
  rowIndex: number,
  opts?: { required?: boolean; allowNegative?: boolean; allowZero?: boolean },
): number | null {
  const raw = readCell(row, field);
  if (raw === null || raw === undefined || raw === "") {
    if (opts?.required) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing numeric value for "${field ?? ""}" at row ${rowIndex}.`,
        { field, rowIndex },
      );
    }
    return null;
  }
  const n = parseStrictNumber(raw);
  if (n === null) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Invalid numeric value "${String(raw)}" for "${field ?? ""}" at row ${rowIndex}.`,
      { field, rowIndex },
    );
  }
  if (opts?.allowNegative === false && n < 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Negative value (${n}) is not allowed for "${field ?? ""}" at row ${rowIndex}.`,
      { field, rowIndex },
    );
  }
  if (opts?.allowZero === false && n <= 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Value for "${field ?? ""}" must be > 0 at row ${rowIndex} (got ${n}).`,
      { field, rowIndex },
    );
  }
  return n;
}

export function requireRows(spec: ChartSpec): DataRow[] {
  if (!Array.isArray(spec.data) || spec.data.length === 0) {
    throw new PressPlotError(
      "EMPTY_DATA",
      `Chart "${spec.type}" requires non-empty tabular data.`,
      { field: "data" },
    );
  }
  if (spec.data.length > 10_000) {
    throw new PressPlotError(
      "PAYLOAD_TOO_LARGE",
      `Chart "${spec.type}" exceeds the 10,000-row limit (got ${spec.data.length}).`,
      { field: "data" },
    );
  }
  return spec.data;
}

export function resolveChartTheme(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): { theme: ThemeTokens; adaptiveDark: boolean; darkTheme?: ThemeTokens } {
  const themeId = ctx?.theme ?? spec.theme ?? "editorial";
  const adaptive = ctx?.adaptiveDark ?? spec.adaptiveDark;
  const resolved = resolveTheme(themeId, adaptive);
  if (spec.palette && spec.palette.length > 0) {
    const valid: string[] = [];
    for (let i = 0; i < spec.palette.length; i++) {
      const c = spec.palette[i]!;
      if (!isSafeHexColor(c)) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid hex color "${c}" in palette.`,
          { field: "palette" },
        );
      }
      valid.push(c);
    }
    return {
      theme: { ...resolved.theme, palette: valid },
      adaptiveDark: resolved.adaptiveDark,
      darkTheme: resolved.darkTheme,
    };
  }
  return {
    theme: resolved.theme,
    adaptiveDark: resolved.adaptiveDark,
    darkTheme: resolved.darkTheme,
  };
}

export function buildHighlightSet(highlight: ChartSpec["highlight"]): Set<string> {
  const set = new Set<string>();
  if (!highlight) return set;
  if (Array.isArray(highlight)) {
    for (let i = 0; i < highlight.length; i++) {
      const item = highlight[i];
      if (typeof item === "string" && item.trim().length > 0) {
        set.add(item.trim());
      }
    }
  } else if (typeof highlight === "string" && highlight.trim().length > 0) {
    set.add(highlight.trim());
  }
  return set;
}

/**
 * Picks high-contrast foreground color (light or dark) against a solid hex fill.
 * If fill is a `url(#...)` hatch pattern (`architect`), returns `theme.ink`
 * (callers should pair with paper stroke halo).
 */
export function contrastingTextColor(fill: string, theme: ThemeTokens): string {
  if (fill.startsWith("url(") || !isSafeHexColor(fill)) {
    return theme.ink;
  }
  const white = "#FFFFFF";
  const dark = "#0E1420";
  const cw = contrastRatio(fill, white);
  const cd = contrastRatio(fill, dark);
  return cw >= cd ? white : dark;
}

export function resolveDimension(
  spec: ChartSpec,
  ctx: BespokeRenderContext | undefined,
  defaultWidth: number,
  defaultHeight: number,
): { width: number; height: number } {
  const rawW = ctx?.width ?? spec.width ?? defaultWidth;
  const rawH = ctx?.height ?? spec.height ?? defaultHeight;
  if (!Number.isFinite(rawW) || rawW < 320 || rawW > 2400) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Chart width must be within [320, 2400] (got ${rawW}).`,
      { field: "width" },
    );
  }
  if (!Number.isFinite(rawH) || rawH < 220 || rawH > 2400) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Chart height must be within [220, 2400] (got ${rawH}).`,
      { field: "height" },
    );
  }
  return { width: Math.round(rawW), height: Math.round(rawH) };
}

export function displaySeriesLabel(spec: ChartSpec, key: string): string {
  if (spec.seriesLabels && Object.prototype.hasOwnProperty.call(spec.seriesLabels, key)) {
    const label = spec.seriesLabels[key];
    if (typeof label === "string" && label.trim().length > 0) return label.trim();
  }
  return key;
}

export function themeSeriesFill(
  theme: ThemeTokens,
  index: number,
  idPrefix: string,
  spotlightAccent = false,
): string {
  return seriesFill(theme, index, idPrefix, { spotlightAccent });
}

export function polarPoint(cx: number, cy: number, r: number, angle: number): [number, number] {
  return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
}

export function arcRingPath(
  cx: number,
  cy: number,
  r0: number,
  r1: number,
  a0: number,
  a1: number,
): string {
  const span = a1 - a0;
  const clampedSpan = Math.max(0.0005, Math.min(Math.PI * 2 - 0.0005, span));
  const endA = a0 + clampedSpan;
  const large = clampedSpan > Math.PI ? 1 : 0;
  const [x0o, y0o] = polarPoint(cx, cy, r1, a0);
  const [x1o, y1o] = polarPoint(cx, cy, r1, endA);
  const [x1i, y1i] = polarPoint(cx, cy, r0, endA);
  const [x0i, y0i] = polarPoint(cx, cy, r0, a0);
  return (
    `M${fmtCoord(x0o)} ${fmtCoord(y0o)} ` +
    `A${fmtCoord(r1)} ${fmtCoord(r1)} 0 ${large} 1 ${fmtCoord(x1o)} ${fmtCoord(y1o)} ` +
    `L${fmtCoord(x1i)} ${fmtCoord(y1i)} ` +
    `A${fmtCoord(r0)} ${fmtCoord(r0)} 0 ${large} 0 ${fmtCoord(x0i)} ${fmtCoord(y0i)} Z`
  );
}

/**
 * Generates an SVG arc path flipped on the bottom half so curved `<textPath>`
 * labels always read upright left-to-right.
 */
export function uprightTextArcPath(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
): string {
  const mid = (a0 + a1) / 2;
  const twoPi = Math.PI * 2;
  const norm = ((mid % twoPi) + twoPi) % twoPi;
  const isBottom = norm > 0.12 && norm < Math.PI - 0.12;
  const s = isBottom ? a1 : a0;
  const e = isBottom ? a0 : a1;
  const sweep = isBottom ? 0 : 1;
  const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
  const [sx, sy] = polarPoint(cx, cy, r, s);
  const [ex, ey] = polarPoint(cx, cy, r, e);
  return `M${fmtCoord(sx)} ${fmtCoord(sy)} A${fmtCoord(r)} ${fmtCoord(r)} 0 ${large} ${sweep} ${fmtCoord(ex)} ${fmtCoord(ey)}`;
}

export function buildFrame(
  spec: ChartSpec,
  ctx: BespokeRenderContext | undefined,
  opts: {
    defaultWidth?: number;
    defaultHeight?: number;
    defaultPlate?: string;
    sidebarWidth?: number;
    leftGutterWidth?: number;
    rightGutterWidth?: number;
    bottomAxisHeight?: number;
    legendItems?: readonly string[];
    legendMode?: "auto" | "top" | "none";
    minPlotHeight?: number;
    note?: string;
  },
): {
  frame: ThemeFrameResult;
  theme: ThemeTokens;
  adaptiveDark: boolean;
  darkTheme?: ThemeTokens;
  width: number;
  height: number;
  compact: boolean;
} {
  const { theme, adaptiveDark, darkTheme } = resolveChartTheme(spec, ctx);
  const { width, height } = resolveDimension(
    spec,
    ctx,
    opts.defaultWidth ?? 820,
    opts.defaultHeight ?? 520,
  );
  const compact = Boolean(ctx?.compact);
  const title = ctx?.title ?? spec.title;
  const subtitle = ctx?.subtitle ?? spec.subtitle;
  const source = ctx?.source ?? spec.source;
  const frame = buildThemeFrame({
    width,
    height,
    theme,
    adaptiveDark,
    darkTheme,
    kicker: spec.kicker,
    kickerTransform: spec.kickerTransform,
    title,
    subtitle,
    source,
    note: opts.note ?? spec.note,
    caption: spec.caption,
    plate: spec.plate ?? opts.defaultPlate,
    locale: ctx?.locale,
    sidebarWidth: opts.sidebarWidth,
    leftGutterWidth: opts.leftGutterWidth,
    rightGutterWidth: opts.rightGutterWidth,
    bottomAxisHeight: opts.bottomAxisHeight,
    legendItems: opts.legendItems,
    legendMode: opts.legendMode ?? "none",
    minPlotHeight: opts.minPlotHeight ?? 200,
    hashSeed: `${spec.type}|${ctx?.hashSeed ?? ""}|${spec.data.length}`,
    compact,
  });
  return { frame, theme, adaptiveDark, darkTheme, width, height, compact };
}

/**
 * Merges extra `<defs>` fragments into `frame.defsSvg`.
 */
export function mergeDefs(baseDefsSvg: string, extraDefs: readonly string[]): string {
  if (extraDefs.length === 0) return baseDefsSvg;
  const closeIdx = baseDefsSvg.lastIndexOf("</defs>");
  if (closeIdx === -1) return baseDefsSvg;
  return (
    baseDefsSvg.slice(0, closeIdx) +
    extraDefs.join("") +
    baseDefsSvg.slice(closeIdx)
  );
}

export function finalizeSvg(
  spec: ChartSpec,
  frame: ThemeFrameResult,
  extraDefs: readonly string[],
  bodySvg: string,
  telemetryPartial: Omit<RenderTelemetry, "width" | "height">,
  compact: boolean,
): RenderResult {
  const sep = compact ? "" : "\n";
  const defs = mergeDefs(frame.defsSvg, extraDefs);
  const styleBlock =
    frame.styleCss.length > 0 ? `<style>${frame.styleCss}</style>` : "";
  const parts = [
    frame.svgPrefix,
    defs,
    styleBlock,
    frame.backdropSvg,
    frame.chromeFrontSvg,
    frame.headerSvg,
    bodySvg,
    frame.footerSvg,
    "</svg>",
  ].filter((p) => p.length > 0);
  const svg = parts.join(sep);

  const telemetry: RenderTelemetry = {
    width: frame.boxes.width,
    height: frame.boxes.height,
    ...telemetryPartial,
  };
  const lint = lintChart(spec, telemetry);
  const concreteId: ConcreteThemeId = frame.theme.id;

  return {
    format: "svg",
    content: svg,
    svg,
    width: frame.boxes.width,
    height: frame.boxes.height,
    theme: concreteId,
    chartType: spec.type,
    adaptiveDark: frame.adaptiveDark,
    lint,
    telemetry,
    bytes: utf8ByteLength(svg),
    idPrefix: frame.idPrefix,
  };
}
