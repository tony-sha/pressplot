import type { ChartSpec, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { fmtCoord, formatValue } from "../../../utils/number-format.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import { haloAttrs } from "../../chrome.js";
import { el, text } from "../../svg-builder.js";
import {
  buildFrame,
  contrastingTextColor,
  displaySeriesLabel,
  finalizeSvg,
  readNumberCell,
  readStringCell,
  requireRows,
  themeSeriesFill,
  type BespokeRenderContext,
} from "./shared.js";

export function renderMarimekko(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): RenderResult {
  const rows = requireRows(spec);
  const colField = spec.x;
  const segField = spec.series;
  const valField = spec.valueField ?? spec.y;

  if (!colField || !segField || !valField) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      'marimekko requires "x", "series", and "y" (or "valueField").',
      { field: !colField ? "x" : !segField ? "series" : "y" },
    );
  }

  const aggMode = spec.aggregate ?? "none";
  const cols: string[] = [];
  const colSet = new Set<string>();
  const segs: string[] = [];
  const segSet = new Set<string>();
  const cellMap = new Map<string, number>();
  const cellCount = new Map<string, number>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const col = readStringCell(row, colField);
    const seg = readStringCell(row, segField);
    if (!col || !seg) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing column/segment label at row ${i}.`,
        { field: !col ? colField : segField, rowIndex: i },
      );
    }
    const val = readNumberCell(row, valField, i, {
      required: true,
      allowNegative: false,
    })!;
    if (!colSet.has(col)) {
      colSet.add(col);
      cols.push(col);
    }
    if (!segSet.has(seg)) {
      segSet.add(seg);
      segs.push(seg);
    }
    const key = `${col}\0${seg}`;
    if (cellMap.has(key)) {
      if (aggMode === "none") {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Duplicate (x, series) cell "${col} / ${seg}". Set aggregate: "sum" or "mean".`,
          { field: colField, rowIndex: i },
        );
      }
      cellMap.set(key, cellMap.get(key)! + val);
      cellCount.set(key, cellCount.get(key)! + 1);
    } else {
      cellMap.set(key, val);
      cellCount.set(key, 1);
    }
  }

  if (cols.length < 2 || cols.length > 10) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `marimekko supports 2..10 columns (got ${cols.length}).`,
      { field: colField },
    );
  }
  if (segs.length < 2 || segs.length > 8) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `marimekko supports 2..8 segments (got ${segs.length}).`,
      { field: segField },
    );
  }

  // Finalize cell values and compute column totals
  const finalCells = new Map<string, number>();
  const colTotals = new Map<string, number>();
  let grandTotal = 0;

  for (const col of cols) colTotals.set(col, 0);
  for (const [key, sum] of cellMap.entries()) {
    const cnt = cellCount.get(key) ?? 1;
    const v = aggMode === "mean" ? sum / cnt : sum;
    finalCells.set(key, v);
    const col = key.slice(0, key.indexOf("\0"));
    colTotals.set(col, (colTotals.get(col) ?? 0) + v);
    grandTotal += v;
  }

  if (grandTotal <= 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "marimekko grand total must be > 0 (all values are zero).",
      { field: valField },
    );
  }

  // Skip zero-total columns with a warning note
  const notes: string[] = [];
  let activeCols = cols.filter((c) => (colTotals.get(c) ?? 0) > 0);
  if (activeCols.length < cols.length) {
    notes.push(`Skipped ${cols.length - activeCols.length} zero-total column(s).`);
  }

  // Column order
  if (spec.xAxis?.order && spec.xAxis.order.length > 0) {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const activeSet = new Set(activeCols);
    for (let i = 0; i < spec.xAxis.order.length; i++) {
      const c = spec.xAxis.order[i]!;
      if (activeSet.has(c) && !seen.has(c)) {
        ordered.push(c);
        seen.add(c);
      }
    }
    for (let i = 0; i < activeCols.length; i++) {
      const c = activeCols[i]!;
      if (!seen.has(c)) ordered.push(c);
    }
    activeCols = ordered;
  } else if (spec.sort === "asc") {
    activeCols.sort((a, b) => (colTotals.get(a) ?? 0) - (colTotals.get(b) ?? 0));
  } else if ((spec.sort ?? "desc") === "desc") {
    activeCols.sort((a, b) => (colTotals.get(b) ?? 0) - (colTotals.get(a) ?? 0));
  }

  const segLabels = segs.map((s) => displaySeriesLabel(spec, s));
  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 820,
    defaultHeight: 510,
    defaultPlate: "04-MKK",
    leftGutterWidth: 46,
    rightGutterWidth: 12,
    bottomAxisHeight: 34,
    legendItems: segLabels,
    legendMode: "top",
    minPlotHeight: 240,
  });

  const { plotBox, legendBox } = frame.boxes;
  const idPrefix = frame.idPrefix;
  const isArchitect = theme.supportsHatch;
  const bodyParts: string[] = [];
  let truncatedTexts = 0;
  let droppedLabels = 0;

  // Top inline segment legend inside legendBox
  if (legendBox.height > 0) {
    let lx = plotBox.x;
    let ly = legendBox.y + 12;
    for (let si = 0; si < segs.length; si++) {
      const lbl = segLabels[si]!;
      const itemW = 15 + measureText(lbl, 10.6, { fontKind: theme.bodyFontKind, fontWeight: 600 });
      if (lx + itemW > plotBox.x + plotBox.width && lx > plotBox.x) {
        lx = plotBox.x;
        ly += 18;
      }
      const fill = themeSeriesFill(theme, si, idPrefix, si === 0);
      bodyParts.push(
        el("rect", {
          x: fmtCoord(lx),
          y: fmtCoord(ly - 8.5),
          width: 10,
          height: 10,
          rx: 2,
          fill,
          stroke: isArchitect ? theme.ink : undefined,
          "stroke-width": isArchitect ? 0.6 : undefined,
        }),
        text(lbl, {
          x: fmtCoord(lx + 14),
          y: fmtCoord(ly),
          "font-family": theme.fontBody,
          "font-size": 10.6,
          "font-weight": 600,
          fill: theme.ink,
          class: "pp-ink",
        }),
      );
      lx += itemW + 16;
    }
  }

  // Reserve column header band inside top of plotBox
  const headerGap = 20;
  const y0 = plotBox.y + headerGap;
  const y1 = plotBox.y + plotBox.height;
  const totalH = Math.max(80, y1 - y0);
  const colGap = activeCols.length > 6 ? 3 : 5;
  const usableW = Math.max(80, plotBox.width - colGap * Math.max(0, activeCols.length - 1));

  // Left 0..100% axis
  const yTicks = [0, 25, 50, 75, 100];
  for (let i = 0; i < yTicks.length; i++) {
    const p = yTicks[i]!;
    const yy = y1 - (p / 100) * totalH;
    bodyParts.push(
      text(`${p}%`, {
        x: fmtCoord(plotBox.x - 8),
        y: fmtCoord(yy + 3.2),
        "text-anchor": "end",
        "font-family": theme.fontMono,
        "font-size": 9.2,
        fill: theme.muted,
        class: "pp-muted",
      }),
    );
  }

  const valueFmt = spec.yAxis?.format ?? "auto";
  const formatVal = (v: number) =>
    formatValue(v, valueFmt, {
      prefix: spec.yAxis?.prefix,
      suffix: spec.yAxis?.suffix,
    });

  let curX = plotBox.x;
  for (let ci = 0; ci < activeCols.length; ci++) {
    const colName = activeCols[ci]!;
    const colTotal = colTotals.get(colName)!;
    const colShare = (colTotal / grandTotal) * 100;
    const cw = (colTotal / grandTotal) * usableW;

    // Column header (truncate or omit if ultra-narrow)
    if (cw >= 24) {
      const colFit = truncateText(colName, Math.max(20, cw - 2), cw > 72 ? 11 : 9.5, {
        fontKind: theme.bodyFontKind,
        fontWeight: 700,
      });
      if (colFit.truncated) truncatedTexts++;
      bodyParts.push(
        text(colFit.text, {
          x: fmtCoord(curX + cw / 2),
          y: fmtCoord(y0 - 7),
          "text-anchor": "middle",
          "font-family": theme.fontBody,
          "font-size": cw > 72 ? 11 : 9.5,
          "font-weight": 700,
          fill: theme.ink,
          class: "pp-ink",
        }),
      );
    }

    // Bottom column share percentage
    const shareStr = `${fmtCoord(colShare)}%`;
    if (cw >= measureText(shareStr, 9.5, { fontKind: "mono", fontWeight: 700 }) - 2) {
      bodyParts.push(
        text(shareStr, {
          x: fmtCoord(curX + cw / 2),
          y: fmtCoord(y1 + 16),
          "text-anchor": "middle",
          "font-family": theme.fontMono,
          "font-size": 9.5,
          "font-weight": 700,
          fill: theme.accent,
          class: "pp-accent",
        }),
      );
    }

    let curY = y0;
    for (let si = 0; si < segs.length; si++) {
      const segName = segs[si]!;
      const segLabel = segLabels[si]!;
      const val = finalCells.get(`${colName}\0${segName}`) ?? 0;
      if (val <= 0) continue;

      const segPct = (val / colTotal) * 100;
      const jointPct = (val / grandTotal) * 100;
      const ch = (val / colTotal) * totalH;
      const drawH = Math.max(1, ch - 1.5);
      const fill = themeSeriesFill(theme, si, idPrefix, si === 0);
      const tip = `${colName} (${fmtCoord(colShare)}%) × ${segLabel}: ${formatVal(val)} (${fmtCoord(segPct)}% of col · ${fmtCoord(jointPct)}% total)`;

      const children: string[] = [
        el("rect", {
          x: fmtCoord(curX),
          y: fmtCoord(curY),
          width: fmtCoord(cw),
          height: fmtCoord(drawH),
          rx: 1.5,
          fill,
          "fill-opacity": isArchitect ? 1 : si === 0 ? 0.94 : 0.82,
          stroke: isArchitect ? theme.ink : theme.paper,
          "stroke-width": 1.1,
        }),
      ];

      // Strict label-fit guard: width >= measuredTextWidth + 10 && height >= 20
      const pctLabel = `${Math.round(segPct)}%`;
      const fontSize = cw > 105 ? 11.5 : 10;
      const measuredW = measureText(pctLabel, fontSize, {
        fontKind: "mono",
        fontWeight: 700,
      });
      if (cw >= measuredW + 10 && ch >= 20) {
        const isPat = fill.startsWith("url(");
        const fg = isPat ? theme.ink : contrastingTextColor(fill, theme);
        children.push(
          text(pctLabel, {
            x: fmtCoord(curX + cw / 2),
            y: fmtCoord(curY + ch / 2 + 3.6),
            "text-anchor": "middle",
            "font-family": theme.fontMono,
            "font-size": fontSize,
            "font-weight": 700,
            fill: fg,
            ...(isPat ? haloAttrs(theme, 2.8) : {}),
          }),
        );
      } else {
        droppedLabels++;
      }

      bodyParts.push(
        el(
          "g",
          {
            "data-interactive": `mk-${ci}-${si}`,
            "data-group": `seg-${si}`,
            "data-tip": tip,
          },
          children,
        ),
      );
      curY += ch;
    }

    curX += cw + colGap;
  }

  return finalizeSvg(
    spec,
    frame,
    [],
    bodyParts.join(compact ? "" : "\n"),
    {
      seriesCount: segs.length,
      pointCount: activeCols.length * segs.length,
      rowCount: rows.length,
      droppedLabels,
      demotedLegend: false,
      layoutPasses: 1,
      truncatedTexts,
      notes: notes.length > 0 ? notes : undefined,
    },
    compact,
  );
}
