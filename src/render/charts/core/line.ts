import {
  PressPlotError,
  type ChartSpec,
  type Label1DInput,
  type LintFinding,
  type Rect,
  type RenderTelemetry,
} from "../../../types/index.js";
import { computeNiceScale, linearScale, resolvePercentClampBounds } from "../../../utils/nice-scale.js";
import {
  fmtCoord,
  parseStrictNumber,
} from "../../../utils/number-format.js";
import { parseIsoTime } from "../../../utils/time.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import { solveLabels1D } from "../../../layout/collision-1d.js";
import { decimateXTicks } from "../../../layout/ticks.js";
import type { ObstacleSegment } from "../../../layout/collision-2d.js";
import { el, text } from "../../svg-builder.js";
import {
  buildThemeFrame,
  haloAttrs,
  risographContainerAttrs,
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

interface LineDatum {
  xKey: string;
  xNumeric: number;
  y: number | null;
  yLow: number | null;
  yHigh: number | null;
}

export function renderLine(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): CoreChartRenderOutput {
  const { width, height, compact, resolved, palette, highlightSet } =
    validateBaseSpec(spec, ctx);
  const theme = resolved.theme;
  const xField = requireField(spec, spec.x, "x");
  const yField = requireField(spec, spec.y, "y");
  const seriesField = spec.series;
  const lowField = spec.yLow;
  const highField = spec.yHigh;
  const aggMode = spec.aggregate ?? "none";
  const findings: LintFinding[] = [];

  const rawXValues = spec.data.map((row) => (row && typeof row === "object" ? getCell(row, xField) : undefined));
  const xModeInfo = detectXAxisMode(rawXValues, spec, true);
  const xMode = xModeInfo.mode;

  const seriesEncounter: string[] = [];
  const seriesSeen = new Set<string>();
  const xEncounter: string[] = [];
  const xSeen = new Set<string>();

  interface BucketCell {
    ys: number[];
    lows: number[];
    highs: number[];
    xNum: number;
    hasNull: boolean;
  }

  const buckets = new Map<string, Map<string, BucketCell>>();

  for (let i = 0; i < spec.data.length; i++) {
    const row = spec.data[i];
    if (!row || typeof row !== "object") {
      throw new PressPlotError("VALIDATION_ERROR", `Row ${i} must be an object.`, {
        rowIndex: i,
      });
    }
    const rawX = getCell(row, xField);
    let xKey = readCategory(row, xField);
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
    }

    let yLow: number | null = null;
    let yHigh: number | null = null;
    if (lowField) {
      const rawLow = getCell(row, lowField);
      if (!isNullishCell(rawLow)) {
        yLow = parseStrictNumber(rawLow);
        if (yLow === null) {
          throw new PressPlotError(
            "VALIDATION_ERROR",
            `Invalid numeric value "${String(rawLow)}" for "${lowField}" at row ${i}.`,
            { field: lowField, rowIndex: i },
          );
        }
      }
    }
    if (highField) {
      const rawHigh = getCell(row, highField);
      if (!isNullishCell(rawHigh)) {
        yHigh = parseStrictNumber(rawHigh);
        if (yHigh === null) {
          throw new PressPlotError(
            "VALIDATION_ERROR",
            `Invalid numeric value "${String(rawHigh)}" for "${highField}" at row ${i}.`,
            { field: highField, rowIndex: i },
          );
        }
      }
    }
    if (yLow !== null && yHigh !== null && yLow > yHigh) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Confidence band lower bound (${yLow}) exceeds upper bound (${yHigh}) at row ${i}.`,
        { field: lowField, rowIndex: i },
      );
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
    }

    let sMap = buckets.get(sKey);
    if (!sMap) {
      sMap = new Map<string, BucketCell>();
      buckets.set(sKey, sMap);
    }
    let cell = sMap.get(xKey);
    if (!cell) {
      cell = { ys: [], lows: [], highs: [], xNum, hasNull: false };
      sMap.set(xKey, cell);
    } else if (aggMode === "none") {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Duplicate (x="${xKey}", series="${sKey === DEFAULT_SERIES_KEY ? "" : sKey}") at row ${i}. Set aggregate to "sum" or "mean".`,
        { field: xField, rowIndex: i },
      );
    }

    if (yVal === null) {
      cell.hasNull = true;
    } else {
      cell.ys.push(yVal);
    }
    if (yLow !== null) cell.lows.push(yLow);
    if (yHigh !== null) cell.highs.push(yHigh);
  }

  // Order category X values if categorical
  const orderedCats =
    xMode === "category"
      ? applyCategoryOrder(xEncounter, spec, findings)
      : xEncounter;
  const catIndexMap = new Map<string, number>();
  for (let i = 0; i < orderedCats.length; i++) {
    catIndexMap.set(orderedCats[i]!, i);
  }

  // Build ordered per-series arrays and compute global Y/X bounds
  const seriesPoints = new Map<string, LineDatum[]>();
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let pointCount = 0;

  for (let si = 0; si < seriesEncounter.length; si++) {
    const sKey = seriesEncounter[si]!;
    const sMap = buckets.get(sKey)!;
    const pts: LineDatum[] = [];

    for (const [xKey, cell] of sMap.entries()) {
      const y =
        cell.ys.length > 0
          ? cell.ys.length === 1
            ? cell.ys[0]!
            : aggregateNumeric(cell.ys, aggMode === "mean" ? "mean" : "sum")
          : null;
      const yLow =
        cell.lows.length > 0
          ? cell.lows.length === 1
            ? cell.lows[0]!
            : aggregateNumeric(cell.lows, "mean")
          : null;
      const yHigh =
        cell.highs.length > 0
          ? cell.highs.length === 1
            ? cell.highs[0]!
            : aggregateNumeric(cell.highs, "mean")
          : null;
      if (yLow !== null && yHigh !== null && yLow > yHigh) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Aggregated confidence band lower bound (${yLow}) exceeds upper bound (${yHigh}) for "${sKey}" at "${xKey}".`,
          { field: lowField },
        );
      }

      const xNumeric =
        xMode === "category" ? (catIndexMap.get(xKey) ?? 0) : cell.xNum;
      pts.push({ xKey, xNumeric, y, yLow, yHigh });

      if (xNumeric < minX) minX = xNumeric;
      if (xNumeric > maxX) maxX = xNumeric;
      if (y !== null) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        pointCount++;
      }
      if (yLow !== null && yLow < minY) minY = yLow;
      if (yHigh !== null && yHigh > maxY) maxY = yHigh;
    }

    pts.sort((a, b) => a.xNumeric - b.xNumeric);
    seriesPoints.set(sKey, pts);
  }

  if (pointCount === 0 || !Number.isFinite(minY)) {
    throw new PressPlotError(
      "EMPTY_DATA",
      "Line chart contains no finite numeric Y values.",
      { field: yField },
    );
  }

  const rawDataMinY = minY;
  const rawDataMaxY = maxY;
  const includeZero = spec.yAxis?.includeZero ?? false;
  const hasExpMinY = spec.yAxis?.min !== undefined && Number.isFinite(spec.yAxis.min);
  const hasExpMaxY = spec.yAxis?.max !== undefined && Number.isFinite(spec.yAxis.max);
  if (hasExpMinY) {
    minY = spec.yAxis!.min!;
  }
  if (hasExpMaxY) {
    maxY = spec.yAxis!.max!;
  }

  const yScale = computeNiceScale(minY, maxY, {
    includeZero,
    tickCount: spec.yAxis?.tickCount ?? 5,
    padFactor: 0.05,
    hasExplicitMin: hasExpMinY,
    hasExplicitMax: hasExpMaxY,
    clampBounds: resolvePercentClampBounds(spec.yAxis, rawDataMinY, rawDataMaxY),
  });

  const [paddedMinX, paddedMaxX] = padContinuousDomain(minX, maxX, xMode === "time");
  const isSingleX = minX === maxX;
  if (isSingleX) {
    findings.push({
      ruleId: "single-point-domain",
      severity: "info",
      message: "Single X value detected; domain was padded symmetrically to center the marker.",
    });
  }

  const formatY = (v: number): string => formatAxisNumber(v, spec.yAxis);
  const leftGutterW = estimateLeftGutter(yScale.ticks.map(formatY), theme, spec.yAxis?.label);

  const legendItems =
    seriesField && seriesEncounter.length > 0
      ? seriesEncounter.map((s) => getSeriesLabel(spec, s))
      : [];
  const hasMultipleSeries = seriesEncounter.length > 1;
  const wantDirect =
    spec.directLabels !== false &&
    spec.legend !== "top" &&
    spec.legend !== "none" &&
    Boolean(seriesField);

  let maxDirectLabelW = 0;
  const directLabelHeights: number[] = [];
  if (wantDirect) {
    for (let si = 0; si < seriesEncounter.length; si++) {
      const sKey = seriesEncounter[si]!;
      const label = getSeriesLabel(spec, sKey);
      const w = measureText(label, 11, { fontKind: theme.bodyFontKind, fontWeight: 600 });
      if (w > maxDirectLabelW) maxDirectLabelW = w;
      directLabelHeights.push(14);
    }
  }

  // Bounded 2-Pass frame (Pass 2 demotes to wrapped top legend if direct labels overflow)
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
    legendMode: spec.legend ?? "auto",
    directLabels: wantDirect,
    directLabelCount: wantDirect ? seriesEncounter.length : 0,
    directLabelMaxWidth: wantDirect ? Math.ceil(maxDirectLabelW + 24) : 0,
    directLabelHeights: wantDirect ? directLabelHeights : undefined,
    leftGutterWidth: leftGutterW,
    bottomAxisHeight: spec.xAxis?.label ? 44 : 28,
    minPlotHeight: 210,
    hashSeed: ctx?.hashSeed,
    compact,
    locale: ctx?.locale,
  });

  const { plotBox, rightGutter } = frame.boxes;
  const idPrefix = frame.idPrefix;
  const hasHighlight = highlightSet.size > 0;
  const isRiso = theme.styleKind === "risograph";

  const xMap = linearScale(paddedMinX, paddedMaxX, plotBox.x, plotBox.x + plotBox.width);
  const yMap = (v: number): number => yScale.map(v, plotBox.y + plotBox.height, plotBox.y);

  const legendEntries = legendItems.map((label, idx) => ({
    label,
    color: seriesColor(palette, idx),
  }));

  let demotedLegend = frame.legendMode === "top" && wantDirect;
  const layoutPasses = demotedLegend ? 2 : 1;
  const bodyParts: string[] = [];

  if (frame.legendMode === "top" && (hasMultipleSeries || legendEntries.length > 0)) {
    bodyParts.push(renderTopLegend(legendEntries, frame));
  }

  bodyParts.push(
    renderHorizontalGridAndYAxis(yScale.ticks, yMap, plotBox, theme, formatY, {
      boldZero: yScale.min < 0 && yScale.max > 0,
      axisLabel: spec.yAxis?.label,
    }),
  );

  // X ticks with smart decimation
  const xSpan = paddedMaxX - paddedMinX;
  const xTickInputs =
    xMode === "category"
      ? orderedCats.map((cat, idx) => ({ label: cat, x: xMap(idx) }))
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
      el("line", {
        x1: fmtCoord(tk.x),
        y1: fmtCoord(plotBox.y + plotBox.height),
        x2: fmtCoord(tk.x),
        y2: fmtCoord(plotBox.y + plotBox.height + 4),
        stroke: theme.ruleStrong,
        "stroke-width": 0.9,
        class: "pp-rule-strong",
      }),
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

  // Draw confidence bands, lines, markers, and gather obstacle segments
  const bandParts: string[] = [];
  const lineParts: string[] = [];
  const dotParts: string[] = [];
  const label1DInputs: Label1DInput[] = [];
  const endCoords = new Map<string, { x: number; y: number; color: string; isSpot: boolean }>();
  const obstacles: { x: number; y: number }[] = [];
  const segments: ObstacleSegment[] = [];

  // Render non-highlighted first so spotlight series sit on top
  const renderOrder = seriesEncounter.map((sKey, idx) => ({
    sKey,
    idx,
    isSpot:
      !hasHighlight ||
      highlightSet.has(sKey) ||
      highlightSet.has(getSeriesLabel(spec, sKey)),
  }));
  renderOrder.sort((a, b) => Number(a.isSpot) - Number(b.isSpot));

  for (let ri = 0; ri < renderOrder.length; ri++) {
    const { sKey, idx, isSpot } = renderOrder[ri]!;
    const pts = seriesPoints.get(sKey)!;
    const color = hasHighlight && !isSpot ? theme.neutral : seriesColor(palette, idx);
    const strokeOpacity = hasHighlight && !isSpot ? 0.36 : 1;
    const strokeW = hasHighlight && isSpot ? 2.6 : 2;
    const sLabel = getSeriesLabel(spec, sKey);

    // 1. Confidence band polygon runs (breaks cleanly on null)
    if (lowField && highField) {
      let bandRun: LineDatum[] = [];
      const flushBand = (): void => {
        if (bandRun.length >= 2) {
          const upper = bandRun.map((p, k) =>
            `${k === 0 ? "M" : "L"} ${fmtCoord(xMap(p.xNumeric))} ${fmtCoord(yMap(p.yHigh!))}`,
          );
          const lower = [...bandRun]
            .reverse()
            .map((p) => `L ${fmtCoord(xMap(p.xNumeric))} ${fmtCoord(yMap(p.yLow!))}`);
          bandParts.push(
            el("path", {
              d: `${upper.join(" ")} ${lower.join(" ")} Z`,
              fill: color,
              opacity: isSpot ? (theme.isDark ? 0.2 : 0.14) : 0.06,
              class: `pp-s${idx}`,
            }),
          );
        }
        bandRun = [];
      };

      for (let k = 0; k < pts.length; k++) {
        const p = pts[k]!;
        if (p.yLow !== null && p.yHigh !== null) {
          bandRun.push(p);
        } else {
          flushBand();
        }
      }
      flushBand();
    }

    // 2. Line path runs (breaks cleanly on null)
    let pathRun: LineDatum[] = [];
    const flushRun = (): void => {
      if (pathRun.length >= 2) {
        const d = pathRun
          .map((p, k) => `${k === 0 ? "M" : "L"} ${fmtCoord(xMap(p.xNumeric))} ${fmtCoord(yMap(p.y!))}`)
          .join(" ");
        lineParts.push(
          el("path", {
            d,
            fill: "none",
            stroke: color,
            "stroke-width": strokeW,
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            opacity: strokeOpacity,
            filter: theme.supportsGlow && isSpot && hasHighlight ? `url(#${idPrefix}-glow)` : undefined,
            class: `pp-s${idx}-stroke`,
          }),
        );
        for (let k = 0; k < pathRun.length - 1; k++) {
          segments.push({
            x1: xMap(pathRun[k]!.xNumeric),
            y1: yMap(pathRun[k]!.y!),
            x2: xMap(pathRun[k + 1]!.xNumeric),
            y2: yMap(pathRun[k + 1]!.y!),
          });
        }
      }
      pathRun = [];
    };

    let lastValid: LineDatum | null = null;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]!;
      if (p.y !== null) {
        pathRun.push(p);
        lastValid = p;
        const px = xMap(p.xNumeric);
        const py = yMap(p.y);
        obstacles.push({ x: px, y: py });

        const showStaticDot =
          pts.length === 1 ||
          (k === pts.length - 1 && isSpot) ||
          (k === 0 && pts.length > 1 && pts[1]!.y === null) ||
          (k > 0 && k < pts.length - 1 && pts[k - 1]!.y === null && pts[k + 1]!.y === null);

        const tip = `${p.xKey}\n${seriesField ? `${sLabel}: ` : ""}${formatY(p.y)}`;
        dotParts.push(
          el("circle", {
            cx: fmtCoord(px),
            cy: fmtCoord(py),
            r: showStaticDot ? (hasHighlight && isSpot ? 4 : 3.2) : 5,
            fill: showStaticDot ? color : color,
            "fill-opacity": showStaticDot ? strokeOpacity : 0,
            stroke: showStaticDot ? theme.paper : "none",
            "stroke-width": showStaticDot ? 1.4 : 0,
            class: `pp-s${idx}`,
            ...tipAttrs(tip, idx),
          }),
        );
      } else {
        flushRun();
      }
    }
    flushRun();

    if (lastValid && frame.legendMode === "inline" && rightGutter.width > 12) {
      const ex = xMap(lastValid.xNumeric);
      const ey = yMap(lastValid.y!);
      endCoords.set(sKey, { x: ex, y: ey, color, isSpot });
      label1DInputs.push({
        id: sKey,
        text: sLabel,
        anchorY: ey,
        height: 14,
        priority: isSpot ? 10 : 1,
        color,
      });
    }
  }

  // Direct endpoint labels via exact O(n) PAV
  const directLabelParts: string[] = [];
  const directLabelRects: Rect[] = [];
  if (label1DInputs.length > 0 && rightGutter.width > 12) {
    const solved = solveLabels1D(label1DInputs, {
      yMin: plotBox.y,
      yMax: plotBox.y + plotBox.height,
      minGap: 4,
    });
    if (!solved.fits) {
      demotedLegend = true;
    } else {
      const labelX = plotBox.x + plotBox.width + 12;
      const maxW = Math.max(24, rightGutter.width - 14);
      for (let i = 0; i < solved.placed.length; i++) {
        const p = solved.placed[i]!;
        const meta = endCoords.get(p.id);
        if (!meta) continue;
        if (p.elbowNeeded) {
          const midX = plotBox.x + plotBox.width + 5;
          directLabelParts.push(
            el("path", {
              d: `M ${fmtCoord(meta.x + 3)} ${fmtCoord(meta.y)} L ${fmtCoord(midX)} ${fmtCoord(meta.y)} L ${fmtCoord(midX)} ${fmtCoord(p.y)} L ${fmtCoord(labelX - 2)} ${fmtCoord(p.y)}`,
              fill: "none",
              stroke: meta.color,
              "stroke-width": 0.9,
              opacity: meta.isSpot ? 0.75 : 0.4,
            }),
          );
          directLabelRects.push({
            x: plotBox.x + plotBox.width + 3,
            y: Math.min(meta.y, p.y) - 2,
            width: 10,
            height: Math.abs(meta.y - p.y) + 4,
          });
        }
        const trunc = truncateText(p.text, maxW, 11, {
          fontKind: theme.bodyFontKind,
          fontWeight: meta.isSpot ? 700 : 500,
        });
        directLabelParts.push(
          text(trunc.text, {
            x: fmtCoord(labelX),
            y: fmtCoord(p.y + 3.8),
            "font-family": theme.fontBody,
            "font-size": 11,
            "font-weight": meta.isSpot ? 700 : 500,
            fill: meta.isSpot ? theme.ink : theme.muted,
            class: meta.isSpot ? "pp-ink" : "pp-muted",
            ...haloAttrs(theme, 2.2),
          }),
        );
        directLabelRects.push({
          x: labelX - 2,
          y: p.y - 7,
          width: trunc.width + 4,
          height: 14,
        });
      }
    }
  }

  // 2D Annotations (reference lines, highlight bands, callouts)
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
        const idx = catIndexMap.get(String(x));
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
    obstacles,
    segments,
    reserved: directLabelRects,
  });

  if (annRes.underlaySvg) bodyParts.push(annRes.underlaySvg);
  bodyParts.push(
    el(
      "g",
      {
        class: "pp-lines",
        ...(isRiso ? risographContainerAttrs() : {}),
      },
      [...bandParts, ...lineParts, ...dotParts],
    ),
  );
  bodyParts.push(el("g", { class: "pp-axis" }, axisParts));
  if (directLabelParts.length > 0) {
    bodyParts.push(el("g", { class: "pp-direct-labels" }, directLabelParts));
  }
  if (annRes.overlaySvg) bodyParts.push(annRes.overlaySvg);

  const telemetry: RenderTelemetry = {
    width: frame.boxes.width,
    height: frame.boxes.height,
    seriesCount: seriesEncounter.length,
    pointCount,
    rowCount: spec.data.length,
    droppedLabels: annRes.droppedCount,
    demotedLegend,
    layoutPasses,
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
