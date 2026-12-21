import type { ChartSpec, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { computeNiceScale, resolvePercentClampBounds } from "../../../utils/nice-scale.js";
import { fmtCoord, formatValue } from "../../../utils/number-format.js";
import { histogramKde } from "../../../utils/stats.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import { el, text } from "../../svg-builder.js";
import {
  buildFrame,
  buildHighlightSet,
  displaySeriesLabel,
  finalizeSvg,
  readNumberCell,
  readStringCell,
  requireRows,
  type BespokeRenderContext,
} from "./shared.js";

interface PreBinnedPoint {
  x: number;
  y: number;
}

interface RidgeSeries {
  key: string;
  label: string;
  density: number[];
  maxDensity: number;
  p50: number;
  p95: number;
  count: number;
  isImpulse: boolean;
  isHighlight: boolean;
}

function interpolateDensity(
  points: readonly PreBinnedPoint[],
  grid: readonly number[],
): { density: number[]; maxDensity: number; p50: number; p95: number } {
  const sorted = [...points].sort((a, b) => a.x - b.x);
  const density: number[] = new Array<number>(grid.length);
  let maxDensity = 0;

  for (let i = 0; i < grid.length; i++) {
    const gx = grid[i]!;
    if (gx <= sorted[0]!.x) {
      const d = sorted.length === 1 ? sorted[0]!.y : 0;
      density[i] = d;
    } else if (gx >= sorted[sorted.length - 1]!.x) {
      const d = sorted.length === 1 ? sorted[0]!.y : 0;
      density[i] = d;
    } else {
      let lo = 0;
      let hi = sorted.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid]!.x <= gx) lo = mid;
        else hi = mid;
      }
      const p0 = sorted[lo]!;
      const p1 = sorted[hi]!;
      const t = p1.x !== p0.x ? (gx - p0.x) / (p1.x - p0.x) : 0;
      density[i] = Math.max(0, p0.y + t * (p1.y - p0.y));
    }
    if (density[i]! > maxDensity) maxDensity = density[i]!;
  }

  // Weighted quantiles via CDF over grid
  let totalW = 0;
  for (let i = 0; i < sorted.length; i++) totalW += Math.max(0, sorted[i]!.y);
  const findQuantile = (q: number) => {
    if (totalW <= 0) return sorted[Math.floor(sorted.length * q)]!.x;
    let acc = 0;
    const target = q * totalW;
    for (let i = 0; i < sorted.length; i++) {
      acc += Math.max(0, sorted[i]!.y);
      if (acc >= target) return sorted[i]!.x;
    }
    return sorted[sorted.length - 1]!.x;
  };

  return {
    density,
    maxDensity,
    p50: findQuantile(0.5),
    p95: findQuantile(0.95),
  };
}

export function renderRidgeline(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): RenderResult {
  const rows = requireRows(spec);
  const seriesField = spec.series;
  const xField = spec.x;
  const yField = spec.y ?? spec.valueField;

  if (!seriesField || !xField) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      'ridgeline requires "series" and "x" (numeric observations or pre-binned x with optional "y").',
      { field: !seriesField ? "series" : "x" },
    );
  }

  const groupOrder: string[] = [];
  const rawMap = new Map<string, number[]>();
  const binnedMap = new Map<string, PreBinnedPoint[]>();
  let globalMin = Infinity;
  let globalMax = -Infinity;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const g = readStringCell(row, seriesField);
    if (!g) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing series label "${seriesField}" at row ${i}.`,
        { field: seriesField, rowIndex: i },
      );
    }
    const xv = readNumberCell(row, xField, i, { required: true })!;
    if (xv < globalMin) globalMin = xv;
    if (xv > globalMax) globalMax = xv;

    if (!rawMap.has(g)) {
      rawMap.set(g, []);
      binnedMap.set(g, []);
      groupOrder.push(g);
    }

    if (yField) {
      const yv = readNumberCell(row, yField, i, {
        required: true,
        allowNegative: false,
      })!;
      binnedMap.get(g)!.push({ x: xv, y: yv });
    } else {
      rawMap.get(g)!.push(xv);
    }
  }

  if (groupOrder.length < 2 || groupOrder.length > 16) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `ridgeline supports 2..16 ridges (got ${groupOrder.length}).`,
      { field: seriesField },
    );
  }

  // Safe padding when globalSpan === 0
  if (!Number.isFinite(globalMin) || !Number.isFinite(globalMax)) {
    throw new PressPlotError("VALIDATION_ERROR", "No finite numeric X values found.");
  }
  if (globalMax === globalMin) {
    const pad = Math.max(0.05 * Math.abs(globalMin), 1e-3);
    globalMin -= pad;
    globalMax += pad;
  }

  const hasExpXMin = spec.xAxis?.min !== undefined && Number.isFinite(spec.xAxis.min);
  const hasExpXMax = spec.xAxis?.max !== undefined && Number.isFinite(spec.xAxis.max);
  const xMin = hasExpXMin ? spec.xAxis!.min! : globalMin;
  const xMax = hasExpXMax ? spec.xAxis!.max! : globalMax;
  if (hasExpXMin && hasExpXMax && xMin >= xMax) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `xAxis.min (${xMin}) must be strictly less than xAxis.max (${xMax}).`,
      { field: "xAxis" },
    );
  }

  const gridPoints = 96;
  const grid: number[] = new Array<number>(gridPoints);
  const gridStep = (xMax - xMin) / (gridPoints - 1);
  for (let i = 0; i < gridPoints; i++) {
    grid[i] = xMin + i * gridStep;
  }

  const highlightSet = buildHighlightSet(spec.highlight);
  const notes: string[] = [];
  const ridges: RidgeSeries[] = [];
  let maxGlobalDensity = 0;

  for (let i = 0; i < groupOrder.length; i++) {
    const key = groupOrder[i]!;
    const label = displaySeriesLabel(spec, key);
    const isHighlight =
      highlightSet.size > 0 ? highlightSet.has(key) : i === 0;

    if (yField) {
      const pts = binnedMap.get(key)!;
      const res = interpolateDensity(pts, grid);
      if (res.maxDensity > maxGlobalDensity) maxGlobalDensity = res.maxDensity;
      if (pts.length === 1) {
        notes.push(`Ridge "${key}" has a single pre-binned point; rendered as spike.`);
      }
      ridges.push({
        key,
        label,
        density: res.density,
        maxDensity: res.maxDensity,
        p50: res.p50,
        p95: res.p95,
        count: pts.length,
        isImpulse: pts.length === 1,
        isHighlight,
      });
    } else {
      const vals = rawMap.get(key)!;
      const kde = histogramKde(vals, {
        min: xMin,
        max: xMax,
        bins: 256,
        gridPoints,
        bandwidth: spec.bandwidth,
      });
      if (kde.isImpulse) {
        notes.push(`Ridge "${key}" has n=1; rendered as sharp impulse peak.`);
      }
      if (kde.maxDensity > maxGlobalDensity) maxGlobalDensity = kde.maxDensity;
      ridges.push({
        key,
        label,
        density: kde.density,
        maxDensity: kde.maxDensity,
        p50: kde.p50,
        p95: kde.p95,
        count: vals.length,
        isImpulse: kde.isImpulse,
        isHighlight,
      });
    }
  }

  const maxLabelW = Math.min(
    180,
    Math.max(
      96,
      ...ridges.map((r) => measureText(r.label, 11, { fontKind: "sans", fontWeight: 600 }) + 18),
    ),
  );

  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 820,
    defaultHeight: Math.max(420, Math.min(680, 210 + ridges.length * 42)),
    defaultPlate: "02-RDG",
    leftGutterWidth: maxLabelW,
    rightGutterWidth: 90,
    bottomAxisHeight: 36,
    minPlotHeight: 220,
  });

  const { plotBox } = frame.boxes;
  const idPrefix = frame.idPrefix;
  const isArchitect = theme.supportsHatch;
  const overlap = Math.max(1.0, Math.min(2.4, spec.ridgeOverlap ?? 1.55));
  const xScale = computeNiceScale(xMin, xMax, {
    tickCount: spec.xAxis?.tickCount ?? 6,
    includeZero: spec.xAxis?.includeZero,
    hasExplicitMin: hasExpXMin,
    hasExplicitMax: hasExpXMax,
    clampBounds: resolvePercentClampBounds(spec.xAxis, globalMin, globalMax),
  });
  const sx = (v: number) =>
    plotBox.x + ((v - xScale.min) / Math.max(xScale.max - xScale.min, 1e-9)) * plotBox.width;
  const xFmt = spec.xAxis?.format ?? "auto";
  const formatX = (v: number) =>
    formatValue(v, xFmt, {
      prefix: spec.xAxis?.prefix,
      suffix: spec.xAxis?.suffix,
    });

  // Top-to-bottom ridge baselines leaving headroom for top peak
  const step = plotBox.height / Math.max(1, ridges.length + 0.5);
  const y0 = plotBox.y + step * 1.15;
  const ridgeH = step * overlap;

  // Vertical gradient defs per ridge
  const extraDefs: string[] = [];
  for (let i = 0; i < ridges.length; i++) {
    const r = ridges[i]!;
    const col = r.isHighlight ? theme.accent : theme.palette[(i % (theme.palette.length - 1)) + 1]!;
    extraDefs.push(
      el(
        "linearGradient",
        {
          id: `${idPrefix}-rg-${i}`,
          x1: "0",
          y1: "0",
          x2: "0",
          y2: "1",
        },
        [
          el("stop", { offset: "0%", "stop-color": col, "stop-opacity": r.isHighlight ? 0.72 : 0.44 }),
          el("stop", { offset: "100%", "stop-color": col, "stop-opacity": 0.06 }),
        ],
      ),
    );
  }

  const bodyParts: string[] = [];
  let truncatedTexts = 0;

  // Vertical reference gridlines + X ticks
  for (let i = 0; i < xScale.ticks.length; i++) {
    const tk = xScale.ticks[i]!;
    if (tk < xScale.min - 1e-9 || tk > xScale.max + 1e-9) continue;
    const xx = sx(tk);
    bodyParts.push(
      el("line", {
        x1: fmtCoord(xx),
        y1: fmtCoord(plotBox.y + 4),
        x2: fmtCoord(xx),
        y2: fmtCoord(y0 + (ridges.length - 1) * step + 6),
        stroke: theme.rule,
        "stroke-width": tk === 0 ? 1.1 : 0.7,
        "stroke-dasharray": tk === 0 ? undefined : "2,3",
        class: "pp-rule",
      }),
      text(formatX(tk), {
        x: fmtCoord(xx),
        y: fmtCoord(y0 + (ridges.length - 1) * step + 22),
        "text-anchor": "middle",
        "font-family": theme.fontMono,
        "font-size": 9.8,
        fill: theme.muted,
        class: "pp-muted",
      }),
    );
  }

  // Render top-to-bottom: opaque paper mask -> vertical gradient fill -> crest line -> P50/P95
  for (let i = 0; i < ridges.length; i++) {
    const r = ridges[i]!;
    const baseY = y0 + i * step;
    const col = r.isHighlight ? theme.accent : theme.palette[(i % (theme.palette.length - 1)) + 1]!;
    const peakDen = Math.max(r.maxDensity, maxGlobalDensity * 0.15, 1e-9);

    let lineD = "";
    for (let g = 0; g < grid.length; g++) {
      const xx = sx(grid[g]!);
      const norm = Math.min(1, r.density[g]! / (maxGlobalDensity > 0 ? Math.max(maxGlobalDensity, peakDen) : 1));
      const yy = baseY - norm * ridgeH;
      lineD += `${g === 0 ? "M" : "L"}${fmtCoord(xx)},${fmtCoord(yy)}`;
    }
    const areaD = `${lineD} L${fmtCoord(sx(grid[grid.length - 1]!))},${fmtCoord(baseY)} L${fmtCoord(sx(grid[0]!))},${fmtCoord(baseY)} Z`;

    const mx = sx(r.p50);
    const p95x = sx(r.p95);
    const lblFit = truncateText(r.label, maxLabelW - 14, 11, {
      fontKind: theme.bodyFontKind,
      fontWeight: r.isHighlight ? 700 : 500,
    });
    if (lblFit.truncated) truncatedTexts++;
    const tip = `${r.label} · n=${r.count} · P50=${formatX(r.p50)} · P95=${formatX(r.p95)}`;

    const fillDef = isArchitect
      ? r.isHighlight
        ? `url(#${idPrefix}-hatch-0)`
        : `url(#${idPrefix}-hatch-${(i % 4) + 1})`
      : `url(#${idPrefix}-rg-${i})`;

    bodyParts.push(
      el(
        "g",
        {
          "data-interactive": `rg-${i}`,
          "data-group": `rg-${i}`,
          "data-tip": tip,
        },
        [
          // Opaque paper mask hides back ridges for crisp 3D horizon depth
          el("path", { d: areaD, fill: theme.paper, class: "pp-paper" }),
          el("path", { d: areaD, fill: fillDef }),
          el("path", {
            d: lineD,
            fill: "none",
            stroke: col,
            "stroke-width": r.isHighlight ? 2.3 : 1.45,
            filter: theme.supportsGlow && r.isHighlight ? `url(#${idPrefix}-glow)` : undefined,
          }),
          el("line", {
            x1: fmtCoord(plotBox.x),
            y1: fmtCoord(baseY),
            x2: fmtCoord(plotBox.x + plotBox.width),
            y2: fmtCoord(baseY),
            stroke: theme.rule,
            "stroke-width": 0.7,
            class: "pp-rule",
          }),
          // P50 dashed median tick
          el("line", {
            x1: fmtCoord(mx),
            y1: fmtCoord(baseY),
            x2: fmtCoord(mx),
            y2: fmtCoord(baseY - ridgeH * 0.85),
            stroke: col,
            "stroke-width": 1,
            "stroke-dasharray": "2,2",
            opacity: 0.82,
          }),
          // P95 tail marker dot
          el("circle", {
            cx: fmtCoord(p95x),
            cy: fmtCoord(baseY),
            r: 3.1,
            fill: col,
            stroke: theme.paper,
            "stroke-width": 1,
          }),
          text(lblFit.text, {
            x: fmtCoord(plotBox.x - 10),
            y: fmtCoord(baseY + 3.2),
            "text-anchor": "end",
            "font-family": theme.fontBody,
            "font-size": 11,
            "font-weight": r.isHighlight ? 700 : 500,
            fill: r.isHighlight ? theme.accent : theme.ink,
          }),
          text(`P95 ${formatX(r.p95)}`, {
            x: fmtCoord(plotBox.x + plotBox.width + 10),
            y: fmtCoord(baseY + 3.2),
            "font-family": theme.fontMono,
            "font-size": 9.4,
            "font-weight": r.isHighlight ? 700 : 500,
            fill: r.isHighlight ? theme.accent : theme.muted,
          }),
        ],
      ),
    );
  }

  return finalizeSvg(
    spec,
    frame,
    extraDefs,
    bodyParts.join(compact ? "" : "\n"),
    {
      seriesCount: ridges.length,
      pointCount: rows.length,
      rowCount: rows.length,
      droppedLabels: 0,
      demotedLegend: false,
      layoutPasses: 1,
      truncatedTexts,
      notes: notes.length > 0 ? notes : undefined,
    },
    compact,
  );
}
