import {
  PressPlotError,
  type ChartSpec,
  type LintFinding,
  type RenderTelemetry,
} from "../../../types/index.js";
import { computeNiceScale, linearScale, resolvePercentClampBounds } from "../../../utils/nice-scale.js";
import {
  fmtCoord,
  formatDelta,
  parseStrictNumber,
} from "../../../utils/number-format.js";
import { truncateText } from "../../../utils/text-metrics.js";
import { el, text } from "../../svg-builder.js";
import { buildThemeFrame } from "../../chrome.js";
import {
  aggregateNumeric,
  applyCategoryOrder,
  assembleSvg,
  detectXAxisMode,
  finalizeFindings,
  formatAxisNumber,
  getCell,
  getSeriesLabel,
  isNullishCell,
  padContinuousDomain,
  parseTimeValue,
  readCategory,
  requireField,
  requireSeriesLimit,
  seriesColor,
  tipAttrs,
  validateBaseSpec,
  type CoreChartRendererContext,
  type CoreChartRenderOutput,
} from "./shared.js";

interface PanelDatum {
  xKey: string;
  xNum: number;
  y: number | null;
}

export function renderSparkgrid(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): CoreChartRenderOutput {
  const { width, height, compact, resolved, palette, highlightSet } =
    validateBaseSpec(spec, ctx);
  const theme = resolved.theme;
  const xField = requireField(spec, spec.x, "x");
  const yField = requireField(spec, spec.y, "y");
  const seriesField = requireField(spec, spec.series, "series");
  const panelType = spec.panelChartType ?? "line";
  const sharedScale = spec.sharedScale !== false;
  const sharedXScale = spec.sharedXScale !== false;
  const aggMode = spec.aggregate ?? "none";
  const findings: LintFinding[] = [];

  const rawXValues = spec.data.map((row) => (row && typeof row === "object" ? getCell(row, xField) : undefined));
  const xInfo = detectXAxisMode(rawXValues, spec, true);
  const xMode = xInfo.mode;

  const seriesEncounter: string[] = [];
  const seriesSeen = new Set<string>();
  const xEncounter: string[] = [];
  const xSeen = new Set<string>();

  const buckets = new Map<string, Map<string, { ys: number[]; xNum: number }>>();

  for (let i = 0; i < spec.data.length; i++) {
    const row = spec.data[i];
    if (!row || typeof row !== "object") {
      throw new PressPlotError("VALIDATION_ERROR", `Row ${i} must be an object.`, {
        rowIndex: i,
      });
    }
    const rawX = getCell(row, xField);
    const xKey = readCategory(row, xField);
    const sKey = readCategory(row, seriesField);
    if (xKey === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing or invalid "${xField}" at row ${i}.`,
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

    let xNum = 0;
    if (xMode === "number") {
      const n = parseStrictNumber(rawX);
      if (n === null) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid numeric X value "${String(rawX)}" at row ${i}.`,
          { field: xField, rowIndex: i },
        );
      }
      xNum = n;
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
    if (isNullishCell(rawY)) {
      if (panelType === "bar") {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Missing/null value "${yField}" at row ${i} is not allowed for sparkgrid bar panels.`,
          { field: yField, rowIndex: i },
        );
      }
    } else {
      yVal = parseStrictNumber(rawY);
      if (yVal === null) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid numeric value "${String(rawY)}" for "${yField}" at row ${i}.`,
          { field: yField, rowIndex: i },
        );
      }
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
      sMap = new Map<string, { ys: number[]; xNum: number }>();
      buckets.set(sKey, sMap);
    }
    let cell = sMap.get(xKey);
    if (!cell) {
      cell = { ys: [], xNum };
      sMap.set(xKey, cell);
    } else if (aggMode === "none") {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Duplicate (x="${xKey}", series="${sKey}") at row ${i}. Set aggregate to "sum" or "mean".`,
        { field: xField, rowIndex: i },
      );
    }
    if (yVal !== null) cell.ys.push(yVal);
  }

  const orderedCats =
    xMode === "category"
      ? applyCategoryOrder(xEncounter, spec, findings)
      : xEncounter;
  const catIdxMap = new Map<string, number>();
  for (let i = 0; i < orderedCats.length; i++) catIdxMap.set(orderedCats[i]!, i);

  const panelSeries = new Map<string, PanelDatum[]>();
  let globalMinY = Infinity;
  let globalMaxY = -Infinity;
  let globalMinX = Infinity;
  let globalMaxX = -Infinity;
  let pointCount = 0;

  for (let si = 0; si < seriesEncounter.length; si++) {
    const sKey = seriesEncounter[si]!;
    const sMap = buckets.get(sKey)!;
    const pts: PanelDatum[] = [];
    for (const [xKey, cell] of sMap.entries()) {
      const y =
        cell.ys.length > 0
          ? cell.ys.length === 1
            ? cell.ys[0]!
            : aggregateNumeric(cell.ys, aggMode === "mean" ? "mean" : "sum")
          : null;
      const xNum = xMode === "category" ? (catIdxMap.get(xKey) ?? 0) : cell.xNum;
      pts.push({ xKey, xNum, y });
      if (xNum < globalMinX) globalMinX = xNum;
      if (xNum > globalMaxX) globalMaxX = xNum;
      if (y !== null) {
        if (y < globalMinY) globalMinY = y;
        if (y > globalMaxY) globalMaxY = y;
        pointCount++;
      }
    }
    pts.sort((a, b) => a.xNum - b.xNum);
    panelSeries.set(sKey, pts);
  }

  if (pointCount === 0 || !Number.isFinite(globalMinY)) {
    throw new PressPlotError(
      "EMPTY_DATA",
      "Sparkgrid contains no finite numeric Y values.",
      { field: yField },
    );
  }

  const n = seriesEncounter.length;
  // Deterministic column formula: n <= 2 ? n : n <= 4 ? 2 : n <= 9 ? 3 : 4
  const defaultCols = n <= 2 ? n : n <= 4 ? 2 : n <= 9 ? 3 : 4;
  const cols =
    spec.columns !== undefined && Number.isFinite(spec.columns)
      ? Math.max(1, Math.min(6, Math.round(spec.columns)))
      : defaultCols;
  const rows = Math.ceil(n / cols);
  const gapX = 16;
  const gapY = 18;
  const minCellH = 92;
  const minPlotH = rows * minCellH + Math.max(0, rows - 1) * gapY;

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
    legendMode: "none",
    directLabels: false,
    leftGutterWidth: 0,
    rightGutterWidth: 0,
    bottomAxisHeight: 16,
    minPlotHeight: minPlotH,
    hashSeed: ctx?.hashSeed,
    compact,
    locale: ctx?.locale,
  });

  const { plotBox } = frame.boxes;
  const cellW = (plotBox.width - gapX * (cols - 1)) / cols;
  const cellH = (plotBox.height - gapY * (rows - 1)) / rows;
  const hasHighlight = highlightSet.size > 0;
  const includeZero = panelType === "bar" ? true : (spec.yAxis?.includeZero ?? false);
  const formatV = (v: number): string => formatAxisNumber(v, spec.yAxis);

  const hasExpMinY = spec.yAxis?.min !== undefined && Number.isFinite(spec.yAxis.min);
  const hasExpMaxY = spec.yAxis?.max !== undefined && Number.isFinite(spec.yAxis.max);
  const globalYScale = computeNiceScale(
    hasExpMinY ? spec.yAxis!.min! : globalMinY,
    hasExpMaxY ? spec.yAxis!.max! : globalMaxY,
    {
      includeZero,
      tickCount: spec.yAxis?.tickCount ?? 3,
      hasExplicitMin: hasExpMinY,
      hasExplicitMax: hasExpMaxY,
      clampBounds: resolvePercentClampBounds(spec.yAxis, globalMinY, globalMaxY),
    },
  );
  const [gMinX, gMaxX] = padContinuousDomain(globalMinX, globalMaxX, xMode === "time");

  const panelParts: string[] = [];

  for (let si = 0; si < n; si++) {
    const sKey = seriesEncounter[si]!;
    const sLabel = getSeriesLabel(spec, sKey);
    const pts = panelSeries.get(sKey)!;
    const col = si % cols;
    const row = Math.floor(si / cols);
    const cx = plotBox.x + col * (cellW + gapX);
    const cy = plotBox.y + row * (cellH + gapY);

    const isSpot = !hasHighlight || highlightSet.has(sKey) || highlightSet.has(sLabel);
    const color = hasHighlight && !isSpot ? theme.neutral : seriesColor(palette, si);

    // Local Y/X scales when sharedScale / sharedXScale are false
    const validPts = pts.filter((p) => p.y !== null);
    let localMinY = Infinity;
    let localMaxY = -Infinity;
    let localMinX = Infinity;
    let localMaxX = -Infinity;
    for (let k = 0; k < validPts.length; k++) {
      const p = validPts[k]!;
      if (p.y! < localMinY) localMinY = p.y!;
      if (p.y! > localMaxY) localMaxY = p.y!;
    }
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]!;
      if (p.xNum < localMinX) localMinX = p.xNum;
      if (p.xNum > localMaxX) localMaxX = p.xNum;
    }

    const yScale = sharedScale
      ? globalYScale
      : computeNiceScale(localMinY, localMaxY, {
          includeZero,
          tickCount: spec.yAxis?.tickCount ?? 3,
          clampBounds: resolvePercentClampBounds(
            spec.yAxis ? { ...spec.yAxis, min: undefined, max: undefined } : undefined,
            localMinY,
            localMaxY,
          ),
        });
    const [pMinX, pMaxX] = sharedXScale
      ? [gMinX, gMaxX]
      : padContinuousDomain(localMinX, localMaxX, xMode === "time");

    const innerPadTop = 24;
    const innerPadBot = 8;
    const innerPadX = 6;
    const ix = cx + innerPadX;
    const iy = cy + innerPadTop;
    const iw = Math.max(20, cellW - innerPadX * 2);
    const ih = Math.max(20, cellH - innerPadTop - innerPadBot);

    const xMap = linearScale(pMinX, pMaxX, ix, ix + iw);
    const yMap = (v: number): number => yScale.map(v, iy + ih, iy);

    const cellChildren: string[] = [
      el("rect", {
        x: fmtCoord(cx),
        y: fmtCoord(cy),
        width: fmtCoord(cellW),
        height: fmtCoord(cellH),
        rx: theme.supportsHatch ? 0 : 4,
        fill: theme.paper2,
        stroke: isSpot && hasHighlight ? theme.accent : theme.rule,
        "stroke-width": isSpot && hasHighlight ? 1.3 : 0.75,
        class: "pp-paper2",
      }),
      // Baseline grid line
      el("line", {
        x1: fmtCoord(ix),
        y1: fmtCoord(yMap(yScale.min < 0 && yScale.max > 0 ? 0 : yScale.min)),
        x2: fmtCoord(ix + iw),
        y2: fmtCoord(yMap(yScale.min < 0 && yScale.max > 0 ? 0 : yScale.min)),
        stroke: theme.grid,
        "stroke-width": 0.7,
        class: "pp-grid",
      }),
    ];

    const lastPt = validPts.length > 0 ? validPts[validPts.length - 1]! : null;
    const firstPt = validPts.length > 0 ? validPts[0]! : null;
    const latestStr = lastPt ? formatV(lastPt.y!) : "—";
    const rightMetaW = Math.min(cellW * 0.45, 72);
    const titleTrunc = truncateText(sLabel, Math.max(30, cellW - rightMetaW - 14), 10.5, {
      fontKind: theme.bodyFontKind,
      fontWeight: 700,
    });

    cellChildren.push(
      text(titleTrunc.text, {
        x: fmtCoord(cx + 8),
        y: fmtCoord(cy + 15),
        "font-family": theme.fontBody,
        "font-size": 10.5,
        "font-weight": 700,
        fill: isSpot ? theme.ink : theme.muted,
        class: isSpot ? "pp-ink" : "pp-muted",
      }),
      text(latestStr, {
        x: fmtCoord(cx + cellW - 8),
        y: fmtCoord(cy + 15),
        "text-anchor": "end",
        "font-family": theme.fontMono,
        "font-size": 10,
        "font-weight": 600,
        fill: isSpot ? color : theme.muted,
      }),
    );

    if (panelType === "bar") {
      const zeroY = yMap(0);
      const bSlot = iw / Math.max(1, pts.length);
      const bw = Math.max(2, bSlot * 0.72);
      for (let k = 0; k < pts.length; k++) {
        const p = pts[k]!;
        if (p.y === null) continue;
        const bx = ix + k * bSlot + (bSlot - bw) / 2;
        const vy = yMap(p.y);
        const top = Math.min(zeroY, vy);
        const bh = Math.max(0, Math.abs(vy - zeroY));
        cellChildren.push(
          el("rect", {
            x: fmtCoord(bx),
            y: fmtCoord(top),
            width: fmtCoord(bw),
            height: fmtCoord(bh),
            fill: color,
            opacity: hasHighlight && !isSpot ? 0.35 : 0.9,
            ...tipAttrs(`${sLabel} · ${p.xKey}\n${formatV(p.y)}`, si),
          }),
        );
      }
    } else {
      // line or area — break cleanly on null
      let run: PanelDatum[] = [];
      const flush = (): void => {
        if (run.length >= 2) {
          const lineD = run
            .map((p, k) => `${k === 0 ? "M" : "L"} ${fmtCoord(xMap(p.xNum))} ${fmtCoord(yMap(p.y!))}`)
            .join(" ");
          if (panelType === "area") {
            const baseY = yMap(yScale.min < 0 && yScale.max > 0 ? 0 : yScale.min);
            const areaD = `${lineD} L ${fmtCoord(xMap(run[run.length - 1]!.xNum))} ${fmtCoord(baseY)} L ${fmtCoord(xMap(run[0]!.xNum))} ${fmtCoord(baseY)} Z`;
            cellChildren.push(
              el("path", {
                d: areaD,
                fill: color,
                "fill-opacity": theme.isDark ? 0.28 : 0.2,
              }),
            );
          }
          cellChildren.push(
            el("path", {
              d: lineD,
              fill: "none",
              stroke: color,
              "stroke-width": isSpot && hasHighlight ? 2.1 : 1.6,
              "stroke-linejoin": "round",
              "stroke-linecap": "round",
              opacity: hasHighlight && !isSpot ? 0.38 : 1,
            }),
          );
        }
        run = [];
      };

      for (let k = 0; k < pts.length; k++) {
        const p = pts[k]!;
        if (p.y !== null) {
          run.push(p);
          cellChildren.push(
            el("circle", {
              cx: fmtCoord(xMap(p.xNum)),
              cy: fmtCoord(yMap(p.y)),
              r: pts.length === 1 ? 3 : 4,
              fill: color,
              "fill-opacity": pts.length === 1 ? 1 : 0,
              ...tipAttrs(`${sLabel} · ${p.xKey}\n${formatV(p.y)}`, si),
            }),
          );
        } else {
          flush();
        }
      }
      flush();

      if (lastPt) {
        cellChildren.push(
          el("circle", {
            cx: fmtCoord(xMap(lastPt.xNum)),
            cy: fmtCoord(yMap(lastPt.y!)),
            r: 2.8,
            fill: color,
            stroke: theme.paper2,
            "stroke-width": 1,
          }),
        );
      }
    }

    if (!sharedScale && firstPt && lastPt) {
      cellChildren.push(
        text(`${formatV(localMinY)}–${formatV(localMaxY)}`, {
          x: fmtCoord(cx + 8),
          y: fmtCoord(cy + cellH - 3),
          "font-family": theme.fontMono,
          "font-size": 8.5,
          fill: theme.muted,
          class: "pp-muted",
        }),
      );
    } else if (spec.showDelta && firstPt && lastPt && firstPt !== lastPt) {
      const dTxt = formatDelta(lastPt.y! - firstPt.y!, {
        mode: spec.deltaMode ?? "auto",
        format: spec.yAxis?.format ?? "auto",
        baseValue: firstPt.y!,
        unicodeMinus: true,
      });
      cellChildren.push(
        text(dTxt, {
          x: fmtCoord(cx + 8),
          y: fmtCoord(cy + cellH - 3),
          "font-family": theme.fontMono,
          "font-size": 8.5,
          fill: theme.muted,
          class: "pp-muted",
        }),
      );
    }

    panelParts.push(el("g", { class: "pp-spark-panel" }, cellChildren));
  }

  const bodySvg = el("g", { class: "pp-sparkgrid" }, panelParts);

  const telemetry: RenderTelemetry = {
    width: frame.boxes.width,
    height: frame.boxes.height,
    seriesCount: n,
    pointCount,
    rowCount: spec.data.length,
    droppedLabels: 0,
    demotedLegend: false,
    layoutPasses: 1,
    truncatedTexts: 0,
  };

  return {
    svg: assembleSvg(frame, bodySvg, compact),
    width: frame.boxes.width,
    height: frame.boxes.height,
    theme: theme.id,
    adaptiveDark: resolved.adaptiveDark,
    idPrefix: frame.idPrefix,
    telemetry,
    findings: finalizeFindings(spec, telemetry, findings),
  };
}
