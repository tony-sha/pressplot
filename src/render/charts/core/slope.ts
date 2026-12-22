import {
  PressPlotError,
  type ChartSpec,
  type Label1DInput,
  type LintFinding,
  type RenderTelemetry,
} from "../../../types/index.js";
import { computeNiceScale, resolvePercentClampBounds } from "../../../utils/nice-scale.js";
import {
  fmtCoord,
  formatDelta,
  normalizeZero,
  parseStrictNumber,
} from "../../../utils/number-format.js";
import { detectTimeColumn, parseIsoTime } from "../../../utils/time.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import { solveLabels1D } from "../../../layout/collision-1d.js";
import { el, text } from "../../svg-builder.js";
import { buildThemeFrame, haloAttrs } from "../../chrome.js";
import {
  aggregateNumeric,
  assembleSvg,
  finalizeFindings,
  formatAxisNumber,
  getCell,
  getSeriesLabel,
  isNullishCell,
  readCategory,
  renderTopLegend,
  requireField,
  requireSeriesLimit,
  seriesColor,
  tipAttrs,
  validateBaseSpec,
  type CoreChartRendererContext,
  type CoreChartRenderOutput,
} from "./shared.js";

interface SlopeSeriesItem {
  key: string;
  label: string;
  v1: number;
  v2: number;
  delta: number;
  deltaText: string;
  leftText: string;
  rightText: string;
  isSpot: boolean;
  color: string;
  idx: number;
}

export function renderSlope(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): CoreChartRenderOutput {
  const { width, height, compact, resolved, palette, highlightSet } =
    validateBaseSpec(spec, ctx);
  const theme = resolved.theme;
  const xField = requireField(spec, spec.x, "x");
  const yField = requireField(spec, spec.y, "y");
  const seriesField = requireField(spec, spec.series, "series");
  const aggMode = spec.aggregate ?? "none";
  const showDelta = spec.showDelta !== false;
  const findings: LintFinding[] = [];

  const periodEncounter: string[] = [];
  const periodSeen = new Set<string>();
  const seriesEncounter: string[] = [];
  const seriesSeen = new Set<string>();
  const rawXValues: unknown[] = [];

  // Map<seriesKey, Map<periodKey, number[]>>
  const buckets = new Map<string, Map<string, number[]>>();

  for (let i = 0; i < spec.data.length; i++) {
    const row = spec.data[i];
    if (!row || typeof row !== "object") {
      throw new PressPlotError("VALIDATION_ERROR", `Row ${i} must be an object.`, {
        rowIndex: i,
      });
    }
    const rawX = getCell(row, xField);
    rawXValues.push(rawX);
    const period = readCategory(row, xField);
    const sKey = readCategory(row, seriesField);
    if (period === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing or invalid period "${xField}" at row ${i}.`,
        { field: xField, rowIndex: i },
      );
    }
    if (sKey === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing or invalid series "${seriesField}" at row ${i}.`,
        { field: seriesField, rowIndex: i },
      );
    }

    if (!periodSeen.has(period)) {
      periodSeen.add(period);
      periodEncounter.push(period);
    }
    if (!seriesSeen.has(sKey)) {
      seriesSeen.add(sKey);
      seriesEncounter.push(sKey);
      requireSeriesLimit(seriesEncounter.length);
    }

    const rawY = getCell(row, yField);
    if (isNullishCell(rawY)) {
      // Treat null as missing period observation (handled by incomplete-series check)
      continue;
    }
    const yVal = parseStrictNumber(rawY);
    if (yVal === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Invalid numeric value "${String(rawY)}" for "${yField}" at row ${i}.`,
        { field: yField, rowIndex: i },
      );
    }

    let pMap = buckets.get(sKey);
    if (!pMap) {
      pMap = new Map<string, number[]>();
      buckets.set(sKey, pMap);
    }
    let arr = pMap.get(period);
    if (!arr) {
      arr = [];
      pMap.set(period, arr);
    } else if (aggMode === "none") {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Duplicate (x="${period}", series="${sKey}") at row ${i}. Set aggregate to "sum" or "mean".`,
        { field: xField, rowIndex: i },
      );
    }
    arr.push(yVal);
  }

  if (periodEncounter.length !== 2) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `slope-period-mismatch: Slope chart requires exactly 2 distinct "${xField}" periods, found ${periodEncounter.length}.`,
      { field: xField },
    );
  }

  // Exact period order precedence: xAxis.order > strict UTC time > encounter order
  // (NEVER alphabetical sort on "Before" / "After"!)
  let p1 = periodEncounter[0]!;
  let p2 = periodEncounter[1]!;
  if (spec.xAxis?.order && spec.xAxis.order.length >= 2) {
    const idx1 = spec.xAxis.order.indexOf(p1);
    const idx2 = spec.xAxis.order.indexOf(p2);
    if (idx1 !== -1 && idx2 !== -1 && idx2 < idx1) {
      p1 = periodEncounter[1]!;
      p2 = periodEncounter[0]!;
    }
  } else {
    const timeCheck =
      spec.xAxis?.type === "time"
        ? { isTime: true }
        : spec.xAxis?.type === "category"
          ? { isTime: false }
          : detectTimeColumn(rawXValues);
    if (timeCheck.isTime) {
      const t1 = parseIsoTime(p1)?.ms;
      const t2 = parseIsoTime(p2)?.ms;
      if (t1 !== undefined && t2 !== undefined && t2 < t1) {
        p1 = periodEncounter[1]!;
        p2 = periodEncounter[0]!;
      }
    }
  }

  const formatV = (v: number): string => formatAxisNumber(v, spec.yAxis);
  const hasHighlight = highlightSet.size > 0;
  const items: SlopeSeriesItem[] = [];
  let incompleteCount = 0;
  let minV = Infinity;
  let maxV = -Infinity;

  for (let si = 0; si < seriesEncounter.length; si++) {
    const sKey = seriesEncounter[si]!;
    const pMap = buckets.get(sKey);
    const arr1 = pMap?.get(p1);
    const arr2 = pMap?.get(p2);
    if (!arr1 || arr1.length === 0 || !arr2 || arr2.length === 0) {
      incompleteCount++;
      continue;
    }

    const v1 =
      arr1.length === 1
        ? arr1[0]!
        : aggregateNumeric(arr1, aggMode === "mean" ? "mean" : "sum");
    const v2 =
      arr2.length === 1
        ? arr2[0]!
        : aggregateNumeric(arr2, aggMode === "mean" ? "mean" : "sum");
    const delta = normalizeZero(v2 - v1);
    const deltaText = formatDelta(delta, {
      mode: spec.deltaMode ?? "auto",
      format: spec.yAxis?.format ?? "auto",
      baseValue: v1,
      unicodeMinus: true,
    });
    const label = getSeriesLabel(spec, sKey);
    const isSpot = !hasHighlight || highlightSet.has(sKey) || highlightSet.has(label);
    const color = hasHighlight && !isSpot ? theme.neutral : seriesColor(palette, si);

    items.push({
      key: sKey,
      label,
      v1,
      v2,
      delta,
      deltaText,
      leftText: `${label}  ${formatV(v1)}`,
      rightText: showDelta ? `${formatV(v2)}  ${label} (${deltaText})` : `${formatV(v2)}  ${label}`,
      isSpot,
      color,
      idx: si,
    });

    if (v1 < minV) minV = v1;
    if (v2 < minV) minV = v2;
    if (v1 > maxV) maxV = v1;
    if (v2 > maxV) maxV = v2;
  }

  if (incompleteCount > 0) {
    findings.push({
      ruleId: "slope-incomplete-series",
      severity: "warning",
      field: seriesField,
      message: `${incompleteCount} series missing one of the two periods ("${p1}" / "${p2}") and skipped.`,
      meta: { incompleteCount },
    });
  }

  if (items.length === 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Slope chart has no complete series with values for both "${p1}" and "${p2}".`,
      { field: seriesField },
    );
  }

  const hasExpMinY = spec.yAxis?.min !== undefined && Number.isFinite(spec.yAxis.min);
  const hasExpMaxY = spec.yAxis?.max !== undefined && Number.isFinite(spec.yAxis.max);
  const yScale = computeNiceScale(
    hasExpMinY ? spec.yAxis!.min! : minV,
    hasExpMaxY ? spec.yAxis!.max! : maxV,
    {
      includeZero: spec.yAxis?.includeZero ?? false,
      tickCount: spec.yAxis?.tickCount ?? 5,
      padFactor: 0.08,
      hasExplicitMin: hasExpMinY,
      hasExplicitMax: hasExpMaxY,
      clampBounds: resolvePercentClampBounds(spec.yAxis, minV, maxV),
    },
  );

  // Measure gutters for dual-side PAV labels
  let maxSideW = 0;
  const labelHeights: number[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const lw = measureText(it.leftText, 11, { fontKind: theme.bodyFontKind, fontWeight: 600 });
    const rw = measureText(it.rightText, 11, { fontKind: theme.bodyFontKind, fontWeight: 600 });
    if (lw > maxSideW) maxSideW = lw;
    if (rw > maxSideW) maxSideW = rw;
    labelHeights.push(15);
  }

  const wantDirect =
    spec.directLabels !== false && spec.legend !== "top" && spec.legend !== "none";
  const sideGutter = Math.min(200, Math.ceil(maxSideW + 18));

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
    legendItems: items.map((it) => it.label),
    legendMode: spec.legend ?? "auto",
    directLabels: wantDirect,
    directLabelCount: wantDirect ? items.length : 0,
    directLabelMaxWidth: wantDirect ? sideGutter : 0,
    directLabelHeights: wantDirect ? labelHeights : undefined,
    isDualSideLabels: true,
    leftGutterWidth: wantDirect ? sideGutter : 56,
    rightGutterWidth: wantDirect ? sideGutter : 56,
    bottomAxisHeight: 28,
    minPlotHeight: Math.max(220, items.length * 20),
    hashSeed: ctx?.hashSeed,
    compact,
    locale: ctx?.locale,
  });

  const { plotBox } = frame.boxes;
  let demotedLegend = frame.legendMode === "top" && wantDirect;
  const layoutPasses = demotedLegend ? 2 : 1;

  // Dual-column horizontal X positions inside plotBox
  const colPad = demotedLegend ? Math.min(60, plotBox.width * 0.16) : 14;
  const x1 = plotBox.x + colPad;
  const x2 = plotBox.x + plotBox.width - colPad;
  const yMap = (v: number): number => yScale.map(v, plotBox.y + plotBox.height - 8, plotBox.y + 24);

  const bodyParts: string[] = [];
  if (demotedLegend || frame.legendMode === "top") {
    bodyParts.push(
      renderTopLegend(
        items.map((it) => ({ label: it.label, color: it.color })),
        frame,
      ),
    );
  }

  // Period spines and headers
  const axisParts: string[] = [
    el("line", {
      x1: fmtCoord(x1),
      y1: fmtCoord(plotBox.y + 16),
      x2: fmtCoord(x1),
      y2: fmtCoord(plotBox.y + plotBox.height),
      stroke: theme.ruleStrong,
      "stroke-width": 1.1,
      class: "pp-rule-strong",
    }),
    el("line", {
      x1: fmtCoord(x2),
      y1: fmtCoord(plotBox.y + 16),
      x2: fmtCoord(x2),
      y2: fmtCoord(plotBox.y + plotBox.height),
      stroke: theme.ruleStrong,
      "stroke-width": 1.1,
      class: "pp-rule-strong",
    }),
    text(p1, {
      x: fmtCoord(x1),
      y: fmtCoord(plotBox.y + 10),
      "text-anchor": "middle",
      "font-family": theme.fontDisplay,
      "font-size": 12,
      "font-weight": 700,
      fill: theme.ink,
      class: "pp-ink",
    }),
    text(p2, {
      x: fmtCoord(x2),
      y: fmtCoord(plotBox.y + 10),
      "text-anchor": "middle",
      "font-family": theme.fontDisplay,
      "font-size": 12,
      "font-weight": 700,
      fill: theme.ink,
      class: "pp-ink",
    }),
  ];

  // Solve both left & right labels with exact O(n) PAV
  const leftInputs: Label1DInput[] = [];
  const rightInputs: Label1DInput[] = [];
  const itemById = new Map<string, SlopeSeriesItem>();
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    itemById.set(it.key, it);
    leftInputs.push({
      id: it.key,
      text: it.leftText,
      anchorY: yMap(it.v1),
      height: 15,
      priority: it.isSpot ? 10 : 1,
      color: it.color,
    });
    rightInputs.push({
      id: it.key,
      text: it.rightText,
      anchorY: yMap(it.v2),
      height: 15,
      priority: it.isSpot ? 10 : 1,
      color: it.color,
    });
  }

  const labelYMin = plotBox.y + 20;
  const labelYMax = plotBox.y + plotBox.height - 4;
  const leftSolved = solveLabels1D(leftInputs, { yMin: labelYMin, yMax: labelYMax, minGap: 4 });
  const rightSolved = solveLabels1D(rightInputs, { yMin: labelYMin, yMax: labelYMax, minGap: 4 });

  const renderDualLabels = !demotedLegend && frame.legendMode === "inline" && leftSolved.fits && rightSolved.fits;
  if (!demotedLegend && frame.legendMode === "inline" && (!leftSolved.fits || !rightSolved.fits)) {
    demotedLegend = true;
  }

  // Draw slope lines & endpoints (non-spotlight first)
  const sortedItems = [...items].sort((a, b) => Number(a.isSpot) - Number(b.isSpot));
  const lineParts: string[] = [];
  for (let i = 0; i < sortedItems.length; i++) {
    const it = sortedItems[i]!;
    const y1 = yMap(it.v1);
    const y2 = yMap(it.v2);
    const tip = `${it.label}\n${p1}: ${formatV(it.v1)} → ${p2}: ${formatV(it.v2)}\nΔ ${it.deltaText}`;
    const opacity = hasHighlight && !it.isSpot ? 0.34 : 1;

    lineParts.push(
      el("line", {
        x1: fmtCoord(x1),
        y1: fmtCoord(y1),
        x2: fmtCoord(x2),
        y2: fmtCoord(y2),
        stroke: it.color,
        "stroke-width": hasHighlight && it.isSpot ? 2.6 : 1.9,
        "stroke-linecap": "round",
        opacity,
        class: `pp-s${it.idx}-stroke`,
        ...tipAttrs(tip, it.idx),
      }),
      el("circle", {
        cx: fmtCoord(x1),
        cy: fmtCoord(y1),
        r: hasHighlight && it.isSpot ? 4.4 : 3.6,
        fill: it.color,
        stroke: theme.paper,
        "stroke-width": 1.2,
        opacity,
        ...tipAttrs(tip, it.idx),
      }),
      el("circle", {
        cx: fmtCoord(x2),
        cy: fmtCoord(y2),
        r: hasHighlight && it.isSpot ? 4.4 : 3.6,
        fill: it.color,
        stroke: theme.paper,
        "stroke-width": 1.2,
        opacity,
        ...tipAttrs(tip, it.idx),
      }),
    );
  }

  const labelParts: string[] = [];
  if (renderDualLabels) {
    const leftMaxW = Math.max(40, x1 - frame.boxes.outerPad - 12);
    const rightMaxW = Math.max(40, frame.boxes.width - frame.boxes.outerPad - x2 - 12);

    for (let i = 0; i < leftSolved.placed.length; i++) {
      const lp = leftSolved.placed[i]!;
      const it = itemById.get(lp.id)!;
      if (lp.elbowNeeded) {
        labelParts.push(
          el("line", {
            x1: fmtCoord(x1 - 5),
            y1: fmtCoord(lp.anchorY),
            x2: fmtCoord(x1 - 12),
            y2: fmtCoord(lp.y),
            stroke: it.color,
            "stroke-width": 0.85,
            opacity: it.isSpot ? 0.7 : 0.35,
          }),
        );
      }
      const trunc = truncateText(lp.text, leftMaxW, 11, {
        fontKind: theme.bodyFontKind,
        fontWeight: it.isSpot ? 700 : 400,
      });
      labelParts.push(
        text(trunc.text, {
          x: fmtCoord(x1 - 14),
          y: fmtCoord(lp.y + 3.8),
          "text-anchor": "end",
          "font-family": theme.fontBody,
          "font-size": 11,
          "font-weight": it.isSpot ? 700 : 400,
          fill: it.isSpot ? theme.ink : theme.muted,
          class: it.isSpot ? "pp-ink" : "pp-muted",
          ...haloAttrs(theme, 2.2),
        }),
      );
    }

    for (let i = 0; i < rightSolved.placed.length; i++) {
      const rp = rightSolved.placed[i]!;
      const it = itemById.get(rp.id)!;
      if (rp.elbowNeeded) {
        labelParts.push(
          el("line", {
            x1: fmtCoord(x2 + 5),
            y1: fmtCoord(rp.anchorY),
            x2: fmtCoord(x2 + 12),
            y2: fmtCoord(rp.y),
            stroke: it.color,
            "stroke-width": 0.85,
            opacity: it.isSpot ? 0.7 : 0.35,
          }),
        );
      }
      const trunc = truncateText(rp.text, rightMaxW, 11, {
        fontKind: theme.bodyFontKind,
        fontWeight: it.isSpot ? 700 : 400,
      });
      labelParts.push(
        text(trunc.text, {
          x: fmtCoord(x2 + 14),
          y: fmtCoord(rp.y + 3.8),
          "text-anchor": "start",
          "font-family": theme.fontBody,
          "font-size": 11,
          "font-weight": it.isSpot ? 700 : 400,
          fill: it.isSpot ? theme.ink : theme.muted,
          class: it.isSpot ? "pp-ink" : "pp-muted",
          ...haloAttrs(theme, 2.2),
        }),
      );
    }
  }

  bodyParts.push(el("g", { class: "pp-axis" }, axisParts));
  bodyParts.push(el("g", { class: "pp-slopes" }, lineParts));
  if (labelParts.length > 0) bodyParts.push(el("g", { class: "pp-direct-labels" }, labelParts));

  const telemetry: RenderTelemetry = {
    width: frame.boxes.width,
    height: frame.boxes.height,
    seriesCount: items.length,
    pointCount: items.length * 2,
    rowCount: spec.data.length,
    droppedLabels: 0,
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
    idPrefix: frame.idPrefix,
    telemetry,
    findings: finalizeFindings(spec, telemetry, findings),
  };
}
