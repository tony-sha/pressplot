import {
  PressPlotError,
  type Annotation2DInput,
  type AnnotationSpec,
  type AxisFormat,
  type ChartSpec,
  type ConcreteThemeId,
  type DataRow,
  type DatumValue,
  type LintFinding,
  type Rect,
  type RenderTelemetry,
  type ReportLocale,
  type ThemeFrameResult,
  type ThemeId,
  type ThemeTokens,
} from "../../../types/index.js";
import { resolveTheme, type ResolvedTheme } from "../../../themes/index.js";
import { lintChart } from "../../../linter/index.js";
import {
  isSafeHexColor,
  normalizeHex6,
} from "../../../utils/escape.js";
import {
  fmtCoord,
  formatValue,
  normalizeZero,
  parseStrictNumber,
} from "../../../utils/number-format.js";
import {
  detectTimeColumn,
  formatTimeTick,
  parseIsoTime,
  type TimeGranularity,
} from "../../../utils/time.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import { solveLabels2D, type ObstacleSegment } from "../../../layout/collision-2d.js";
import { el, text, tspan } from "../../svg-builder.js";
import { haloAttrs } from "../../chrome.js";

export const MAX_ROWS = 10_000;
export const MAX_SERIES = 50;
export const MAX_ANNOTATIONS = 24;
export const MIN_WIDTH = 320;
export const MAX_WIDTH = 2400;
export const MIN_HEIGHT = 220;
export const MAX_HEIGHT = 2400;

export interface CoreChartRendererContext {
  theme?: ThemeId;
  adaptiveDark?: boolean;
  width?: number;
  height?: number;
  compact?: boolean;
  hashSeed?: string;
  locale?: ReportLocale;
}

export interface CoreChartRenderOutput {
  svg: string;
  width: number;
  height: number;
  theme: ConcreteThemeId;
  adaptiveDark: boolean;
  idPrefix: string;
  telemetry: RenderTelemetry;
  findings: LintFinding[];
  decimatedRatio?: number;
}

export type CoreChartRenderer = (
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
) => CoreChartRenderOutput;

/**
 * Safely reads an own property from a data row (avoids prototype pollution reads).
 */
export function getCell(row: DataRow, field: string): DatumValue {
  if (!Object.prototype.hasOwnProperty.call(row, field)) {
    return undefined;
  }
  return row[field];
}

export function isNullishCell(value: DatumValue): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string" && value.trim().length === 0) return true;
  return false;
}

export function readCategory(row: DataRow, field: string): string | null {
  const val = getCell(row, field);
  if (val === null || val === undefined) return null;
  if (typeof val === "string") {
    const t = val.trim();
    return t.length > 0 ? t : null;
  }
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(normalizeZero(val)) : null;
  }
  return null;
}

export function requireField(spec: ChartSpec, field: string | undefined, name: string): string {
  if (!field || typeof field !== "string" || field.trim().length === 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Chart "${spec.type}" requires encoding field "${name}".`,
      { field: name },
    );
  }
  return field;
}

export function validateBaseSpec(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): {
  width: number;
  height?: number;
  compact: boolean;
  resolved: ResolvedTheme;
  palette: readonly string[];
  highlightSet: Set<string>;
} {
  if (!Array.isArray(spec.data) || spec.data.length === 0) {
    throw new PressPlotError("EMPTY_DATA", "Chart data must be a non-empty array.", {
      field: "data",
    });
  }
  if (spec.data.length > MAX_ROWS) {
    throw new PressPlotError(
      "PAYLOAD_TOO_LARGE",
      `Row count (${spec.data.length}) exceeds maximum limit of ${MAX_ROWS}.`,
      { field: "data" },
    );
  }

  const rawWidth = ctx?.width ?? spec.width ?? 800;
  if (typeof rawWidth !== "number" || !Number.isFinite(rawWidth) || rawWidth < MIN_WIDTH || rawWidth > MAX_WIDTH) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Chart width must be between ${MIN_WIDTH} and ${MAX_WIDTH}, received ${String(rawWidth)}.`,
      { field: "width" },
    );
  }

  const rawHeight = ctx?.height ?? spec.height;
  if (rawHeight !== undefined) {
    if (
      typeof rawHeight !== "number" ||
      !Number.isFinite(rawHeight) ||
      rawHeight < MIN_HEIGHT ||
      rawHeight > MAX_HEIGHT
    ) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Chart height must be between ${MIN_HEIGHT} and ${MAX_HEIGHT}, received ${String(rawHeight)}.`,
        { field: "height" },
      );
    }
  }

  if (spec.annotations && spec.annotations.length > MAX_ANNOTATIONS) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Annotation count (${spec.annotations.length}) exceeds maximum of ${MAX_ANNOTATIONS}.`,
      { field: "annotations" },
    );
  }

  const resolved = resolveTheme(
    ctx?.theme ?? spec.theme ?? "editorial",
    ctx?.adaptiveDark ?? spec.adaptiveDark,
  );

  let palette: readonly string[] = resolved.theme.palette;
  if (spec.palette && spec.palette.length > 0) {
    const cleaned: string[] = [];
    for (let i = 0; i < spec.palette.length; i++) {
      const c = spec.palette[i]!;
      if (typeof c !== "string" || !isSafeHexColor(c)) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid hex color "${String(c)}" in palette. Only #RGB or #RRGGBB is allowed.`,
          { field: "palette" },
        );
      }
      cleaned.push(normalizeHex6(c)!);
    }
    palette = cleaned;
  }

  const highlightSet = new Set<string>();
  if (typeof spec.highlight === "string" && spec.highlight.trim().length > 0) {
    highlightSet.add(spec.highlight.trim());
  } else if (Array.isArray(spec.highlight)) {
    for (let i = 0; i < spec.highlight.length; i++) {
      const h = spec.highlight[i];
      if (typeof h === "string" && h.trim().length > 0) {
        highlightSet.add(h.trim());
      }
    }
  }

  return {
    width: Math.round(rawWidth),
    height: rawHeight !== undefined ? Math.round(rawHeight) : undefined,
    compact: Boolean(ctx?.compact),
    resolved,
    palette,
    highlightSet,
  };
}

export function getSeriesLabel(spec: ChartSpec, rawKey: string): string {
  if (
    spec.seriesLabels &&
    Object.prototype.hasOwnProperty.call(spec.seriesLabels, rawKey)
  ) {
    const override = spec.seriesLabels[rawKey];
    if (typeof override === "string" && override.length > 0) {
      return override;
    }
  }
  return rawKey;
}

export function humanizeField(name: string): string {
  return name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function seriesColor(palette: readonly string[], index: number): string {
  if (palette.length === 0) return "#1F5A7A";
  const i = ((index % palette.length) + palette.length) % palette.length;
  return palette[i]!;
}

export function aggregateNumeric(
  values: readonly number[],
  mode: "sum" | "mean",
): number {
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    total += values[i]!;
  }
  return normalizeZero(mode === "mean" ? total / values.length : total);
}

export function requireSeriesLimit(count: number): void {
  if (count > MAX_SERIES) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Series count (${count}) exceeds maximum limit of ${MAX_SERIES}.`,
      { field: "series" },
    );
  }
}

export function applyCategoryOrder(
  encountered: readonly string[],
  spec: ChartSpec,
  findings: LintFinding[],
): string[] {
  const order = spec.xAxis?.order;
  if (!order || order.length === 0) {
    return [...encountered];
  }
  const present = new Set(encountered);
  const seen = new Set<string>();
  const ordered: string[] = [];
  let ignoredCount = 0;

  for (let i = 0; i < order.length; i++) {
    const key = order[i]!;
    if (present.has(key) && !seen.has(key)) {
      ordered.push(key);
      seen.add(key);
    } else if (!present.has(key)) {
      ignoredCount++;
    }
  }

  let appendedCount = 0;
  for (let i = 0; i < encountered.length; i++) {
    const key = encountered[i]!;
    if (!seen.has(key)) {
      ordered.push(key);
      seen.add(key);
      appendedCount++;
    }
  }

  if (appendedCount > 0) {
    findings.push({
      ruleId: "order-missing-categories",
      severity: "info",
      field: "xAxis.order",
      message: `${appendedCount} data categor${appendedCount === 1 ? "y was" : "ies were"} missing from xAxis.order and appended in encounter order.`,
    });
  }
  if (ignoredCount > 0) {
    findings.push({
      ruleId: "order-unused-entries",
      severity: "info",
      field: "xAxis.order",
      message: `${ignoredCount} entr${ignoredCount === 1 ? "y" : "ies"} in xAxis.order did not appear in data and were ignored.`,
    });
  }

  return ordered;
}

export interface DetectedXAxis {
  mode: "category" | "number" | "time";
  granularity: TimeGranularity | null;
}

/**
 * Resolves X axis type precedence: explicit `xAxis.type` > numeric > strict UTC time > category.
 */
export function detectXAxisMode(
  rawValues: readonly DatumValue[],
  spec: ChartSpec,
  treatYearsAsTime: boolean,
): DetectedXAxis {
  const explicit = spec.xAxis?.type;
  if (explicit === "category" || explicit === "number" || explicit === "time") {
    if (explicit === "time") {
      const timeInfo = detectTimeColumn(rawValues);
      return { mode: "time", granularity: timeInfo.granularity ?? "day" };
    }
    return { mode: explicit, granularity: null };
  }

  let nonNullCount = 0;
  let allNumeric = true;
  let allYearInt = true;

  for (let i = 0; i < rawValues.length; i++) {
    const v = rawValues[i];
    if (isNullishCell(v)) continue;
    nonNullCount++;
    const num = parseStrictNumber(v);
    if (num === null) {
      allNumeric = false;
      allYearInt = false;
    } else if (!(Number.isInteger(num) && num >= 1900 && num <= 2100)) {
      allYearInt = false;
    }
  }

  if (nonNullCount === 0) {
    return { mode: "category", granularity: null };
  }

  if (allNumeric) {
    if (treatYearsAsTime && allYearInt) {
      return { mode: "time", granularity: "year" };
    }
    return { mode: "number", granularity: null };
  }

  const timeInfo = detectTimeColumn(rawValues);
  if (timeInfo.isTime) {
    return { mode: "time", granularity: timeInfo.granularity ?? "day" };
  }

  return { mode: "category", granularity: null };
}

export function formatAxisNumber(
  value: number,
  axis: ChartSpec["yAxis"] | ChartSpec["xAxis"],
): string {
  const fmt: AxisFormat = axis?.format ?? "auto";
  return formatValue(value, fmt, {
    prefix: axis?.prefix,
    suffix: axis?.suffix,
    unicodeMinus: true,
  });
}

export function formatXValue(
  value: number,
  mode: "number" | "time",
  granularity: TimeGranularity | null,
  spanMs: number,
  spec: ChartSpec,
): string {
  if (mode === "time") {
    return formatTimeTick(value, granularity ?? "day", spanMs);
  }
  return formatAxisNumber(value, spec.xAxis);
}

/**
 * Computes required left gutter width from formatted Y tick labels and optional Y axis label.
 */
export function estimateLeftGutter(
  labels: readonly string[],
  theme: ThemeTokens,
  axisLabel?: string,
  minPad = 48,
): number {
  let maxW = 0;
  for (let i = 0; i < labels.length; i++) {
    const w = measureText(labels[i]!, 10.5, { fontKind: theme.bodyFontKind });
    if (w > maxW) maxW = w;
  }
  const extra = axisLabel ? 22 : 0;
  return Math.max(minPad, Math.ceil(maxW + 16 + extra));
}

/**
 * Computes a nice sequence of numeric/time X ticks clamped to `[min, max]`.
 */
export function computeContinuousTicks(
  min: number,
  max: number,
  targetCount: number,
): number[] {
  const count = Math.max(2, Math.min(12, Math.round(targetCount)));
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return [min];
  }
  const ticks: number[] = [];
  for (let i = 0; i < count; i++) {
    ticks.push(min + ((max - min) * i) / (count - 1));
  }
  return ticks;
}

/**
 * Draws wrapped top legend rows starting inside `frame.boxes.legendBox`.
 */
export function renderTopLegend(
  items: readonly { label: string; color: string; hatchFill?: string }[],
  frame: ThemeFrameResult,
): string {
  if (items.length === 0 || frame.boxes.legendBox.height <= 0) return "";
  const { legendBox } = frame.boxes;
  const theme = frame.theme;
  const fontSize = 11;
  const swatchW = 10;
  const itemGap = 16;
  const rowH = 18;
  const parts: string[] = [];

  let curX = legendBox.x;
  let curY = legendBox.y + 4;

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const labelW = measureText(item.label, fontSize, { fontKind: theme.bodyFontKind });
    const itemW = swatchW + 6 + labelW;
    if (curX > legendBox.x && curX + itemW > legendBox.x + legendBox.width) {
      curX = legendBox.x;
      curY += rowH;
    }
    const fillVal = item.hatchFill ?? item.color;
    parts.push(
      el("rect", {
        x: fmtCoord(curX),
        y: fmtCoord(curY + 1),
        width: swatchW,
        height: 8,
        rx: 1.5,
        fill: fillVal,
        stroke: theme.supportsHatch ? theme.ink : undefined,
        "stroke-width": theme.supportsHatch ? 0.7 : undefined,
        class: theme.supportsHatch ? undefined : `pp-s${i}`,
      }),
      text(item.label, {
        x: fmtCoord(curX + swatchW + 5),
        y: fmtCoord(curY + 9),
        "font-family": theme.fontBody,
        "font-size": fontSize,
        fill: theme.secondary,
        class: "pp-secondary",
      }),
    );
    curX += itemW + itemGap;
  }

  return el("g", { class: "pp-legend" }, parts);
}

/**
 * Renders a standard horizontal value grid and Y-axis tick labels.
 */
export function renderHorizontalGridAndYAxis(
  ticks: readonly number[],
  yMap: (v: number) => number,
  plotBox: Rect,
  theme: ThemeTokens,
  formatFn: (v: number) => string,
  opts?: { boldZero?: boolean; axisLabel?: string },
): string {
  const parts: string[] = [];
  let hasZeroTick = false;

  for (let i = 0; i < ticks.length; i++) {
    const t = ticks[i]!;
    const py = yMap(t);
    const isZero = Math.abs(t) < 1e-9;
    if (isZero) hasZeroTick = true;

    parts.push(
      el("line", {
        x1: fmtCoord(plotBox.x),
        y1: fmtCoord(py),
        x2: fmtCoord(plotBox.x + plotBox.width),
        y2: fmtCoord(py),
        stroke: isZero && opts?.boldZero ? theme.ink : theme.grid,
        "stroke-width": isZero && opts?.boldZero ? 1.5 : 0.8,
        "stroke-dasharray": isZero ? undefined : theme.styleKind === "blueprint" ? "2 3" : undefined,
        class: isZero && opts?.boldZero ? "pp-ink-stroke" : "pp-grid",
      }),
      text(formatFn(t), {
        x: fmtCoord(plotBox.x - 8),
        y: fmtCoord(py + 3.5),
        "text-anchor": "end",
        "font-family": theme.fontMono,
        "font-size": 10,
        fill: isZero && opts?.boldZero ? theme.ink : theme.muted,
        class: isZero && opts?.boldZero ? "pp-ink" : "pp-muted",
      }),
    );
  }

  if (opts?.boldZero && !hasZeroTick) {
    const zeroY = yMap(0);
    if (zeroY >= plotBox.y - 1 && zeroY <= plotBox.y + plotBox.height + 1) {
      parts.push(
        el("line", {
          x1: fmtCoord(plotBox.x),
          y1: fmtCoord(zeroY),
          x2: fmtCoord(plotBox.x + plotBox.width),
          y2: fmtCoord(zeroY),
          stroke: theme.ink,
          "stroke-width": 1.6,
          class: "pp-ink-stroke",
        }),
      );
    }
  }

  if (opts?.axisLabel) {
    const cy = plotBox.y + plotBox.height / 2;
    const lx = Math.max(12, plotBox.x - 42);
    parts.push(
      text(opts.axisLabel, {
        x: fmtCoord(lx),
        y: fmtCoord(cy),
        "text-anchor": "middle",
        transform: `rotate(-90 ${fmtCoord(lx)} ${fmtCoord(cy)})`,
        "font-family": theme.fontBody,
        "font-size": 10.5,
        fill: theme.secondary,
        class: "pp-secondary",
      }),
    );
  }

  return el("g", { class: "pp-y-axis" }, parts);
}

export function emphasisColor(
  theme: ThemeTokens,
  emphasis?: AnnotationSpec["emphasis"],
): string {
  if (emphasis === "alert") return theme.negative;
  if (emphasis === "muted") return theme.muted;
  return theme.accent;
}

export interface AnnotationRenderResult {
  underlaySvg: string;
  overlaySvg: string;
  droppedCount: number;
}

/**
 * Renders reference-line, highlight-band, and 2D octant callout annotations
 * strictly clamped inside the viewBox bounds.
 */
export function renderAnnotations(
  annotations: readonly AnnotationSpec[] | undefined,
  opts: {
    plotBox: Rect;
    viewBounds: Rect;
    theme: ThemeTokens;
    resolveX: (x: string | number) => number | null;
    resolveY: (y: number) => number;
    obstacles?: readonly { x: number; y: number }[];
    segments?: readonly ObstacleSegment[];
    reserved?: readonly Rect[];
  },
): AnnotationRenderResult {
  if (!annotations || annotations.length === 0) {
    return { underlaySvg: "", overlaySvg: "", droppedCount: 0 };
  }

  const { plotBox, viewBounds, theme } = opts;
  const underlayParts: string[] = [];
  const overlayParts: string[] = [];
  const calloutInputs: Annotation2DInput[] = [];
  const reserved: Rect[] = opts.reserved ? [...opts.reserved] : [];

  for (let i = 0; i < annotations.length; i++) {
    const ann = annotations[i]!;
    const kind = ann.kind ?? "callout";
    const color = emphasisColor(theme, ann.emphasis);

    if (kind === "highlight-band") {
      const x1Raw = opts.resolveX(ann.x);
      const x2Raw = ann.xEnd !== undefined ? opts.resolveX(ann.xEnd) : x1Raw;
      if (x1Raw !== null && x2Raw !== null) {
        const bx = Math.min(x1Raw, x2Raw);
        const bw = Math.max(4, Math.abs(x2Raw - x1Raw));
        underlayParts.push(
          el("rect", {
            x: fmtCoord(bx),
            y: fmtCoord(plotBox.y),
            width: fmtCoord(bw),
            height: fmtCoord(plotBox.height),
            fill: color,
            opacity: theme.isDark ? 0.14 : 0.1,
          }),
        );
        const labelX = Math.max(plotBox.x + 4, Math.min(plotBox.x + plotBox.width - 4, bx + bw / 2));
        const labelY = plotBox.y + 12;
        const trunc = truncateText(ann.text, Math.max(40, plotBox.width * 0.4), 9.5, {
          fontKind: theme.bodyFontKind,
        });
        overlayParts.push(
          text(trunc.text, {
            x: fmtCoord(labelX),
            y: fmtCoord(labelY),
            "text-anchor": "middle",
            "font-family": theme.fontBody,
            "font-size": 9.5,
            "font-weight": 600,
            fill: color,
            ...haloAttrs(theme, 2.6),
          }),
        );
        reserved.push({
          x: labelX - trunc.width / 2 - 2,
          y: labelY - 10,
          width: trunc.width + 4,
          height: 14,
        });
      }
      continue;
    }

    if (kind === "reference-line") {
      const hasY = typeof ann.y === "number" && Number.isFinite(ann.y);
      const px = hasY ? null : opts.resolveX(ann.x);
      if (hasY) {
        const py = opts.resolveY(ann.y!);
        if (py >= plotBox.y - 2 && py <= plotBox.y + plotBox.height + 2) {
          underlayParts.push(
            el("line", {
              x1: fmtCoord(plotBox.x),
              y1: fmtCoord(py),
              x2: fmtCoord(plotBox.x + plotBox.width),
              y2: fmtCoord(py),
              stroke: color,
              "stroke-width": 1.1,
              "stroke-dasharray": "4 3",
            }),
          );
          const lx = plotBox.x + plotBox.width - 4;
          const ly = Math.max(plotBox.y + 11, py - 4);
          const trunc = truncateText(ann.text, Math.max(40, plotBox.width * 0.45), 9.5, {
            fontKind: theme.bodyFontKind,
          });
          overlayParts.push(
            text(trunc.text, {
              x: fmtCoord(lx),
              y: fmtCoord(ly),
              "text-anchor": "end",
              "font-family": theme.fontBody,
              "font-size": 9.5,
              "font-weight": 600,
              fill: color,
              ...haloAttrs(theme, 2.6),
            }),
          );
          reserved.push({
            x: lx - trunc.width - 2,
            y: ly - 10,
            width: trunc.width + 4,
            height: 14,
          });
        }
      } else if (px !== null && px >= plotBox.x - 2 && px <= plotBox.x + plotBox.width + 2) {
        underlayParts.push(
          el("line", {
            x1: fmtCoord(px),
            y1: fmtCoord(plotBox.y),
            x2: fmtCoord(px),
            y2: fmtCoord(plotBox.y + plotBox.height),
            stroke: color,
            "stroke-width": 1.1,
            "stroke-dasharray": "4 3",
          }),
        );
        const ly = plotBox.y + 12;
        const anchor = px > plotBox.x + plotBox.width * 0.72 ? "end" : "start";
        const lx = anchor === "end" ? px - 4 : px + 4;
        const trunc = truncateText(ann.text, Math.max(40, plotBox.width * 0.35), 9.5, {
          fontKind: theme.bodyFontKind,
        });
        overlayParts.push(
          text(trunc.text, {
            x: fmtCoord(lx),
            y: fmtCoord(ly),
            "text-anchor": anchor,
            "font-family": theme.fontBody,
            "font-size": 9.5,
            "font-weight": 600,
            fill: color,
            ...haloAttrs(theme, 2.6),
          }),
        );
        reserved.push({
          x: anchor === "end" ? lx - trunc.width - 2 : lx - 2,
          y: ly - 10,
          width: trunc.width + 4,
          height: 14,
        });
      }
      continue;
    }

    // callout
    const px = opts.resolveX(ann.x);
    if (px === null) continue;
    const py =
      typeof ann.y === "number" && Number.isFinite(ann.y)
        ? opts.resolveY(ann.y)
        : plotBox.y + plotBox.height * 0.35;
    calloutInputs.push({
      id: ann.id ?? `callout-${i}`,
      anchorX: px,
      anchorY: py,
      text: ann.text,
      subtext: ann.subtext,
      fontSize: 10,
      priority: 100 - i,
      kind: "callout",
      emphasis: ann.emphasis,
    });
  }

  let droppedCount = 0;
  if (calloutInputs.length > 0) {
    const solved = solveLabels2D(calloutInputs, {
      bounds: viewBounds,
      reserved,
      obstacles: opts.obstacles,
      segments: opts.segments,
      fontSize: 10,
      fontKind: theme.bodyFontKind,
      maxLabelWidth: Math.min(180, plotBox.width * 0.42),
    });
    droppedCount = solved.droppedCount;
    for (let i = 0; i < solved.placed.length; i++) {
      const p = solved.placed[i]!;
      const color = emphasisColor(theme, p.emphasis);
      if (p.leaderPath) {
        overlayParts.push(
          el("path", {
            d: p.leaderPath,
            fill: "none",
            stroke: color,
            "stroke-width": 1,
            opacity: 0.85,
          }),
        );
      }
      overlayParts.push(
        el("circle", {
          cx: fmtCoord(p.anchorX),
          cy: fmtCoord(p.anchorY),
          r: 2.8,
          fill: color,
          stroke: theme.paper,
          "stroke-width": 1.2,
        }),
      );
      overlayParts.push(
        el("rect", {
          x: fmtCoord(p.box.x),
          y: fmtCoord(p.box.y),
          width: fmtCoord(p.box.width),
          height: fmtCoord(p.box.height),
          rx: 3,
          fill: theme.paper2,
          stroke: color,
          "stroke-width": 0.9,
          opacity: 0.96,
        }),
      );
      const tspans: string[] = [];
      for (let li = 0; li < p.lines.length; li++) {
        tspans.push(
          tspan(p.lines[li]!, {
            x: fmtCoord(p.textX),
            dy: li === 0 ? 0 : p.lineHeight,
          }),
        );
      }
      overlayParts.push(
        el(
          "text",
          {
            x: fmtCoord(p.textX),
            y: fmtCoord(p.textY + 1),
            "text-anchor": p.textAnchor,
            "font-family": theme.fontBody,
            "font-size": 10,
            "font-weight": 600,
            fill: theme.ink,
            class: "pp-ink",
          },
          tspans,
        ),
      );
      if (p.subtextLines && p.subtextLines.length > 0) {
        const subY = p.textY + 1 + p.lines.length * p.lineHeight;
        const subSpans = p.subtextLines.map((line, li) =>
          tspan(line, {
            x: fmtCoord(p.textX),
            dy: li === 0 ? 0 : Math.round(9 * 1.25),
          }),
        );
        overlayParts.push(
          el(
            "text",
            {
              x: fmtCoord(p.textX),
              y: fmtCoord(subY),
              "text-anchor": p.textAnchor,
              "font-family": theme.fontBody,
              "font-size": 9,
              fill: theme.muted,
              class: "pp-muted",
            },
            subSpans,
          ),
        );
      }
    }
  }

  return {
    underlaySvg: underlayParts.length > 0 ? el("g", { class: "pp-annotations-bg" }, underlayParts) : "",
    overlaySvg: overlayParts.length > 0 ? el("g", { class: "pp-annotations-fg" }, overlayParts) : "",
    droppedCount,
  };
}

/**
 * Assembles the final complete SVG document from a ThemeFrameResult and body content.
 */
export function assembleSvg(
  frame: ThemeFrameResult,
  bodySvg: string,
  compact: boolean,
): string {
  const sep = compact ? "" : "\n";
  const parts: string[] = [frame.svgPrefix];
  if (frame.styleCss) {
    parts.push(`<style>${frame.styleCss}</style>`);
  }
  parts.push(frame.defsSvg, frame.backdropSvg, frame.chromeFrontSvg, frame.headerSvg);
  if (bodySvg) {
    parts.push(bodySvg);
  }
  if (frame.footerSvg) {
    parts.push(frame.footerSvg);
  }
  parts.push("</svg>");
  return parts.join(sep);
}

/**
 * Merges static lint findings with runtime renderer findings without duplicates.
 */
export function finalizeFindings(
  spec: ChartSpec,
  telemetry: RenderTelemetry,
  extraFindings: readonly LintFinding[],
  decimatedRatio?: number,
): LintFinding[] {
  const report = lintChart(spec, telemetry, { decimatedRatio });
  const seen = new Set<string>();
  const merged: LintFinding[] = [];

  for (let i = 0; i < report.findings.length; i++) {
    const f = report.findings[i]!;
    const key = `${f.ruleId}|${f.rowIndex ?? ""}|${f.field ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(f);
    }
  }

  for (let i = 0; i < extraFindings.length; i++) {
    const f = extraFindings[i]!;
    const key = `${f.ruleId}|${f.rowIndex ?? ""}|${f.field ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(f);
    }
  }

  return merged;
}

/**
 * Parses a time string or numeric year safely into epoch ms for X-axis plotting.
 */
export function parseTimeValue(val: DatumValue, treatYearsAsTime: boolean): number | null {
  if (typeof val === "number" && Number.isFinite(val)) {
    if (treatYearsAsTime && Number.isInteger(val) && val >= 1900 && val <= 2100) {
      return Date.UTC(val, 0, 1);
    }
    return null;
  }
  if (typeof val === "string") {
    const parsed = parseIsoTime(val);
    return parsed ? parsed.ms : null;
  }
  return null;
}

/**
 * Computes a padded continuous X domain handling single-point / constant X domains safely.
 */
export function padContinuousDomain(
  min: number,
  max: number,
  isTime: boolean,
): [number, number] {
  if (min === max) {
    if (isTime) {
      const pad = 86_400_000; // 1 day symmetric UTC pad
      return [min - pad, max + pad];
    }
    const pad = min === 0 ? 1 : Math.abs(min) * 0.1;
    return [min - pad, max + pad];
  }
  return [min, max];
}

/**
 * Builds a clean SVG attribute map for interactive data marks.
 */
export function tipAttrs(
  tip: string,
  seriesIdx?: number,
): Record<string, string | number | undefined> {
  return {
    "data-interactive": "true",
    "data-tip": tip,
    "data-series-idx": seriesIdx,
  };
}
