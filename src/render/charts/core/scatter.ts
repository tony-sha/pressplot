import {
  PressPlotError,
  type Annotation2DInput,
  type ChartSpec,
  type LintFinding,
  type Rect,
  type RenderTelemetry,
} from "../../../types/index.js";
import { computeNiceScale, linearScale, resolvePercentClampBounds } from "../../../utils/nice-scale.js";
import {
  fmtCoord,
  parseStrictNumber,
} from "../../../utils/number-format.js";
import { linearRegression } from "../../../utils/stats.js";
import { measureText } from "../../../utils/text-metrics.js";
import { parseIsoTime } from "../../../utils/time.js";
import { solveLabels2D } from "../../../layout/collision-2d.js";
import { el, text, tspan } from "../../svg-builder.js";
import {
  buildThemeFrame,
  haloAttrs,
  risographContainerAttrs,
  risographOverprintAttrs,
} from "../../chrome.js";
import {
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

interface ScatterPoint {
  x: number;
  xDisplay: string;
  y: number;
  size: number | null;
  seriesKey: string;
  seriesIdx: number;
  label: string | null;
  rowIndex: number;
}

export function renderScatter(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): CoreChartRenderOutput {
  const { width, height, compact, resolved, palette, highlightSet } =
    validateBaseSpec(spec, ctx);
  const theme = resolved.theme;
  const xField = requireField(spec, spec.x, "x");
  const yField = requireField(spec, spec.y, "y");
  const seriesField = spec.series;
  const sizeField = spec.size;
  const labelField = spec.label;
  const findings: LintFinding[] = [];

  const rawXValues = spec.data.map((row) => (row && typeof row === "object" ? getCell(row, xField) : undefined));
  const xInfo = detectXAxisMode(rawXValues, spec, false);
  if (xInfo.mode === "category") {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Scatter chart requires numeric or strict UTC ISO-8601 time values for "${xField}", got categorical data.`,
      { field: xField },
    );
  }
  const isTimeX = xInfo.mode === "time";

  const seriesEncounter: string[] = [];
  const seriesSeen = new Set<string>();
  const seriesIdxMap = new Map<string, number>();
  const points: ScatterPoint[] = [];
  let skippedMissingXY = 0;
  let skippedNullSize = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minSize = Infinity;
  let maxSize = -Infinity;

  for (let i = 0; i < spec.data.length; i++) {
    const row = spec.data[i];
    if (!row || typeof row !== "object") {
      throw new PressPlotError("VALIDATION_ERROR", `Row ${i} must be an object.`, {
        rowIndex: i,
      });
    }
    const rawX = getCell(row, xField);
    const rawY = getCell(row, yField);
    if (isNullishCell(rawX) || isNullishCell(rawY)) {
      skippedMissingXY++;
      continue;
    }

    let xVal: number | null = null;
    if (isTimeX) {
      xVal = parseTimeValue(rawX, false);
      if (xVal === null) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid ISO-8601 UTC timestamp "${String(rawX)}" for "${xField}" at row ${i}.`,
          { field: xField, rowIndex: i },
        );
      }
    } else {
      xVal = parseStrictNumber(rawX);
      if (xVal === null) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid numeric value "${String(rawX)}" for "${xField}" at row ${i}.`,
          { field: xField, rowIndex: i },
        );
      }
    }

    const yVal = parseStrictNumber(rawY);
    if (yVal === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Invalid numeric value "${String(rawY)}" for "${yField}" at row ${i}.`,
        { field: yField, rowIndex: i },
      );
    }

    let sizeVal: number | null = null;
    if (sizeField) {
      const rawSize = getCell(row, sizeField);
      if (isNullishCell(rawSize)) {
        skippedNullSize++;
        continue;
      }
      const parsedSize = parseStrictNumber(rawSize);
      if (parsedSize === null || parsedSize <= 0) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Scatter size "${sizeField}" must be a finite number > 0, got "${String(rawSize)}" at row ${i}.`,
          { field: sizeField, rowIndex: i },
        );
      }
      sizeVal = parsedSize;
      if (sizeVal < minSize) minSize = sizeVal;
      if (sizeVal > maxSize) maxSize = sizeVal;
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

    let sIdx = seriesIdxMap.get(sKey);
    if (sIdx === undefined) {
      if (!seriesSeen.has(sKey)) {
        seriesSeen.add(sKey);
        seriesEncounter.push(sKey);
        requireSeriesLimit(seriesEncounter.length);
      }
      sIdx = seriesEncounter.length - 1;
      seriesIdxMap.set(sKey, sIdx);
    }

    const lbl = labelField ? readCategory(row, labelField) : null;
    points.push({
      x: xVal,
      xDisplay: readCategory(row, xField) ?? String(xVal),
      y: yVal,
      size: sizeVal,
      seriesKey: sKey,
      seriesIdx: sIdx,
      label: lbl,
      rowIndex: i,
    });

    if (xVal < minX) minX = xVal;
    if (xVal > maxX) maxX = xVal;
    if (yVal < minY) minY = yVal;
    if (yVal > maxY) maxY = yVal;
  }

  if (skippedMissingXY > 0) {
    findings.push({
      ruleId: "scatter-skipped-null-xy",
      severity: "info",
      message: `Skipped ${skippedMissingXY} row(s) with missing x or y values.`,
    });
  }
  if (skippedNullSize > 0) {
    findings.push({
      ruleId: "scatter-skipped-null-size",
      severity: "warning",
      field: sizeField,
      message: `Skipped ${skippedNullSize} row(s) with missing size values.`,
    });
  }
  if (points.length === 0) {
    throw new PressPlotError("EMPTY_DATA", "Scatter chart has no valid observations.", {
      field: "data",
    });
  }

  const [rawPadMinX, rawPadMaxX] = padContinuousDomain(minX, maxX, isTimeX);
  const xSpanInit = rawPadMaxX - rawPadMinX;
  const xDomainMin =
    spec.xAxis?.min !== undefined && Number.isFinite(spec.xAxis.min)
      ? spec.xAxis.min
      : rawPadMinX - (isTimeX ? 0 : xSpanInit * 0.04);
  const xDomainMax =
    spec.xAxis?.max !== undefined && Number.isFinite(spec.xAxis.max)
      ? spec.xAxis.max
      : rawPadMaxX + (isTimeX ? 0 : xSpanInit * 0.04);

  const hasExpMinY = spec.yAxis?.min !== undefined && Number.isFinite(spec.yAxis.min);
  const hasExpMaxY = spec.yAxis?.max !== undefined && Number.isFinite(spec.yAxis.max);
  const yScale = computeNiceScale(
    hasExpMinY ? spec.yAxis!.min! : minY,
    hasExpMaxY ? spec.yAxis!.max! : maxY,
    {
      includeZero: spec.yAxis?.includeZero ?? false,
      tickCount: spec.yAxis?.tickCount ?? 5,
      padFactor: 0.06,
      hasExplicitMin: hasExpMinY,
      hasExplicitMax: hasExpMaxY,
      clampBounds: resolvePercentClampBounds(spec.yAxis, minY, maxY),
    },
  );

  const formatY = (v: number): string => formatAxisNumber(v, spec.yAxis);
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
    minPlotHeight: 230,
    hashSeed: ctx?.hashSeed,
    compact,
    locale: ctx?.locale,
  });

  const { plotBox } = frame.boxes;
  const idPrefix = frame.idPrefix;
  const hasHighlight = highlightSet.size > 0;
  const isRiso = theme.styleKind === "risograph";

  const xMap = linearScale(xDomainMin, xDomainMax, plotBox.x, plotBox.x + plotBox.width);
  const yMap = (v: number): number => yScale.map(v, plotBox.y + plotBox.height, plotBox.y);

  // Strict sqrt area-proportional radius mapping
  const minR = 4;
  const maxR = 20;
  const sqrtMin = Number.isFinite(minSize) ? Math.sqrt(minSize) : 1;
  const sqrtMax = Number.isFinite(maxSize) ? Math.sqrt(maxSize) : 1;
  const sizeToRadius = (s: number | null): number => {
    if (s === null) return 4.6;
    if (sqrtMax <= sqrtMin) return 9;
    return minR + ((Math.sqrt(s) - sqrtMin) / (sqrtMax - sqrtMin)) * (maxR - minR);
  };

  const bodyParts: string[] = [];
  if (hasMultipleSeries && spec.legend !== "none") {
    bodyParts.push(
      renderTopLegend(
        legendItems.map((label, idx) => ({
          label,
          color: seriesColor(palette, idx),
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

  // Vertical X grid and ticks
  const xSpan = xDomainMax - xDomainMin;
  const xTicks = computeContinuousTicks(xDomainMin, xDomainMax, spec.xAxis?.tickCount ?? 6);
  const xAxisParts: string[] = [];
  for (let i = 0; i < xTicks.length; i++) {
    const t = xTicks[i]!;
    const px = xMap(t);
    const label = formatXValue(t, isTimeX ? "time" : "number", xInfo.granularity, xSpan, spec);
    xAxisParts.push(
      el("line", {
        x1: fmtCoord(px),
        y1: fmtCoord(plotBox.y),
        x2: fmtCoord(px),
        y2: fmtCoord(plotBox.y + plotBox.height),
        stroke: Math.abs(t) < 1e-9 && !isTimeX ? theme.ink : theme.grid,
        "stroke-width": Math.abs(t) < 1e-9 && !isTimeX ? 1.4 : 0.7,
        class: "pp-grid",
      }),
      text(label, {
        x: fmtCoord(px),
        y: fmtCoord(plotBox.y + plotBox.height + 16),
        "text-anchor": "middle",
        "font-family": theme.fontMono,
        "font-size": 10,
        fill: theme.muted,
        class: "pp-muted",
      }),
    );
  }
  if (spec.xAxis?.label) {
    xAxisParts.push(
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
  bodyParts.push(el("g", { class: "pp-x-axis" }, xAxisParts));

  // Optional guarded OLS trendlines
  const trendParts: string[] = [];
  const reservedRects: Rect[] = [];
  if (spec.showTrendline) {
    const perSeries = Boolean(seriesField && seriesEncounter.length > 1 && seriesEncounter.length <= 4);
    const groups: { key: string; label: string; color: string; pts: ScatterPoint[] }[] = [];

    if (perSeries) {
      for (let si = 0; si < seriesEncounter.length; si++) {
        const sKey = seriesEncounter[si]!;
        groups.push({
          key: sKey,
          label: getSeriesLabel(spec, sKey),
          color: seriesColor(palette, si),
          pts: points.filter((p) => p.seriesKey === sKey),
        });
      }
    } else {
      groups.push({
        key: "__global__",
        label: "OLS",
        color: theme.accent,
        pts: points,
      });
    }

    let badgeIdx = 0;
    for (let gi = 0; gi < groups.length; gi++) {
      const grp = groups[gi]!;
      const reg = linearRegression(
        grp.pts.map((p) => p.x),
        grp.pts.map((p) => p.y),
      );
      if (!reg) {
        findings.push({
          ruleId: "scatter-degenerate-trendline",
          severity: "info",
          message: `Skipped OLS trendline for "${grp.label}" (requires n >= 2 and non-zero X variance).`,
        });
        continue;
      }

      const x1 = xDomainMin;
      const x2 = xDomainMax;
      const y1 = reg.intercept + reg.slope * x1;
      const y2 = reg.intercept + reg.slope * x2;
      const badgeText = `${perSeries ? `${grp.label} ` : ""}R² = ${reg.r2.toFixed(2)}`;
      const badgeX = plotBox.x + plotBox.width - 8;
      const badgeY = plotBox.y + 14 + badgeIdx * 14;
      const badgeW = measureText(badgeText, 10, { fontKind: "mono", fontWeight: 600 }) + 8;
      reservedRects.push({
        x: badgeX - badgeW,
        y: badgeY - 12,
        width: badgeW + 4,
        height: 16,
      });
      trendParts.push(
        el("line", {
          x1: fmtCoord(xMap(x1)),
          y1: fmtCoord(yMap(y1)),
          x2: fmtCoord(xMap(x2)),
          y2: fmtCoord(yMap(y2)),
          stroke: grp.color,
          "stroke-width": 1.6,
          "stroke-dasharray": "5 4",
          opacity: 0.85,
          "clip-path": `url(#${idPrefix}-plot-clip)`,
        }),
        text(badgeText, {
          x: fmtCoord(badgeX),
          y: fmtCoord(badgeY),
          "text-anchor": "end",
          "font-family": theme.fontMono,
          "font-size": 10,
          "font-weight": 600,
          fill: grp.color,
          ...haloAttrs(theme, 2.8),
        }),
      );
      badgeIdx++;
    }
  }

  // Render largest bubbles first so smaller bubbles stay clickable/visible
  const drawOrder = [...points].sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  const dotParts: string[] = [];
  const labelInputs: Annotation2DInput[] = [];
  const obstaclePts: { x: number; y: number }[] = [];

  for (let i = 0; i < drawOrder.length; i++) {
    const p = drawOrder[i]!;
    const cx = xMap(p.x);
    const cy = yMap(p.y);
    const r = sizeToRadius(p.size);
    const sLabel = getSeriesLabel(spec, p.seriesKey);
    const isSpot =
      !hasHighlight ||
      highlightSet.has(p.seriesKey) ||
      highlightSet.has(sLabel) ||
      (p.label !== null && highlightSet.has(p.label));
    const fill = hasHighlight && !isSpot ? theme.neutral : seriesColor(palette, p.seriesIdx);
    const fillOpacity = hasHighlight && !isSpot ? 0.28 : sizeField ? 0.68 : 0.86;
    const tipParts = [p.label ?? (seriesField ? sLabel : `Row ${p.rowIndex + 1}`)];
    tipParts.push(`${xField}: ${p.xDisplay}`);
    tipParts.push(`${yField}: ${formatY(p.y)}`);
    if (sizeField && p.size !== null) {
      tipParts.push(`${sizeField}: ${formatAxisNumber(p.size, undefined)}`);
    }

    dotParts.push(
      el("circle", {
        cx: fmtCoord(cx),
        cy: fmtCoord(cy),
        r: fmtCoord(r),
        fill,
        "fill-opacity": isRiso ? undefined : fillOpacity,
        stroke: isSpot && hasHighlight ? theme.ink : theme.paper,
        "stroke-width": isSpot && hasHighlight ? 1.5 : 1,
        filter: theme.supportsGlow && isSpot && hasHighlight ? `url(#${idPrefix}-glow)` : undefined,
        class: `pp-s${p.seriesIdx}`,
        ...(isRiso ? risographOverprintAttrs() : {}),
        ...tipAttrs(tipParts.join("\n"), p.seriesIdx),
      }),
    );

    obstaclePts.push({ x: cx, y: cy });
    if (p.label) {
      labelInputs.push({
        id: `pt-${p.rowIndex}`,
        anchorX: cx,
        anchorY: cy,
        text: p.label,
        fontSize: 10,
        priority: isSpot ? 20 : 5,
        kind: "label",
      });
    }
  }

  // 2D octant label placement for point labels
  let droppedLabels = 0;
  const labelSvgParts: string[] = [];
  const viewBounds = {
    x: plotBox.x,
    y: plotBox.y,
    width: plotBox.width,
    height: plotBox.height,
  };

  if (labelInputs.length > 0) {
    const solved = solveLabels2D(labelInputs, {
      bounds: viewBounds,
      reserved: reservedRects,
      obstacles: obstaclePts,
      maxAutoLabels: 25,
      fontSize: 10,
      fontKind: theme.bodyFontKind,
      maxLabelWidth: 120,
    });
    droppedLabels += solved.droppedCount;
    for (let i = 0; i < solved.placed.length; i++) {
      const lp = solved.placed[i]!;
      reservedRects.push(lp.box);
      labelSvgParts.push(
        el(
          "text",
          {
            x: fmtCoord(lp.textX),
            y: fmtCoord(lp.textY + 1),
            "text-anchor": lp.textAnchor,
            "font-family": theme.fontBody,
            "font-size": 10,
            fill: theme.ink,
            class: "pp-ink",
            ...haloAttrs(theme, 2.8),
          },
          lp.lines.map((line, li) =>
            tspan(line, { x: fmtCoord(lp.textX), dy: li === 0 ? 0 : lp.lineHeight }),
          ),
        ),
      );
    }
  }

  const annRes = renderAnnotations(spec.annotations, {
    plotBox,
    viewBounds,
    theme,
    resolveX: (x) => {
      if (isTimeX) {
        const ms = typeof x === "number" ? parseTimeValue(x, false) : parseIsoTime(x)?.ms ?? null;
        return ms !== null ? xMap(ms) : null;
      }
      const n = parseStrictNumber(x);
      return n !== null ? xMap(n) : null;
    },
    resolveY: yMap,
    obstacles: obstaclePts,
    reserved: reservedRects,
  });
  droppedLabels += annRes.droppedCount;

  if (annRes.underlaySvg) bodyParts.push(annRes.underlaySvg);
  if (trendParts.length > 0) bodyParts.push(el("g", { class: "pp-trendline" }, trendParts));
  bodyParts.push(
    el(
      "g",
      {
        class: "pp-points",
        ...(isRiso ? risographContainerAttrs() : {}),
      },
      dotParts,
    ),
  );
  if (labelSvgParts.length > 0) bodyParts.push(el("g", { class: "pp-point-labels" }, labelSvgParts));
  if (annRes.overlaySvg) bodyParts.push(annRes.overlaySvg);

  const telemetry: RenderTelemetry = {
    width: frame.boxes.width,
    height: frame.boxes.height,
    seriesCount: seriesEncounter.length,
    pointCount: points.length,
    rowCount: spec.data.length,
    droppedLabels,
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
    findings: finalizeFindings(spec, telemetry, findings),
  };
}
