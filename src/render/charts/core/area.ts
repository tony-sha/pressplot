import {
  PressPlotError,
  type ChartSpec,
  type LintFinding,
  type RenderTelemetry,
} from "../../../types/index.js";
import { computeNiceScale, linearScale, resolvePercentClampBounds } from "../../../utils/nice-scale.js";
import {
  fmtCoord,
  formatValue,
  normalizeZero,
  parseStrictNumber,
} from "../../../utils/number-format.js";
import { parseIsoTime } from "../../../utils/time.js";
import { decimateXTicks } from "../../../layout/ticks.js";
import { el, text } from "../../svg-builder.js";
import {
  buildThemeFrame,
  risographContainerAttrs,
  risographOverprintAttrs,
  seriesFill,
} from "../../chrome.js";
import {
  aggregateNumeric,
  applyCategoryOrder,
  assembleSvg,
  computeContinuousTicks,
  detectXAxisMode,
  estimateLeftGutter,
  finalizeFindings,
  formatAxisNumber,
  formatXValue,
  getCell,
  getSeriesLabel,
  isNullishCell,
  padContinuousDomain,
  parseTimeValue,
  readCategory,
  renderAnnotations,
  renderHorizontalGridAndYAxis,
  renderTopLegend,
  requireField,
  requireSeriesLimit,
  seriesColor,
  tipAttrs,
  validateBaseSpec,
  type CoreChartRendererContext,
  type CoreChartRenderOutput,
} from "./shared.js";

const DEFAULT_SERIES_KEY = "__default__";

interface AreaPoint {
  xKey: string;
  xNumeric: number;
  y0: number;
  y1: number;
  rawY: number;
  valid: boolean;
}

export function renderArea(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): CoreChartRenderOutput {
  const { width, height, compact, resolved, palette, highlightSet } =
    validateBaseSpec(spec, ctx);
  const theme = resolved.theme;
  const xField = requireField(spec, spec.x, "x");
  const yField = requireField(spec, spec.y, "y");
  const yStartField = spec.yStart;
  const seriesField = spec.series;
  const stackMode = spec.stack ?? "none";
  const aggMode = spec.aggregate ?? "none";
  const findings: LintFinding[] = [];

  if (yStartField && (stackMode === "stacked" || stackMode === "percent")) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Area chart "yStart" range band is mutually exclusive with stack="${stackMode}".`,
      { field: "yStart" },
    );
  }

  const rawXValues = spec.data.map((row) => (row && typeof row === "object" ? getCell(row, xField) : undefined));
  const xModeInfo = detectXAxisMode(rawXValues, spec, true);
  const xMode = xModeInfo.mode;

  const seriesEncounter: string[] = [];
  const seriesSeen = new Set<string>();
  const xEncounter: string[] = [];
  const xSeen = new Set<string>();
  const xNumByKey = new Map<string, number>();

  interface CellBucket {
    ys: number[];
    starts: number[];
  }
  // Map<xKey, Map<seriesKey, CellBucket>>
  const buckets = new Map<string, Map<string, CellBucket>>();

  for (let i = 0; i < spec.data.length; i++) {
    const row = spec.data[i];
    if (!row || typeof row !== "object") {
      throw new PressPlotError("VALIDATION_ERROR", `Row ${i} must be an object.`, {
        rowIndex: i,
      });
    }
    const rawX = getCell(row, xField);
    const xKey = readCategory(row, xField);
    if (xKey === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing or invalid "${xField}" at row ${i}.`,
        { field: xField, rowIndex: i },
      );
    }

    let xNum = 0;
    if (xMode === "number") {
      const parsed = parseStrictNumber(rawX);
      if (parsed === null) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid numeric X value "${String(rawX)}" at row ${i}.`,
          { field: xField, rowIndex: i },
        );
      }
      xNum = parsed;
    } else if (xMode === "time") {
      const ms = parseTimeValue(rawX, true);
      if (ms === null) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid ISO-8601 UTC timestamp "${String(rawX)}" at row ${i}.`,
          { field: xField, rowIndex: i },
        );
      }
      xNum = ms;
    }

    const rawY = getCell(row, yField);
    let yVal: number | null = null;
    if (!isNullishCell(rawY)) {
      yVal = parseStrictNumber(rawY);
      if (yVal === null) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid numeric value "${String(rawY)}" for "${yField}" at row ${i}.`,
          { field: yField, rowIndex: i },
        );
      }
      if (stackMode === "percent" && yVal < 0) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Percent-stacked area charts reject negative values (${yVal}) at row ${i}.`,
          { field: yField, rowIndex: i },
        );
      }
    }

    let yStartVal: number | null = null;
    if (yStartField) {
      const rawStart = getCell(row, yStartField);
      if (!isNullishCell(rawStart)) {
        yStartVal = parseStrictNumber(rawStart);
        if (yStartVal === null) {
          throw new PressPlotError(
            "VALIDATION_ERROR",
            `Invalid numeric value "${String(rawStart)}" for "${yStartField}" at row ${i}.`,
            { field: yStartField, rowIndex: i },
          );
        }
      }
    }

    let sKey = DEFAULT_SERIES_KEY;
    if (seriesField) {
      const sVal = readCategory(row, seriesField);
      if (sVal === null) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Missing or invalid series "${seriesField}" at row ${i}.`,
          { field: seriesField, rowIndex: i },
        );
      }
      sKey = sVal;
    }

    if (!seriesSeen.has(sKey)) {
      seriesSeen.add(sKey);
      seriesEncounter.push(sKey);
      requireSeriesLimit(seriesEncounter.length);
    }
    if (!xSeen.has(xKey)) {
      xSeen.add(xKey);
      xEncounter.push(xKey);
      xNumByKey.set(xKey, xNum);
    }

    let sMap = buckets.get(xKey);
    if (!sMap) {
      sMap = new Map<string, CellBucket>();
      buckets.set(xKey, sMap);
    }
    let cell = sMap.get(sKey);
    if (!cell) {
      cell = { ys: [], starts: [] };
      sMap.set(sKey, cell);
    } else if (aggMode === "none") {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Duplicate (x="${xKey}", series="${sKey === DEFAULT_SERIES_KEY ? "" : sKey}") at row ${i}. Set aggregate to "sum" or "mean".`,
        { field: xField, rowIndex: i },
      );
    }

    if (yVal !== null) cell.ys.push(yVal);
    if (yStartVal !== null) cell.starts.push(yStartVal);
  }

  // Sort X keys
  const orderedXKeys =
    xMode === "category"
      ? applyCategoryOrder(xEncounter, spec, findings)
      : [...xEncounter].sort((a, b) => (xNumByKey.get(a) ?? 0) - (xNumByKey.get(b) ?? 0));

  const xNumericByKey = new Map<string, number>();
  for (let i = 0; i < orderedXKeys.length; i++) {
    const key = orderedXKeys[i]!;
    xNumericByKey.set(key, xMode === "category" ? i : (xNumByKey.get(key) ?? i));
  }

  // Build aligned series geometry using dual posSum/negSum accumulators for stacked mode
  const seriesRuns = new Map<string, AreaPoint[]>();
  for (let si = 0; si < seriesEncounter.length; si++) {
    seriesRuns.set(seriesEncounter[si]!, []);
  }

  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let pointCount = 0;
  let zeroSumSlices = 0;

  for (let xi = 0; xi < orderedXKeys.length; xi++) {
    const xKey = orderedXKeys[xi]!;
    const xNum = xNumericByKey.get(xKey)!;
    if (xNum < minX) minX = xNum;
    if (xNum > maxX) maxX = xNum;

    const sMap = buckets.get(xKey)!;

    // Pre-sum slice for percent mode
    let sliceTotal = 0;
    if (stackMode === "percent") {
      for (let si = 0; si < seriesEncounter.length; si++) {
        const cell = sMap.get(seriesEncounter[si]!);
        if (cell && cell.ys.length > 0) {
          sliceTotal += aggregateNumeric(cell.ys, aggMode === "mean" ? "mean" : "sum");
        }
      }
      if (sliceTotal === 0) zeroSumSlices++;
    }

    let posAcc = 0;
    let negAcc = 0;

    for (let si = 0; si < seriesEncounter.length; si++) {
      const sKey = seriesEncounter[si]!;
      const cell = sMap.get(sKey);
      const arr = seriesRuns.get(sKey)!;

      if (!cell || cell.ys.length === 0 || (yStartField && cell.starts.length === 0)) {
        arr.push({ xKey, xNumeric: xNum, y0: 0, y1: 0, rawY: 0, valid: false });
        continue;
      }

      const rawY =
        cell.ys.length === 1
          ? cell.ys[0]!
          : aggregateNumeric(cell.ys, aggMode === "mean" ? "mean" : "sum");
      pointCount++;

      let y0 = 0;
      let y1 = rawY;
      if (yStartField) {
        const sVal =
          cell.starts.length === 1
            ? cell.starts[0]!
            : aggregateNumeric(cell.starts, aggMode === "mean" ? "mean" : "sum");
        y0 = Math.min(sVal, rawY);
        y1 = Math.max(sVal, rawY);
      } else if (stackMode === "percent") {
        const pct = sliceTotal > 0 ? (rawY / sliceTotal) * 100 : 0;
        y0 = posAcc;
        y1 = posAcc + pct;
        posAcc = y1;
      } else if (stackMode === "stacked") {
        // Dual positive/negative accumulators match bar.ts
        if (rawY >= 0) {
          y0 = posAcc;
          y1 = posAcc + rawY;
          posAcc = y1;
        } else {
          y0 = negAcc + rawY;
          y1 = negAcc;
          negAcc = y0;
        }
      } else {
        y0 = Math.min(0, rawY);
        y1 = Math.max(0, rawY);
      }

      if (y0 < minY) minY = y0;
      if (y1 > maxY) maxY = y1;

      arr.push({
        xKey,
        xNumeric: xNum,
        y0: normalizeZero(y0),
        y1: normalizeZero(y1),
        rawY: normalizeZero(rawY),
        valid: true,
      });
    }
  }

  if (pointCount === 0 || !Number.isFinite(minY)) {
    throw new PressPlotError(
      "EMPTY_DATA",
      "Area chart contains no valid numeric values.",
      { field: yField },
    );
  }
  if (zeroSumSlices > 0) {
    findings.push({
      ruleId: "percent-zero-sum",
      severity: "info",
      message: `${zeroSumSlices} X slice(s) had zero sum in percent-stacked area and rendered at 0%.`,
    });
  }

  const rawDataMinY = minY;
  const rawDataMaxY = maxY;
  const includeZero =
    stackMode === "percent" ? true : yStartField ? false : (spec.yAxis?.includeZero ?? true);
  let hasExpMinY = false;
  let hasExpMaxY = false;
  let clampBounds: { min?: number; max?: number } | undefined;
  if (stackMode === "percent") {
    minY = 0;
    maxY = 100;
    hasExpMinY = true;
    hasExpMaxY = true;
    clampBounds = { min: 0, max: 100 };
  } else {
    hasExpMinY = spec.yAxis?.min !== undefined && Number.isFinite(spec.yAxis.min);
    hasExpMaxY = spec.yAxis?.max !== undefined && Number.isFinite(spec.yAxis.max);
    if (hasExpMinY) minY = spec.yAxis!.min!;
    if (hasExpMaxY) maxY = spec.yAxis!.max!;
    clampBounds = resolvePercentClampBounds(spec.yAxis, rawDataMinY, rawDataMaxY);
  }

  const yScale = computeNiceScale(minY, maxY, {
    includeZero,
    tickCount: spec.yAxis?.tickCount ?? 5,
    hasExplicitMin: hasExpMinY,
    hasExplicitMax: hasExpMaxY,
    clampBounds,
  });

  const [paddedMinX, paddedMaxX] = padContinuousDomain(minX, maxX, xMode === "time");
  const formatY = (v: number): string =>
    stackMode === "percent" && !spec.yAxis?.format
      ? formatValue(v, "percent", { unicodeMinus: true })
      : formatAxisNumber(v, spec.yAxis);

  const leftGutterW = estimateLeftGutter(yScale.ticks.map(formatY), theme, spec.yAxis?.label);
  const hasMultipleSeries = Boolean(seriesField && seriesEncounter.length > 1);
  const legendItems = hasMultipleSeries
    ? seriesEncounter.map((s) => getSeriesLabel(spec, s))
    : [];

  const frame = buildThemeFrame({
    width,
    height,
    theme,
    adaptiveDark: resolved.adaptiveDark,
    darkTheme: resolved.darkTheme,
    kicker: spec.kicker,
    kickerTransform: spec.kickerTransform,
    title: spec.title,
    subtitle: spec.subtitle,
    source: spec.source,
    note: spec.note,
    caption: spec.caption,
    plate: spec.plate,
    legendItems,
    legendMode: hasMultipleSeries && spec.legend !== "none" ? "top" : "none",
    directLabels: false,
    leftGutterWidth: leftGutterW,
    bottomAxisHeight: spec.xAxis?.label ? 44 : 28,
    minPlotHeight: 210,
    hashSeed: ctx?.hashSeed,
    compact,
    locale: ctx?.locale,
  });

  const { plotBox } = frame.boxes;
  const idPrefix = frame.idPrefix;
  const hasHighlight = highlightSet.size > 0;
  const isRiso = theme.styleKind === "risograph";
  const isArchitect = theme.supportsHatch;

  const xMap = linearScale(paddedMinX, paddedMaxX, plotBox.x, plotBox.x + plotBox.width);
  const yMap = (v: number): number => yScale.map(v, plotBox.y + plotBox.height, plotBox.y);

  const bodyParts: string[] = [];
  if (hasMultipleSeries && spec.legend !== "none") {
    bodyParts.push(
      renderTopLegend(
        legendItems.map((label, idx) => ({
          label,
          color: seriesColor(palette, idx),
          hatchFill: isArchitect
            ? seriesFill(theme, idx, idPrefix, { spotlightAccent: hasHighlight })
            : undefined,
        })),
        frame,
      ),
    );
  }

  bodyParts.push(
    renderHorizontalGridAndYAxis(yScale.ticks, yMap, plotBox, theme, formatY, {
      boldZero: yScale.min < 0 && yScale.max > 0,
      axisLabel: spec.yAxis?.label,
    }),
  );

  // X ticks
  const xSpan = paddedMaxX - paddedMinX;
  const xTickInputs =
    xMode === "category"
      ? orderedXKeys.map((cat, idx) => ({ label: cat, x: xMap(idx) }))
      : computeContinuousTicks(paddedMinX, paddedMaxX, spec.xAxis?.tickCount ?? 6).map((v) => ({
          label: formatXValue(v, xMode, xModeInfo.granularity, xSpan, spec),
          x: xMap(v),
        }));
  const dec = decimateXTicks(xTickInputs, {
    fontSize: 10.5,
    fontKind: theme.bodyFontKind,
    minGap: 10,
  });

  const axisParts: string[] = [];
  for (let i = 0; i < dec.ticks.length; i++) {
    const tk = dec.ticks[i]!;
    axisParts.push(
      text(tk.label, {
        x: fmtCoord(tk.x),
        y: fmtCoord(plotBox.y + plotBox.height + 16),
        "text-anchor": "middle",
        "font-family": theme.fontBody,
        "font-size": 10.5,
        fill: theme.secondary,
        class: "pp-secondary",
      }),
    );
  }
  if (spec.xAxis?.label) {
    axisParts.push(
      text(spec.xAxis.label, {
        x: fmtCoord(plotBox.x + plotBox.width / 2),
        y: fmtCoord(plotBox.y + plotBox.height + 34),
        "text-anchor": "middle",
        "font-family": theme.fontBody,
        "font-size": 10.5,
        fill: theme.secondary,
        class: "pp-secondary",
      }),
    );
  }

  // Render contiguous runs for each series (breaking cleanly on null!)
  const areaParts: string[] = [];
  const strokeParts: string[] = [];
  const dotParts: string[] = [];
  const extraGradients: string[] = [];

  for (let si = 0; si < seriesEncounter.length; si++) {
    const sKey = seriesEncounter[si]!;
    const sLabel = getSeriesLabel(spec, sKey);
    const pts = seriesRuns.get(sKey)!;
    const isSpot =
      !hasHighlight || highlightSet.has(sKey) || highlightSet.has(sLabel);
    const baseColor = hasHighlight && !isSpot ? theme.neutral : seriesColor(palette, idxClamp(si));
    let fillAttr = baseColor;
    let fillOpacity = stackMode === "none" ? (theme.isDark ? 0.34 : 0.28) : isSpot ? 0.85 : 0.32;

    if (isArchitect) {
      fillAttr = seriesFill(theme, si, idPrefix, { spotlightAccent: hasHighlight && isSpot });
      fillOpacity = hasHighlight && !isSpot ? 0.35 : 1;
    } else if (stackMode === "none" && !isRiso && seriesEncounter.length === 1) {
      const gradId = `${idPrefix}-area-g${si}`;
      extraGradients.push(
        el("linearGradient", { id: gradId, x1: 0, y1: 0, x2: 0, y2: 1 }, [
          el("stop", { offset: "0%", "stop-color": baseColor, "stop-opacity": theme.isDark ? 0.42 : 0.34 }),
          el("stop", { offset: "100%", "stop-color": baseColor, "stop-opacity": 0.03 }),
        ]),
      );
      fillAttr = `url(#${gradId})`;
      fillOpacity = 1;
    }

    let run: AreaPoint[] = [];
    const flushRun = (): void => {
      if (run.length >= 2) {
        const topEdge = run.map(
          (p, k) => `${k === 0 ? "M" : "L"} ${fmtCoord(xMap(p.xNumeric))} ${fmtCoord(yMap(stackMode === "none" && !yStartField && p.rawY < 0 ? p.y0 : p.y1))}`,
        );
        const botEdge = [...run]
          .reverse()
          .map(
            (p) => `L ${fmtCoord(xMap(p.xNumeric))} ${fmtCoord(yMap(stackMode === "none" && !yStartField && p.rawY < 0 ? p.y1 : p.y0))}`,
          );
        const dPoly = `${topEdge.join(" ")} ${botEdge.join(" ")} Z`;
        areaParts.push(
          el("path", {
            d: dPoly,
            fill: fillAttr,
            "fill-opacity": isRiso ? undefined : fillOpacity,
            stroke: isArchitect ? theme.paper : undefined,
            "stroke-width": isArchitect ? 1.2 : undefined,
            class: isArchitect || fillAttr.startsWith("url(") ? undefined : `pp-s${si}`,
            ...(isRiso ? risographOverprintAttrs() : {}),
          }),
        );
        const dStroke = topEdge.join(" ");
        strokeParts.push(
          el("path", {
            d: dStroke,
            fill: "none",
            stroke: isArchitect ? theme.ink : baseColor,
            "stroke-width": isSpot && hasHighlight ? 2.2 : 1.7,
            "stroke-linejoin": "round",
            opacity: hasHighlight && !isSpot ? 0.38 : 1,
            class: isArchitect ? "pp-ink-stroke" : `pp-s${si}-stroke`,
          }),
        );
      } else if (run.length === 1) {
        const p = run[0]!;
        const cy = yMap(p.rawY < 0 && !yStartField && stackMode === "none" ? p.y0 : p.y1);
        dotParts.push(
          el("circle", {
            cx: fmtCoord(xMap(p.xNumeric)),
            cy: fmtCoord(cy),
            r: 3.5,
            fill: baseColor,
            stroke: theme.paper,
            "stroke-width": 1.2,
          }),
        );
      }
      run = [];
    };

    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]!;
      if (p.valid) {
        run.push(p);
        const py = yMap(p.rawY < 0 && !yStartField && stackMode === "none" ? p.y0 : p.y1);
        const tip = `${p.xKey}\n${seriesField ? `${sLabel}: ` : ""}${formatAxisNumber(p.rawY, spec.yAxis)}`;
        dotParts.push(
          el("circle", {
            cx: fmtCoord(xMap(p.xNumeric)),
            cy: fmtCoord(py),
            r: 5,
            fill: baseColor,
            "fill-opacity": 0,
            ...tipAttrs(tip, si),
          }),
        );
      } else {
        flushRun();
      }
    }
    flushRun();
  }

  if (extraGradients.length > 0) {
    bodyParts.unshift(el("defs", {}, extraGradients));
  }

  const xIdxMap = new Map<string, number>();
  for (let i = 0; i < orderedXKeys.length; i++) xIdxMap.set(orderedXKeys[i]!, i);
  const annRes = renderAnnotations(spec.annotations, {
    plotBox,
    viewBounds: {
      x: plotBox.x,
      y: plotBox.y,
      width: plotBox.width,
      height: plotBox.height,
    },
    theme,
    resolveX: (x) => {
      if (xMode === "category") {
        const idx = xIdxMap.get(String(x));
        return idx !== undefined ? xMap(idx) : null;
      }
      if (xMode === "time") {
        const ms = typeof x === "number" ? parseTimeValue(x, true) : parseIsoTime(x)?.ms ?? null;
        return ms !== null ? xMap(ms) : null;
      }
      const n = parseStrictNumber(x);
      return n !== null ? xMap(n) : null;
    },
    resolveY: yMap,
  });

  if (annRes.underlaySvg) bodyParts.push(annRes.underlaySvg);
  bodyParts.push(
    el(
      "g",
      {
        class: "pp-areas",
        ...(isRiso ? risographContainerAttrs() : {}),
      },
      [...areaParts, ...strokeParts, ...dotParts],
    ),
  );
  bodyParts.push(el("g", { class: "pp-axis" }, axisParts));
  if (annRes.overlaySvg) bodyParts.push(annRes.overlaySvg);

  const telemetry: RenderTelemetry = {
    width: frame.boxes.width,
    height: frame.boxes.height,
    seriesCount: seriesEncounter.length,
    pointCount,
    rowCount: spec.data.length,
    droppedLabels: annRes.droppedCount,
    demotedLegend: false,
    layoutPasses: 1,
    truncatedTexts: 0,
  };

  return {
    svg: assembleSvg(frame, bodyParts.join(compact ? "" : "\n"), compact),
    width: frame.boxes.width,
    height: frame.boxes.height,
    theme: theme.id,
    adaptiveDark: resolved.adaptiveDark,
    idPrefix,
    telemetry,
    findings: finalizeFindings(spec, telemetry, findings, dec.decimatedRatio),
    decimatedRatio: dec.decimatedRatio,
  };
}

function idxClamp(i: number): number {
  return Math.max(0, i);
}
