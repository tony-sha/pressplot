import {
  PressPlotError,
  type ChartSpec,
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
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import { decimateXTicks } from "../../../layout/ticks.js";
import { el, text } from "../../svg-builder.js";
import { buildThemeFrame, haloAttrs } from "../../chrome.js";
import {
  aggregateNumeric,
  applyCategoryOrder,
  assembleSvg,
  estimateLeftGutter,
  finalizeFindings,
  formatAxisNumber,
  getCell,
  humanizeField,
  isNullishCell,
  readCategory,
  renderHorizontalGridAndYAxis,
  renderTopLegend,
  requireField,
  tipAttrs,
  validateBaseSpec,
  type CoreChartRendererContext,
  type CoreChartRenderOutput,
} from "./shared.js";

interface DumbbellItem {
  cat: string;
  start: number;
  end: number;
  delta: number;
  gap: number;
}

export function renderDumbbell(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): CoreChartRenderOutput {
  const { width, height, compact, resolved, highlightSet } =
    validateBaseSpec(spec, ctx);
  const theme = resolved.theme;
  const xField = requireField(spec, spec.x, "x");
  const yField = requireField(spec, spec.y, "y");
  const yStartField = requireField(spec, spec.yStart, "yStart");
  const aggMode = spec.aggregate ?? "none";
  const orientation = spec.orientation ?? "horizontal";
  const showDelta = spec.showDelta !== false;
  const sortBy = spec.dumbbellSortBy ?? "end";
  const findings: LintFinding[] = [];

  const catEncounter: string[] = [];
  const catSeen = new Set<string>();
  const buckets = new Map<string, { starts: number[]; ends: number[] }>();

  for (let i = 0; i < spec.data.length; i++) {
    const row = spec.data[i];
    if (!row || typeof row !== "object") {
      throw new PressPlotError("VALIDATION_ERROR", `Row ${i} must be an object.`, {
        rowIndex: i,
      });
    }
    const cat = readCategory(row, xField);
    if (cat === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing or invalid category "${xField}" at row ${i}.`,
        { field: xField, rowIndex: i },
      );
    }

    const rawStart = getCell(row, yStartField);
    if (isNullishCell(rawStart)) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing/null "${yStartField}" at row ${i} is not allowed for dumbbell charts.`,
        { field: yStartField, rowIndex: i },
      );
    }
    const startVal = parseStrictNumber(rawStart);
    if (startVal === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Invalid numeric value "${String(rawStart)}" for "${yStartField}" at row ${i}.`,
        { field: yStartField, rowIndex: i },
      );
    }

    const rawEnd = getCell(row, yField);
    if (isNullishCell(rawEnd)) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing/null "${yField}" at row ${i} is not allowed for dumbbell charts.`,
        { field: yField, rowIndex: i },
      );
    }
    const endVal = parseStrictNumber(rawEnd);
    if (endVal === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Invalid numeric value "${String(rawEnd)}" for "${yField}" at row ${i}.`,
        { field: yField, rowIndex: i },
      );
    }

    let bucket = buckets.get(cat);
    if (!bucket) {
      catSeen.add(cat);
      catEncounter.push(cat);
      bucket = { starts: [], ends: [] };
      buckets.set(cat, bucket);
    } else if (aggMode === "none") {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Duplicate category "${cat}" at row ${i}. Set aggregate to "sum" or "mean".`,
        { field: xField, rowIndex: i },
      );
    }
    bucket.starts.push(startVal);
    bucket.ends.push(endVal);
  }

  const orderedCats = applyCategoryOrder(catEncounter, spec, findings);
  const items: DumbbellItem[] = [];
  let minV = Infinity;
  let maxV = -Infinity;

  for (let i = 0; i < orderedCats.length; i++) {
    const cat = orderedCats[i]!;
    const bucket = buckets.get(cat)!;
    const start =
      bucket.starts.length === 1
        ? bucket.starts[0]!
        : aggregateNumeric(bucket.starts, aggMode === "mean" ? "mean" : "sum");
    const end =
      bucket.ends.length === 1
        ? bucket.ends[0]!
        : aggregateNumeric(bucket.ends, aggMode === "mean" ? "mean" : "sum");
    const delta = normalizeZero(end - start);
    const gap = Math.abs(delta);
    items.push({ cat, start, end, delta, gap });
    if (start < minV) minV = start;
    if (end < minV) minV = end;
    if (start > maxV) maxV = start;
    if (end > maxV) maxV = end;
  }

  const hasExplicitOrder = (spec.xAxis?.order?.length ?? 0) > 0;
  const sortMode = spec.sort ?? (hasExplicitOrder ? "none" : "desc");
  if (!hasExplicitOrder && sortMode !== "none") {
    const metricOf = (it: DumbbellItem): number => {
      switch (sortBy) {
        case "start":
          return it.start;
        case "gap":
          return it.gap;
        case "delta":
          return it.delta;
        case "end":
        default:
          return it.end;
      }
    };
    items.sort((a, b) => {
      const ma = metricOf(a);
      const mb = metricOf(b);
      if (ma !== mb) return sortMode === "asc" ? ma - mb : mb - ma;
      return a.cat < b.cat ? -1 : a.cat > b.cat ? 1 : 0;
    });
  }

  const rawDataMinV = minV;
  const rawDataMaxV = maxV;
  const hasExpMinV = spec.yAxis?.min !== undefined && Number.isFinite(spec.yAxis.min);
  const hasExpMaxV = spec.yAxis?.max !== undefined && Number.isFinite(spec.yAxis.max);
  if (hasExpMinV) {
    minV = spec.yAxis!.min!;
  }
  if (hasExpMaxV) {
    maxV = spec.yAxis!.max!;
  }
  if (hasExpMinV && hasExpMaxV && minV >= maxV) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `yAxis.min (${minV}) must be strictly less than yAxis.max (${maxV}).`,
      { field: "yAxis" },
    );
  }

  const valScale = computeNiceScale(minV, maxV, {
    includeZero: spec.yAxis?.includeZero ?? false,
    tickCount: spec.yAxis?.tickCount ?? 5,
    padFactor: 0.08,
    hasExplicitMin: hasExpMinV,
    hasExplicitMax: hasExpMaxV,
    clampBounds: resolvePercentClampBounds(spec.yAxis, rawDataMinV, rawDataMaxV),
  });

  const formatV = (v: number): string => formatAxisNumber(v, spec.yAxis);
  const startLabel = spec.yStartLabel?.trim() || humanizeField(yStartField);
  const endLabel = spec.yEndLabel?.trim() || humanizeField(yField);
  const deltaLabels = items.map((it) =>
    formatDelta(it.delta, {
      mode: spec.deltaMode ?? "auto",
      format: spec.yAxis?.format ?? "auto",
      baseValue: it.start,
      unicodeMinus: true,
    }),
  );

  let maxCatW = 0;
  for (let i = 0; i < items.length; i++) {
    const w = measureText(items[i]!.cat, 11, { fontKind: theme.bodyFontKind });
    if (w > maxCatW) maxCatW = w;
  }
  let maxDeltaW = 0;
  if (showDelta && orientation === "horizontal") {
    for (let i = 0; i < deltaLabels.length; i++) {
      const w = measureText(deltaLabels[i]!, 10, { fontKind: "mono", fontWeight: 600 });
      if (w > maxDeltaW) maxDeltaW = w;
    }
  }

  const leftGutterW =
    orientation === "horizontal"
      ? Math.max(88, Math.min(200, Math.ceil(maxCatW + 18)))
      : estimateLeftGutter(valScale.ticks.map(formatV), theme, spec.yAxis?.label);
  const rightGutterW =
    showDelta && orientation === "horizontal" ? Math.ceil(maxDeltaW + 22) : 16;

  const legendItems = [startLabel, endLabel];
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
    legendMode: spec.legend === "none" ? "none" : "top",
    directLabels: false,
    leftGutterWidth: leftGutterW,
    rightGutterWidth: rightGutterW,
    bottomAxisHeight:
      orientation === "horizontal"
        ? spec.yAxis?.label?.trim()
          ? 48
          : 28
        : spec.xAxis?.label?.trim()
          ? 44
          : 28,
    minPlotHeight: orientation === "horizontal" ? Math.max(180, items.length * 32 + 16) : 220,
    hashSeed: ctx?.hashSeed,
    compact,
    locale: ctx?.locale,
  });

  const { plotBox } = frame.boxes;
  const hasHighlight = highlightSet.size > 0;
  const startColor = theme.muted;
  const endColor = theme.accent;

  const bodyParts: string[] = [];
  if (spec.legend !== "none") {
    bodyParts.push(
      renderTopLegend(
        [
          { label: startLabel, color: startColor },
          { label: endLabel, color: endColor },
        ],
        frame,
      ),
    );
  }

  const shapeParts: string[] = [];
  const labelParts: string[] = [];
  const axisParts: string[] = [];

  if (orientation === "horizontal") {
    const xMap = (v: number): number => valScale.map(v, plotBox.x, plotBox.x + plotBox.width);

    for (let i = 0; i < valScale.ticks.length; i++) {
      const t = valScale.ticks[i]!;
      const px = xMap(t);
      const isZero = Math.abs(t) < 1e-9;
      axisParts.push(
        el("line", {
          x1: fmtCoord(px),
          y1: fmtCoord(plotBox.y),
          x2: fmtCoord(px),
          y2: fmtCoord(plotBox.y + plotBox.height),
          stroke: isZero ? theme.ink : theme.grid,
          "stroke-width": isZero ? 1.4 : 0.8,
          class: isZero ? "pp-ink-stroke" : "pp-grid",
        }),
        text(formatV(t), {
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

    const rowH = plotBox.height / Math.max(1, items.length);
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      const cy = plotBox.y + (i + 0.5) * rowH;
      const sx = xMap(it.start);
      const ex = xMap(it.end);
      const isSpot = !hasHighlight || highlightSet.has(it.cat);
      const stemColor =
        hasHighlight && !isSpot
          ? theme.neutral
          : it.delta >= 0
            ? theme.positive
            : theme.negative;
      const deltaTxt = deltaLabels[i]!;
      const tip = `${it.cat}\n${startLabel}: ${formatV(it.start)}\n${endLabel}: ${formatV(it.end)}\nΔ ${deltaTxt}`;

      // Subtle guide rule per row
      shapeParts.push(
        el("line", {
          x1: fmtCoord(plotBox.x),
          y1: fmtCoord(cy),
          x2: fmtCoord(plotBox.x + plotBox.width),
          y2: fmtCoord(cy),
          stroke: theme.grid,
          "stroke-width": 0.6,
          "stroke-dasharray": "2 4",
          opacity: 0.55,
        }),
      );

      // Connecting bar
      shapeParts.push(
        el("line", {
          x1: fmtCoord(sx),
          y1: fmtCoord(cy),
          x2: fmtCoord(ex),
          y2: fmtCoord(cy),
          stroke: stemColor,
          "stroke-width": isSpot && hasHighlight ? 3.4 : 2.6,
          "stroke-linecap": "round",
          opacity: hasHighlight && !isSpot ? 0.3 : 0.85,
          ...tipAttrs(tip, i),
        }),
      );

      // Start marker (hollow paper-filled dot)
      shapeParts.push(
        el("circle", {
          cx: fmtCoord(sx),
          cy: fmtCoord(cy),
          r: 4.8,
          fill: theme.paper,
          stroke: hasHighlight && !isSpot ? theme.neutral : theme.secondary,
          "stroke-width": 2,
          opacity: hasHighlight && !isSpot ? 0.4 : 1,
          ...tipAttrs(tip, i),
        }),
      );

      // End marker (solid accent dot)
      shapeParts.push(
        el("circle", {
          cx: fmtCoord(ex),
          cy: fmtCoord(cy),
          r: isSpot && hasHighlight ? 6 : 5.2,
          fill: hasHighlight && !isSpot ? theme.neutral : endColor,
          stroke: theme.paper,
          "stroke-width": 1.3,
          opacity: hasHighlight && !isSpot ? 0.4 : 1,
          ...tipAttrs(tip, i),
        }),
      );

      const catTrunc = truncateText(it.cat, leftGutterW - 14, 11, {
        fontKind: theme.bodyFontKind,
        fontWeight: isSpot && hasHighlight ? 700 : 400,
      });
      axisParts.push(
        text(catTrunc.text, {
          x: fmtCoord(plotBox.x - 10),
          y: fmtCoord(cy + 3.8),
          "text-anchor": "end",
          "font-family": theme.fontBody,
          "font-size": 11,
          "font-weight": isSpot && hasHighlight ? 700 : 400,
          fill: isSpot ? theme.ink : theme.muted,
          class: isSpot ? "pp-ink" : "pp-muted",
        }),
      );

      if (showDelta) {
        labelParts.push(
          text(deltaTxt, {
            x: fmtCoord(plotBox.x + plotBox.width + 10),
            y: fmtCoord(cy + 3.6),
            "text-anchor": "start",
            "font-family": theme.fontMono,
            "font-size": 10,
            "font-weight": 600,
            fill: hasHighlight && !isSpot ? theme.muted : it.delta >= 0 ? theme.positive : theme.negative,
          }),
        );
      }
    }

    if (spec.yAxis?.label?.trim()) {
      axisParts.push(
        text(spec.yAxis.label.trim(), {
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
  } else {
    // Vertical dumbbells
    const yMap = (v: number): number => valScale.map(v, plotBox.y + plotBox.height, plotBox.y);
    bodyParts.push(
      renderHorizontalGridAndYAxis(valScale.ticks, yMap, plotBox, theme, formatV, {
        boldZero: valScale.min < 0 && valScale.max > 0,
        axisLabel: spec.yAxis?.label,
      }),
    );

    const slotW = plotBox.width / Math.max(1, items.length);
    const xTicks: { label: string; x: number }[] = [];

    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      const cx = plotBox.x + (i + 0.5) * slotW;
      const sy = yMap(it.start);
      const ey = yMap(it.end);
      const isSpot = !hasHighlight || highlightSet.has(it.cat);
      const stemColor =
        hasHighlight && !isSpot
          ? theme.neutral
          : it.delta >= 0
            ? theme.positive
            : theme.negative;
      const deltaTxt = deltaLabels[i]!;
      const tip = `${it.cat}\n${startLabel}: ${formatV(it.start)}\n${endLabel}: ${formatV(it.end)}\nΔ ${deltaTxt}`;
      xTicks.push({ label: it.cat, x: cx });

      shapeParts.push(
        el("line", {
          x1: fmtCoord(cx),
          y1: fmtCoord(sy),
          x2: fmtCoord(cx),
          y2: fmtCoord(ey),
          stroke: stemColor,
          "stroke-width": 2.6,
          "stroke-linecap": "round",
          opacity: hasHighlight && !isSpot ? 0.3 : 0.85,
          ...tipAttrs(tip, i),
        }),
        el("circle", {
          cx: fmtCoord(cx),
          cy: fmtCoord(sy),
          r: 4.6,
          fill: theme.paper,
          stroke: theme.secondary,
          "stroke-width": 2,
          ...tipAttrs(tip, i),
        }),
        el("circle", {
          cx: fmtCoord(cx),
          cy: fmtCoord(ey),
          r: 5.2,
          fill: hasHighlight && !isSpot ? theme.neutral : endColor,
          stroke: theme.paper,
          "stroke-width": 1.3,
          ...tipAttrs(tip, i),
        }),
      );

      if (showDelta) {
        const topY = Math.max(plotBox.y + 10, Math.min(sy, ey) - 10);
        labelParts.push(
          text(deltaTxt, {
            x: fmtCoord(cx),
            y: fmtCoord(topY),
            "text-anchor": "middle",
            "font-family": theme.fontMono,
            "font-size": 9.5,
            "font-weight": 600,
            fill: it.delta >= 0 ? theme.positive : theme.negative,
            ...haloAttrs(theme, 2.4),
          }),
        );
      }
    }

    const dec = decimateXTicks(xTicks, { fontSize: 10.5, fontKind: theme.bodyFontKind, minGap: 8 });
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

    if (spec.xAxis?.label?.trim()) {
      axisParts.push(
        text(spec.xAxis.label.trim(), {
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
  }

  bodyParts.push(el("g", { class: "pp-axis" }, axisParts));
  bodyParts.push(el("g", { class: "pp-dumbbells" }, shapeParts));
  if (labelParts.length > 0) bodyParts.push(el("g", { class: "pp-deltas" }, labelParts));

  const telemetry: RenderTelemetry = {
    width: frame.boxes.width,
    height: frame.boxes.height,
    seriesCount: 2,
    pointCount: items.length * 2,
    rowCount: spec.data.length,
    droppedLabels: 0,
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
    idPrefix: frame.idPrefix,
    telemetry,
    findings: finalizeFindings(spec, telemetry, findings),
  };
}
