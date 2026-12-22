import {
  PressPlotError,
  type ChartSpec,
  type LintFinding,
  type RenderTelemetry,
} from "../../../types/index.js";
import { computeNiceScale, resolvePercentClampBounds } from "../../../utils/nice-scale.js";
import {
  fmtCoord,
  formatValue,
  normalizeZero,
  parseStrictNumber,
} from "../../../utils/number-format.js";
import { detectTimeColumn } from "../../../utils/time.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import { decimateXTicks } from "../../../layout/ticks.js";
import { el, text } from "../../svg-builder.js";
import {
  buildThemeFrame,
  haloAttrs,
  risographContainerAttrs,
  risographOverprintAttrs,
  seriesFill,
} from "../../chrome.js";
import {
  aggregateNumeric,
  applyCategoryOrder,
  assembleSvg,
  estimateLeftGutter,
  finalizeFindings,
  formatAxisNumber,
  getCell,
  getSeriesLabel,
  isNullishCell,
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

export function renderBar(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): CoreChartRenderOutput {
  const { width, height, compact, resolved, palette, highlightSet } =
    validateBaseSpec(spec, ctx);
  const theme = resolved.theme;
  const xField = requireField(spec, spec.x, "x");
  const yField = requireField(spec, spec.y, "y");
  const seriesField = spec.series;
  const stackMode = spec.stack ?? "none";
  const aggMode = spec.aggregate ?? "none";
  const findings: LintFinding[] = [];

  const catEncounter: string[] = [];
  const catSeen = new Set<string>();
  const seriesEncounter: string[] = [];
  const seriesSeen = new Set<string>();
  const rawXValues: unknown[] = [];

  // Map<category, Map<seriesKey, number[]>>
  const buckets = new Map<string, Map<string, number[]>>();
  // Optional per-(category, series) custom label
  const customLabels = new Map<string, Map<string, string>>();

  for (let i = 0; i < spec.data.length; i++) {
    const row = spec.data[i];
    if (!row || typeof row !== "object") {
      throw new PressPlotError("VALIDATION_ERROR", `Row ${i} must be an object.`, {
        rowIndex: i,
      });
    }
    const rawX = getCell(row, xField);
    rawXValues.push(rawX);
    const cat = readCategory(row, xField);
    if (cat === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing or invalid category "${xField}" at row ${i}.`,
        { field: xField, rowIndex: i },
      );
    }

    const rawY = getCell(row, yField);
    if (isNullishCell(rawY)) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing/null value "${yField}" at row ${i} is not allowed for bar charts.`,
        { field: yField, rowIndex: i },
      );
    }
    const yVal = parseStrictNumber(rawY);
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
        `Percent-stacked bar charts reject negative values (${yVal}) at row ${i}.`,
        { field: yField, rowIndex: i },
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

    if (!catSeen.has(cat)) {
      catSeen.add(cat);
      catEncounter.push(cat);
    }
    if (!seriesSeen.has(sKey)) {
      seriesSeen.add(sKey);
      seriesEncounter.push(sKey);
      requireSeriesLimit(seriesEncounter.length);
    }

    let sMap = buckets.get(cat);
    if (!sMap) {
      sMap = new Map<string, number[]>();
      buckets.set(cat, sMap);
    }
    let arr = sMap.get(sKey);
    if (!arr) {
      arr = [];
      sMap.set(sKey, arr);
    } else if (aggMode === "none") {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Duplicate (x="${cat}", series="${sKey === DEFAULT_SERIES_KEY ? "" : sKey}") at row ${i}. Set aggregate to "sum" or "mean".`,
        { field: xField, rowIndex: i },
      );
    }
    arr.push(yVal);

    if (spec.label) {
      const lbl = readCategory(row, spec.label);
      if (lbl !== null) {
        let lMap = customLabels.get(cat);
        if (!lMap) {
          lMap = new Map<string, string>();
          customLabels.set(cat, lMap);
        }
        lMap.set(sKey, lbl);
      }
    }
  }

  // Collapse aggregated values into Map<cat, Map<series, number>>
  const values = new Map<string, Map<string, number>>();
  const catTotals = new Map<string, number>();
  const catPosTotals = new Map<string, number>();
  const catNegTotals = new Map<string, number>();
  let pointCount = 0;
  let zeroSumCount = 0;

  for (let ci = 0; ci < catEncounter.length; ci++) {
    const cat = catEncounter[ci]!;
    const sMap = buckets.get(cat)!;
    const collapsed = new Map<string, number>();
    let total = 0;
    let posSum = 0;
    let negSum = 0;

    for (let si = 0; si < seriesEncounter.length; si++) {
      const sKey = seriesEncounter[si]!;
      const arr = sMap.get(sKey);
      if (!arr || arr.length === 0) continue;
      const v =
        arr.length === 1
          ? arr[0]!
          : aggregateNumeric(arr, aggMode === "mean" ? "mean" : "sum");
      collapsed.set(sKey, v);
      total += v;
      if (v >= 0) posSum += v;
      else negSum += v;
      pointCount++;
    }

    if (stackMode === "percent" && total === 0) {
      zeroSumCount++;
    }
    values.set(cat, collapsed);
    catTotals.set(cat, normalizeZero(total));
    catPosTotals.set(cat, normalizeZero(posSum));
    catNegTotals.set(cat, normalizeZero(negSum));
  }

  if (zeroSumCount > 0) {
    findings.push({
      ruleId: "percent-zero-sum",
      severity: "info",
      message: `${zeroSumCount} categor${zeroSumCount === 1 ? "y has" : "ies have"} zero total sum and render as empty 0-height bars.`,
    });
  }

  // Detect temporal X to decide default sort
  const timeCheck =
    spec.xAxis?.type === "time"
      ? { isTime: true }
      : spec.xAxis?.type === "category"
        ? { isTime: false }
        : detectTimeColumn(rawXValues);

  let categories = applyCategoryOrder(catEncounter, spec, findings);
  const hasExplicitOrder = (spec.xAxis?.order?.length ?? 0) > 0;
  const sortMode =
    spec.sort ?? (hasExplicitOrder || timeCheck.isTime ? "none" : "desc");

  if (!hasExplicitOrder && sortMode !== "none") {
    categories = [...categories].sort((a, b) => {
      const va = catTotals.get(a) ?? 0;
      const vb = catTotals.get(b) ?? 0;
      if (va !== vb) return sortMode === "asc" ? va - vb : vb - va;
      return a < b ? -1 : a > b ? 1 : 0;
    });
  }

  // Orientation: auto switches to horizontal if > 6 categories or long labels
  let maxLabelW = 0;
  for (let i = 0; i < categories.length; i++) {
    const w = measureText(categories[i]!, 11, { fontKind: theme.bodyFontKind });
    if (w > maxLabelW) maxLabelW = w;
  }
  const orientation =
    spec.orientation ??
    (categories.length > 6 || maxLabelW > 90 ? "horizontal" : "vertical");

  const hasMultipleSeries = Boolean(seriesField && seriesEncounter.length > 1);
  const effectiveStack =
    stackMode !== "none" && seriesEncounter.length >= 1 ? stackMode : "none";

  // Value domain
  let rawMin = 0;
  let rawMax = 0;
  if (effectiveStack === "percent") {
    rawMin = 0;
    rawMax = 100;
  } else if (effectiveStack === "stacked") {
    for (let i = 0; i < categories.length; i++) {
      const cat = categories[i]!;
      const p = catPosTotals.get(cat) ?? 0;
      const n = catNegTotals.get(cat) ?? 0;
      if (p > rawMax) rawMax = p;
      if (n < rawMin) rawMin = n;
    }
  } else {
    for (let i = 0; i < categories.length; i++) {
      const sMap = values.get(categories[i]!)!;
      for (const v of sMap.values()) {
        if (v > rawMax) rawMax = v;
        if (v < rawMin) rawMin = v;
      }
    }
  }

  const rawDataMin = rawMin;
  const rawDataMax = rawMax;
  const includeZero =
    effectiveStack === "percent" ? true : (spec.yAxis?.includeZero ?? true);
  let hasExpMin = false;
  let hasExpMax = false;
  let clampBounds: { min?: number; max?: number } | undefined;
  if (effectiveStack === "percent") {
    hasExpMin = true;
    hasExpMax = true;
    clampBounds = { min: 0, max: 100 };
  } else {
    hasExpMin = spec.yAxis?.min !== undefined && Number.isFinite(spec.yAxis.min);
    hasExpMax = spec.yAxis?.max !== undefined && Number.isFinite(spec.yAxis.max);
    if (hasExpMin) {
      rawMin = spec.yAxis!.min!;
    }
    if (hasExpMax) {
      rawMax = spec.yAxis!.max!;
    }
    if (hasExpMin && hasExpMax && rawMin >= rawMax) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `yAxis.min (${rawMin}) must be strictly less than yAxis.max (${rawMax}).`,
        { field: "yAxis" },
      );
    }
    clampBounds = resolvePercentClampBounds(spec.yAxis, rawDataMin, rawDataMax);
  }

  const valScale = computeNiceScale(rawMin, rawMax, {
    includeZero,
    tickCount: spec.yAxis?.tickCount ?? 5,
    hasExplicitMin: hasExpMin,
    hasExplicitMax: hasExpMax,
    clampBounds,
  });

  const formatTick = (v: number): string =>
    effectiveStack === "percent" && !spec.yAxis?.format
      ? formatValue(v, "percent", { unicodeMinus: true })
      : formatAxisNumber(v, spec.yAxis);

  const tickLabels = valScale.ticks.map(formatTick);
  const legendItems = hasMultipleSeries
    ? seriesEncounter.map((sKey) => getSeriesLabel(spec, sKey))
    : [];
  const showLegend =
    hasMultipleSeries && spec.legend !== "none" ? "top" : "none";

  const leftGutterW =
    orientation === "horizontal"
      ? Math.max(88, Math.min(200, Math.ceil(maxLabelW + 18)))
      : estimateLeftGutter(tickLabels, theme, spec.yAxis?.label);

  const minPlotH =
    orientation === "horizontal"
      ? Math.max(180, categories.length * 28 + 20)
      : 210;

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
    legendMode: showLegend,
    directLabels: false,
    leftGutterWidth: leftGutterW,
    rightGutterWidth: spec.showValues ? 36 : 16,
    bottomAxisHeight:
      orientation === "horizontal"
        ? spec.yAxis?.label?.trim()
          ? 48
          : 28
        : spec.xAxis?.label?.trim()
          ? 44
          : 28,
    minPlotHeight: minPlotH,
    hashSeed: ctx?.hashSeed,
    compact,
    locale: ctx?.locale,
  });

  const { plotBox } = frame.boxes;
  const idPrefix = frame.idPrefix;
  const hasHighlight = highlightSet.size > 0;
  const seriesCount = seriesEncounter.length;
  const isRiso = theme.styleKind === "risograph";
  const isArchitect = theme.supportsHatch;

  const legendEntries = legendItems.map((label, idx) => ({
    label,
    color: seriesColor(palette, idx),
    hatchFill: isArchitect
      ? seriesFill(theme, idx, idPrefix, { spotlightAccent: hasHighlight })
      : undefined,
  }));

  const bodyParts: string[] = [];
  if (showLegend === "top") {
    bodyParts.push(renderTopLegend(legendEntries, frame));
  }

  let decimatedRatio = 0;
  const barGroupParts: string[] = [];
  const labelParts: string[] = [];
  const axisParts: string[] = [];

  const getFill = (sKey: string, sIdx: number, cat: string): { fill: string; dimmed: boolean } => {
    const isSpot =
      !hasHighlight ||
      highlightSet.has(sKey) ||
      highlightSet.has(cat) ||
      highlightSet.has(getSeriesLabel(spec, sKey));
    const fill = isArchitect
      ? seriesFill(theme, sIdx, idPrefix, {
          spotlightAccent: hasHighlight && isSpot,
        })
      : hasHighlight && !isSpot
        ? theme.neutral
        : seriesColor(palette, sIdx);
    return { fill, dimmed: hasHighlight && !isSpot };
  };

  if (orientation === "vertical") {
    bodyParts.push(
      renderHorizontalGridAndYAxis(valScale.ticks, (v) => valScale.map(v, plotBox.y + plotBox.height, plotBox.y), plotBox, theme, formatTick, {
        boldZero: true,
        axisLabel: spec.yAxis?.label,
      }),
    );

    const slotW = plotBox.width / Math.max(1, categories.length);
    const groupPad = Math.max(4, Math.min(18, slotW * 0.2));
    const groupW = Math.max(4, slotW - groupPad * 2);
    const xTicks: { label: string; x: number }[] = [];

    for (let ci = 0; ci < categories.length; ci++) {
      const cat = categories[ci]!;
      const slotX = plotBox.x + ci * slotW;
      const centerX = slotX + slotW / 2;
      xTicks.push({ label: cat, x: centerX });

      const sMap = values.get(cat)!;
      const catSum = catTotals.get(cat) ?? 0;
      let posAcc = 0;
      let negAcc = 0;

      if (effectiveStack === "stacked" || effectiveStack === "percent") {
        for (let si = 0; si < seriesCount; si++) {
          const sKey = seriesEncounter[si]!;
          const rawVal = sMap.get(sKey);
          if (rawVal === undefined) continue;

          let v0 = 0;
          let v1 = 0;
          if (effectiveStack === "percent") {
            const pct = catSum > 0 ? (rawVal / catSum) * 100 : 0;
            v0 = posAcc;
            v1 = posAcc + pct;
            posAcc = v1;
          } else {
            // Dual positive/negative accumulators prevent negative overlap
            if (rawVal >= 0) {
              v0 = posAcc;
              v1 = posAcc + rawVal;
              posAcc = v1;
            } else {
              v0 = negAcc + rawVal;
              v1 = negAcc;
              negAcc = v0;
            }
          }

          const yTop = valScale.map(Math.max(v0, v1), plotBox.y + plotBox.height, plotBox.y);
          const yBot = valScale.map(Math.min(v0, v1), plotBox.y + plotBox.height, plotBox.y);
          const barH = Math.max(0, yBot - yTop);
          const bx = slotX + groupPad;
          const { fill, dimmed } = getFill(sKey, si, cat);
          const tipVal =
            effectiveStack === "percent"
              ? `${formatValue(catSum > 0 ? (rawVal / catSum) * 100 : 0, "percent")} (${formatTick(rawVal)})`
              : formatAxisNumber(rawVal, spec.yAxis);
          const sDisp = seriesField ? `${getSeriesLabel(spec, sKey)}: ` : "";
          const tip = `${cat}\n${sDisp}${tipVal}`;

          if (isArchitect && barH > 0) {
            // Paper-backed outline keeps hatch strokes crisp
            barGroupParts.push(
              el("rect", {
                x: fmtCoord(bx),
                y: fmtCoord(yTop),
                width: fmtCoord(groupW),
                height: fmtCoord(barH),
                fill: theme.paper,
                stroke: theme.paper,
                "stroke-width": 2,
              }),
            );
          }

          barGroupParts.push(
            el("rect", {
              x: fmtCoord(bx),
              y: fmtCoord(yTop),
              width: fmtCoord(groupW),
              height: fmtCoord(barH),
              fill,
              stroke: isArchitect ? theme.ink : theme.paper,
              "stroke-width": isArchitect ? 0.95 : 0.6,
              opacity: dimmed ? 0.34 : 1,
              class: isArchitect ? undefined : `pp-s${si}`,
              ...(isRiso ? risographOverprintAttrs() : {}),
              ...tipAttrs(tip, si),
            }),
          );

          if (spec.showValues && barH >= 15 && groupW >= 20) {
            const labelTxt =
              effectiveStack === "percent"
                ? formatValue(catSum > 0 ? (rawVal / catSum) * 100 : 0, "percent")
                : formatAxisNumber(rawVal, spec.yAxis);
            labelParts.push(
              text(labelTxt, {
                x: fmtCoord(bx + groupW / 2),
                y: fmtCoord(yTop + barH / 2 + 3.5),
                "text-anchor": "middle",
                "font-family": theme.fontMono,
                "font-size": 9.5,
                "font-weight": 600,
                fill: theme.ink,
                ...haloAttrs(theme, 2.8),
              }),
            );
          }
        }
      } else {
        // Grouped or single bar
        const innerGap = seriesCount > 1 ? Math.max(1, Math.min(4, groupW * 0.06)) : 0;
        const barW = Math.max(
          2,
          (groupW - innerGap * (seriesCount - 1)) / Math.max(1, seriesCount),
        );
        const zeroY = valScale.map(0, plotBox.y + plotBox.height, plotBox.y);

        for (let si = 0; si < seriesCount; si++) {
          const sKey = seriesEncounter[si]!;
          const rawVal = sMap.get(sKey);
          if (rawVal === undefined) continue;

          const valY = valScale.map(rawVal, plotBox.y + plotBox.height, plotBox.y);
          const yTop = Math.min(zeroY, valY);
          const barH = Math.max(0, Math.abs(valY - zeroY));
          const bx = slotX + groupPad + si * (barW + innerGap);
          const { fill, dimmed } = getFill(sKey, si, cat);
          const sDisp = seriesField ? `${getSeriesLabel(spec, sKey)}: ` : "";
          const tip = `${cat}\n${sDisp}${formatAxisNumber(rawVal, spec.yAxis)}`;

          if (isArchitect && barH > 0) {
            barGroupParts.push(
              el("rect", {
                x: fmtCoord(bx),
                y: fmtCoord(yTop),
                width: fmtCoord(barW),
                height: fmtCoord(barH),
                fill: theme.paper,
                stroke: theme.paper,
                "stroke-width": 2,
              }),
            );
          }

          barGroupParts.push(
            el("rect", {
              x: fmtCoord(bx),
              y: fmtCoord(yTop),
              width: fmtCoord(barW),
              height: fmtCoord(barH),
              rx: isArchitect || isRiso ? 0 : 1.5,
              fill,
              stroke: isArchitect ? theme.ink : undefined,
              "stroke-width": isArchitect ? 0.95 : undefined,
              opacity: dimmed ? 0.34 : 1,
              class: isArchitect ? undefined : `pp-s${si}`,
              ...(isRiso ? risographOverprintAttrs() : {}),
              ...tipAttrs(tip, si),
            }),
          );

          if (spec.showValues && barW >= 12) {
            const custom = customLabels.get(cat)?.get(sKey);
            const labelTxt = custom ?? formatAxisNumber(rawVal, spec.yAxis);
            const ly = rawVal >= 0 ? Math.max(plotBox.y + 10, yTop - 4) : Math.min(plotBox.y + plotBox.height - 3, yTop + barH + 11);
            labelParts.push(
              text(labelTxt, {
                x: fmtCoord(bx + barW / 2),
                y: fmtCoord(ly),
                "text-anchor": "middle",
                "font-family": theme.fontMono,
                "font-size": 9.5,
                "font-weight": 600,
                fill: dimmed ? theme.muted : theme.ink,
                class: dimmed ? "pp-muted" : "pp-ink",
                ...haloAttrs(theme, 2.2),
              }),
            );
          }
        }
      }
    }

    // X axis labels with smart decimation
    const dec = decimateXTicks(xTicks, {
      fontSize: 10.5,
      fontKind: theme.bodyFontKind,
      minGap: 8,
    });
    decimatedRatio = dec.decimatedRatio;
    const maxTickW = Math.max(38, (plotBox.width / Math.max(1, dec.ticks.length)) - 6);
    for (let i = 0; i < dec.ticks.length; i++) {
      const tk = dec.ticks[i]!;
      const trunc = truncateText(tk.label, maxTickW, 10.5, {
        fontKind: theme.bodyFontKind,
      });
      axisParts.push(
        text(trunc.text, {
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
  } else {
    // Horizontal bars
    const xMap = (v: number): number => valScale.map(v, plotBox.x, plotBox.x + plotBox.width);
    let hasZeroTick = false;

    for (let i = 0; i < valScale.ticks.length; i++) {
      const t = valScale.ticks[i]!;
      const px = xMap(t);
      const isZero = Math.abs(t) < 1e-9;
      if (isZero) hasZeroTick = true;

      axisParts.push(
        el("line", {
          x1: fmtCoord(px),
          y1: fmtCoord(plotBox.y),
          x2: fmtCoord(px),
          y2: fmtCoord(plotBox.y + plotBox.height),
          stroke: isZero ? theme.ink : theme.grid,
          "stroke-width": isZero ? 1.5 : 0.8,
          class: isZero ? "pp-ink-stroke" : "pp-grid",
        }),
        text(formatTick(t), {
          x: fmtCoord(px),
          y: fmtCoord(plotBox.y + plotBox.height + 16),
          "text-anchor": "middle",
          "font-family": theme.fontMono,
          "font-size": 10,
          fill: isZero ? theme.ink : theme.muted,
          class: isZero ? "pp-ink" : "pp-muted",
        }),
      );
    }

    if (!hasZeroTick) {
      const zeroX = xMap(0);
      if (zeroX >= plotBox.x - 1 && zeroX <= plotBox.x + plotBox.width + 1) {
        axisParts.push(
          el("line", {
            x1: fmtCoord(zeroX),
            y1: fmtCoord(plotBox.y),
            x2: fmtCoord(zeroX),
            y2: fmtCoord(plotBox.y + plotBox.height),
            stroke: theme.ink,
            "stroke-width": 1.6,
            class: "pp-ink-stroke",
          }),
        );
      }
    }

    const slotH = plotBox.height / Math.max(1, categories.length);
    const groupPad = Math.max(3, Math.min(10, slotH * 0.18));
    const groupH = Math.max(4, slotH - groupPad * 2);

    for (let ci = 0; ci < categories.length; ci++) {
      const cat = categories[ci]!;
      const slotY = plotBox.y + ci * slotH;
      const centerY = slotY + slotH / 2;
      const trunc = truncateText(cat, leftGutterW - 14, 11, {
        fontKind: theme.bodyFontKind,
      });

      axisParts.push(
        text(trunc.text, {
          x: fmtCoord(plotBox.x - 10),
          y: fmtCoord(centerY + 3.8),
          "text-anchor": "end",
          "font-family": theme.fontBody,
          "font-size": 11,
          "font-weight": hasHighlight && highlightSet.has(cat) ? 700 : 400,
          fill: hasHighlight && !highlightSet.has(cat) && !seriesField ? theme.muted : theme.secondary,
          class: "pp-secondary",
        }),
      );

      const sMap = values.get(cat)!;
      const catSum = catTotals.get(cat) ?? 0;
      let posAcc = 0;
      let negAcc = 0;

      if (effectiveStack === "stacked" || effectiveStack === "percent") {
        for (let si = 0; si < seriesCount; si++) {
          const sKey = seriesEncounter[si]!;
          const rawVal = sMap.get(sKey);
          if (rawVal === undefined) continue;

          let v0 = 0;
          let v1 = 0;
          if (effectiveStack === "percent") {
            const pct = catSum > 0 ? (rawVal / catSum) * 100 : 0;
            v0 = posAcc;
            v1 = posAcc + pct;
            posAcc = v1;
          } else if (rawVal >= 0) {
            v0 = posAcc;
            v1 = posAcc + rawVal;
            posAcc = v1;
          } else {
            v0 = negAcc + rawVal;
            v1 = negAcc;
            negAcc = v0;
          }

          const xLeft = xMap(Math.min(v0, v1));
          const xRight = xMap(Math.max(v0, v1));
          const barW = Math.max(0, xRight - xLeft);
          const by = slotY + groupPad;
          const { fill, dimmed } = getFill(sKey, si, cat);
          const tipVal =
            effectiveStack === "percent"
              ? `${formatValue(catSum > 0 ? (rawVal / catSum) * 100 : 0, "percent")} (${formatTick(rawVal)})`
              : formatAxisNumber(rawVal, spec.yAxis);
          const tip = `${cat}\n${seriesField ? `${getSeriesLabel(spec, sKey)}: ` : ""}${tipVal}`;

          if (isArchitect && barW > 0) {
            barGroupParts.push(
              el("rect", {
                x: fmtCoord(xLeft),
                y: fmtCoord(by),
                width: fmtCoord(barW),
                height: fmtCoord(groupH),
                fill: theme.paper,
                stroke: theme.paper,
                "stroke-width": 2,
              }),
            );
          }

          barGroupParts.push(
            el("rect", {
              x: fmtCoord(xLeft),
              y: fmtCoord(by),
              width: fmtCoord(barW),
              height: fmtCoord(groupH),
              fill,
              stroke: isArchitect ? theme.ink : theme.paper,
              "stroke-width": isArchitect ? 0.95 : 0.6,
              opacity: dimmed ? 0.34 : 1,
              class: isArchitect ? undefined : `pp-s${si}`,
              ...(isRiso ? risographOverprintAttrs() : {}),
              ...tipAttrs(tip, si),
            }),
          );

          if (spec.showValues && barW >= 32 && groupH >= 13) {
            const labelTxt =
              effectiveStack === "percent"
                ? formatValue(catSum > 0 ? (rawVal / catSum) * 100 : 0, "percent")
                : formatAxisNumber(rawVal, spec.yAxis);
            labelParts.push(
              text(labelTxt, {
                x: fmtCoord(xLeft + barW / 2),
                y: fmtCoord(by + groupH / 2 + 3.5),
                "text-anchor": "middle",
                "font-family": theme.fontMono,
                "font-size": 9.5,
                "font-weight": 600,
                fill: theme.ink,
                ...haloAttrs(theme, 2.8),
              }),
            );
          }
        }
      } else {
        const innerGap = seriesCount > 1 ? Math.max(1, Math.min(3, groupH * 0.08)) : 0;
        const barH = Math.max(
          2,
          (groupH - innerGap * (seriesCount - 1)) / Math.max(1, seriesCount),
        );
        const zeroX = xMap(0);

        for (let si = 0; si < seriesCount; si++) {
          const sKey = seriesEncounter[si]!;
          const rawVal = sMap.get(sKey);
          if (rawVal === undefined) continue;

          const vx = xMap(rawVal);
          const xLeft = Math.min(zeroX, vx);
          const barW = Math.max(0, Math.abs(vx - zeroX));
          const by = slotY + groupPad + si * (barH + innerGap);
          const { fill, dimmed } = getFill(sKey, si, cat);
          const tip = `${cat}\n${seriesField ? `${getSeriesLabel(spec, sKey)}: ` : ""}${formatAxisNumber(rawVal, spec.yAxis)}`;

          if (isArchitect && barW > 0) {
            barGroupParts.push(
              el("rect", {
                x: fmtCoord(xLeft),
                y: fmtCoord(by),
                width: fmtCoord(barW),
                height: fmtCoord(barH),
                fill: theme.paper,
                stroke: theme.paper,
                "stroke-width": 2,
              }),
            );
          }

          barGroupParts.push(
            el("rect", {
              x: fmtCoord(xLeft),
              y: fmtCoord(by),
              width: fmtCoord(barW),
              height: fmtCoord(barH),
              rx: isArchitect || isRiso ? 0 : 1.5,
              fill,
              stroke: isArchitect ? theme.ink : undefined,
              "stroke-width": isArchitect ? 0.95 : undefined,
              opacity: dimmed ? 0.34 : 1,
              class: isArchitect ? undefined : `pp-s${si}`,
              ...(isRiso ? risographOverprintAttrs() : {}),
              ...tipAttrs(tip, si),
            }),
          );

          if (spec.showValues && barH >= 9) {
            const custom = customLabels.get(cat)?.get(sKey);
            const labelTxt = custom ?? formatAxisNumber(rawVal, spec.yAxis);
            const lw = measureText(labelTxt, 9.5, { fontKind: "mono" });
            const maxX = frame.boxes.width - frame.boxes.outerPad - 2;
            const outsideRight = rawVal >= 0 && xLeft + barW + 5 + lw <= maxX;
            const lx = rawVal >= 0 ? (outsideRight ? xLeft + barW + 5 : xLeft + barW - 5) : xLeft - 5;
            const anchor = rawVal >= 0 ? (outsideRight ? "start" : "end") : "end";
            labelParts.push(
              text(labelTxt, {
                x: fmtCoord(lx),
                y: fmtCoord(by + barH / 2 + 3.4),
                "text-anchor": anchor,
                "font-family": theme.fontMono,
                "font-size": 9.5,
                "font-weight": 600,
                fill: dimmed ? theme.muted : theme.ink,
                ...haloAttrs(theme, 2.4),
              }),
            );
          }
        }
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
  }

  // Optional annotations for vertical bar charts
  let droppedLabels = 0;
  if (spec.annotations && spec.annotations.length > 0 && orientation === "vertical") {
    const slotW = plotBox.width / Math.max(1, categories.length);
    const catIdx = new Map<string, number>();
    for (let i = 0; i < categories.length; i++) {
      catIdx.set(categories[i]!, i);
    }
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
        const idx = catIdx.get(String(x));
        return idx !== undefined ? plotBox.x + (idx + 0.5) * slotW : null;
      },
      resolveY: (y) => valScale.map(y, plotBox.y + plotBox.height, plotBox.y),
    });
    droppedLabels = annRes.droppedCount;
    if (annRes.underlaySvg) bodyParts.push(annRes.underlaySvg);
    bodyParts.push(
      el(
        "g",
        {
          class: "pp-bars",
          ...(isRiso ? risographContainerAttrs() : {}),
        },
        barGroupParts,
      ),
    );
    if (axisParts.length > 0) bodyParts.push(el("g", { class: "pp-axis" }, axisParts));
    if (labelParts.length > 0) bodyParts.push(el("g", { class: "pp-values" }, labelParts));
    if (annRes.overlaySvg) bodyParts.push(annRes.overlaySvg);
  } else {
    bodyParts.push(
      el(
        "g",
        {
          class: "pp-bars",
          ...(isRiso ? risographContainerAttrs() : {}),
        },
        barGroupParts,
      ),
    );
    if (axisParts.length > 0) bodyParts.push(el("g", { class: "pp-axis" }, axisParts));
    if (labelParts.length > 0) bodyParts.push(el("g", { class: "pp-values" }, labelParts));
  }

  const telemetry: RenderTelemetry = {
    width: frame.boxes.width,
    height: frame.boxes.height,
    seriesCount,
    pointCount,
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
    findings: finalizeFindings(spec, telemetry, findings, decimatedRatio),
    decimatedRatio,
  };
}
