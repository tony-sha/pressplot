import type { ChartSpec, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { fmtCoord, formatValue } from "../../../utils/number-format.js";
import { isCjkOrFullwidth, measureText, truncateText } from "../../../utils/text-metrics.js";
import { haloAttrs } from "../../chrome.js";
import { el, text } from "../../svg-builder.js";
import {
  buildFrame,
  buildHighlightSet,
  contrastingTextColor,
  displaySeriesLabel,
  finalizeSvg,
  readNumberCell,
  readStringCell,
  requireRows,
  themeSeriesFill,
  type BespokeRenderContext,
} from "./shared.js";

function containsCjk(value: string): boolean {
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && isCjkOrFullwidth(cp)) return true;
  }
  return false;
}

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

  const hasOtherThreshold = spec.otherThreshold !== undefined;
  if (hasOtherThreshold) {
    if (
      typeof spec.otherThreshold !== "number" ||
      !Number.isFinite(spec.otherThreshold) ||
      spec.otherThreshold <= 0 ||
      spec.otherThreshold >= 0.5
    ) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `marimekko "otherThreshold" must be a finite number strictly inside (0, 0.5), got ${String(spec.otherThreshold)}.`,
        { field: "otherThreshold" },
      );
    }
  }

  if (cols.length < 2 || (!hasOtherThreshold && cols.length > 10) || cols.length > 50) {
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

  // Tail-column grouping BEFORE buildFrame so the auto-note renders inside SVG footer
  const highlightSet = buildHighlightSet(spec.highlight);
  let groupedColName: string | null = null;
  if (hasOtherThreshold) {
    const threshold = spec.otherThreshold!;
    const eligible = activeCols.filter(
      (c) => !highlightSet.has(c) && (colTotals.get(c) ?? 0) / grandTotal < threshold,
    );
    if (eligible.length >= 2) {
      const eligibleSet = new Set(eligible);
      const remaining = activeCols.filter((c) => !eligibleSet.has(c));
      const hasCjk = activeCols.some((c) => containsCjk(c));
      const baseLabel = spec.otherLabel?.trim() || (hasCjk ? "其他" : "Other");
      const remainingSet = new Set(remaining);
      let candidate = baseLabel;
      if (remainingSet.has(candidate)) {
        candidate = hasCjk ? `${baseLabel}（合并）` : `${baseLabel} (grouped)`;
      }
      let suffix = 2;
      while (remainingSet.has(candidate)) {
        candidate = hasCjk ? `${baseLabel}（合并 ${suffix}）` : `${baseLabel} (grouped ${suffix})`;
        suffix++;
      }

      let groupedTotal = 0;
      for (const seg of segs) {
        let segSum = 0;
        for (const c of eligible) {
          const k = `${c}\0${seg}`;
          segSum += finalCells.get(k) ?? 0;
          finalCells.delete(k);
        }
        if (segSum > 0) {
          finalCells.set(`${candidate}\0${seg}`, segSum);
          groupedTotal += segSum;
        }
      }
      for (const c of eligible) colTotals.delete(c);
      colTotals.set(candidate, groupedTotal);
      activeCols = [...remaining, candidate];
      groupedColName = candidate;

      const pctLabel = fmtCoord(threshold * 100);
      notes.push(
        hasCjk
          ? `已归并 <${pctLabel}% 项：${eligible.join("、")}`
          : `Grouped <${pctLabel}%: ${eligible.join(", ")}`,
      );
    }
  }

  if (activeCols.length < 2 || activeCols.length > 10) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `marimekko supports 2..10 active columns after grouping (got ${activeCols.length}).`,
      { field: colField },
    );
  }

  // Column order (always pin grouped "Other" column at the end)
  if (spec.xAxis?.order && spec.xAxis.order.length > 0) {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const activeSet = new Set(activeCols);
    for (let i = 0; i < spec.xAxis.order.length; i++) {
      const c = spec.xAxis.order[i]!;
      if (activeSet.has(c) && !seen.has(c) && c !== groupedColName) {
        ordered.push(c);
        seen.add(c);
      }
    }
    for (let i = 0; i < activeCols.length; i++) {
      const c = activeCols[i]!;
      if (!seen.has(c) && c !== groupedColName) ordered.push(c);
    }
    if (groupedColName) ordered.push(groupedColName);
    activeCols = ordered;
  } else if (spec.sort === "asc") {
    const rest = groupedColName
      ? activeCols.filter((c) => c !== groupedColName)
      : [...activeCols];
    rest.sort((a, b) => (colTotals.get(a) ?? 0) - (colTotals.get(b) ?? 0));
    activeCols = groupedColName ? [...rest, groupedColName] : rest;
  } else if ((spec.sort ?? "desc") === "desc") {
    const rest = groupedColName
      ? activeCols.filter((c) => c !== groupedColName)
      : [...activeCols];
    rest.sort((a, b) => (colTotals.get(b) ?? 0) - (colTotals.get(a) ?? 0));
    activeCols = groupedColName ? [...rest, groupedColName] : rest;
  }

  // Pre-estimate column widths to decide whether to allocate bottom staggered label band
  const estWidth = Math.max(320, Math.min(2400, Math.round(ctx?.width ?? spec.width ?? 820)));
  const estOuterPad = Math.round(Math.max(22, Math.min(36, estWidth * 0.036)));
  const estPlotW = Math.max(80, estWidth - estOuterPad * 2 - 46 - 12);
  const colGap = activeCols.length > 6 ? 3 : 5;
  const estUsableW = Math.max(80, estPlotW - colGap * Math.max(0, activeCols.length - 1));
  const needsStaggeredBottom = (() => {
    let px = 0;
    let prevTopRight = -Infinity;
    for (let ci = 0; ci < activeCols.length; ci++) {
      const c = activeCols[ci]!;
      const cw = ((colTotals.get(c) ?? 0) / grandTotal) * estUsableW;
      if (cw < 52) return true;
      const lw = measureText(c, cw > 72 ? 11 : 9.5, { fontWeight: 700 });
      const left = px + cw / 2 - lw / 2;
      const right = px + cw / 2 + lw / 2;
      if (left < prevTopRight + 6) return true;
      prevTopRight = right;
      px += cw + colGap;
    }
    return false;
  })();

  const effectiveNote = [spec.note?.trim(), ...notes].filter(Boolean).join("  ·  ") || undefined;
  const segLabels = segs.map((s) => displaySeriesLabel(spec, s));
  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 820,
    defaultHeight: 510,
    defaultPlate: "04-MKK",
    leftGutterWidth: 46,
    rightGutterWidth: 12,
    bottomAxisHeight: needsStaggeredBottom ? 64 : 34,
    legendItems: segLabels,
    legendMode: "top",
    minPlotHeight: 240,
    note: effectiveNote,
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

  // Pre-compute exact column geometry & detect narrow / colliding top labels
  interface ColLayout {
    colName: string;
    colTotal: number;
    colShare: number;
    x: number;
    cw: number;
    cx: number;
    useBottomStagger: boolean;
  }
  const colLayouts: ColLayout[] = [];
  let scanX = plotBox.x;
  for (let ci = 0; ci < activeCols.length; ci++) {
    const colName = activeCols[ci]!;
    const colTotal = colTotals.get(colName)!;
    const colShare = (colTotal / grandTotal) * 100;
    const cw = (colTotal / grandTotal) * usableW;
    colLayouts.push({
      colName,
      colTotal,
      colShare,
      x: scanX,
      cw,
      cx: scanX + cw / 2,
      useBottomStagger: cw < 52,
    });
    scanX += cw + colGap;
  }

  // Also demote adjacent colliding top labels to bottom staggered band
  for (let ci = 0; ci < colLayouts.length - 1; ci++) {
    const a = colLayouts[ci]!;
    const b = colLayouts[ci + 1]!;
    if (a.useBottomStagger && b.useBottomStagger) continue;
    const aW = measureText(a.colName, a.cw > 72 ? 11 : 9.5, {
      fontKind: theme.bodyFontKind,
      fontWeight: 700,
    });
    const bW = measureText(b.colName, b.cw > 72 ? 11 : 9.5, {
      fontKind: theme.bodyFontKind,
      fontWeight: 700,
    });
    const aRight = a.cx + Math.min(aW, Math.max(20, a.cw - 2)) / 2;
    const bLeft = b.cx - Math.min(bW, Math.max(20, b.cw - 2)) / 2;
    if (aRight + 6 > bLeft || aW > a.cw + 2 && a.cw < 68 || bW > b.cw + 2 && b.cw < 68) {
      if (a.cw <= b.cw) a.useBottomStagger = true;
      else b.useBottomStagger = true;
    }
  }

  const shareLastRight = { value: -Infinity };
  const staggerCols: ColLayout[] = [];

  for (let ci = 0; ci < colLayouts.length; ci++) {
    const col = colLayouts[ci]!;
    const { colName, colTotal, colShare, x: curX, cw } = col;

    // Wide columns keep clean top labels; narrow/colliding columns move to bottom staggered band
    if (col.useBottomStagger) {
      staggerCols.push(col);
    } else {
      const topFontSize = cw > 72 ? 11 : 9.5;
      const colFit = truncateText(colName, Math.max(24, cw - 2), topFontSize, {
        fontKind: theme.bodyFontKind,
        fontWeight: 700,
      });
      if (colFit.truncated) truncatedTexts++;
      bodyParts.push(
        text(colFit.text, {
          x: fmtCoord(col.cx),
          y: fmtCoord(y0 - 7),
          "text-anchor": "middle",
          "font-family": theme.fontBody,
          "font-size": topFontSize,
          "font-weight": 700,
          fill: theme.ink,
          class: "pp-ink",
        }),
      );
    }

    // Bottom column share percentage (avoid colliding adjacent share strings)
    const shareStr = `${fmtCoord(colShare)}%`;
    const shareW = measureText(shareStr, 9.5, { fontKind: "mono", fontWeight: 700 });
    const shareLeft = col.cx - shareW / 2;
    if (cw >= shareW - 4 && shareLeft >= shareLastRight.value + 4) {
      bodyParts.push(
        text(shareStr, {
          x: fmtCoord(col.cx),
          y: fmtCoord(y1 + 15),
          "text-anchor": "middle",
          "font-family": theme.fontMono,
          "font-size": 9.5,
          "font-weight": 700,
          fill: theme.accent,
          class: "pp-accent",
        }),
      );
      shareLastRight.value = col.cx + shareW / 2;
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
  }

  // Two-row staggered bottom band for narrow/colliding column category names
  if (staggerCols.length > 0) {
    const bandFontSize = 9.5;
    const rowRight = [-Infinity, -Infinity];
    const placedStagger: Array<{
      col: ColLayout;
      text: string;
      tx: number;
      ty: number;
      row: number;
      w: number;
    }> = [];

    const maxBottomLabelW = Math.min(120, plotBox.width * 0.3);
    const minLeft = plotBox.x;
    const maxRight = plotBox.x + plotBox.width;

    // Place right-to-left or left-to-right; left-to-right with row bump + clamp
    for (let i = 0; i < staggerCols.length; i++) {
      const col = staggerCols[i]!;
      const fit = truncateText(col.colName, maxBottomLabelW, bandFontSize, {
        fontKind: theme.bodyFontKind,
        fontWeight: 600,
      });
      if (fit.truncated) truncatedTexts++;
      const lw = fit.width;

      // Pick row alternating, or whichever row finishes earlier
      let row = i % 2;
      const idealTx = Math.max(minLeft + lw / 2, Math.min(maxRight - lw / 2, col.cx));
      if (idealTx - lw / 2 < rowRight[row]! + 8) {
        const alt = 1 - row;
        if (idealTx - lw / 2 >= rowRight[alt]! + 8) {
          row = alt;
        }
      }

      let tx = idealTx;
      if (tx - lw / 2 < rowRight[row]! + 8) {
        tx = rowRight[row]! + 8 + lw / 2;
      }
      if (tx + lw / 2 > maxRight) {
        tx = maxRight - lw / 2;
      }
      rowRight[row] = tx + lw / 2;
      placedStagger.push({
        col,
        text: fit.text,
        tx,
        ty: row === 0 ? y1 + 31 : y1 + 45,
        row,
        w: lw,
      });
    }

    // Back-push right-overflowing clusters cleanly left so no pair overlaps
    for (let row = 0; row <= 1; row++) {
      const inRow = placedStagger.filter((p) => p.row === row);
      for (let k = inRow.length - 2; k >= 0; k--) {
        const cur = inRow[k]!;
        const next = inRow[k + 1]!;
        const maxCenter = next.tx - next.w / 2 - 8 - cur.w / 2;
        if (cur.tx > maxCenter) {
          cur.tx = Math.max(minLeft + cur.w / 2, maxCenter);
        }
      }
    }

    for (let i = 0; i < placedStagger.length; i++) {
      const p = placedStagger[i]!;
      const stemTopY = y1 + 17;
      const stemBotY = p.ty - 9;
      bodyParts.push(
        el("path", {
          d:
            Math.abs(p.tx - p.col.cx) > 2
              ? `M ${fmtCoord(p.col.cx)} ${fmtCoord(stemTopY)} L ${fmtCoord(p.col.cx)} ${fmtCoord((stemTopY + stemBotY) / 2)} L ${fmtCoord(p.tx)} ${fmtCoord(stemBotY)}`
              : `M ${fmtCoord(p.col.cx)} ${fmtCoord(stemTopY)} L ${fmtCoord(p.col.cx)} ${fmtCoord(stemBotY)}`,
          fill: "none",
          stroke: theme.ruleStrong,
          "stroke-width": 0.9,
          opacity: 0.75,
        }),
        text(p.text, {
          x: fmtCoord(p.tx),
          y: fmtCoord(p.ty),
          "text-anchor": "middle",
          "font-family": theme.fontBody,
          "font-size": bandFontSize,
          "font-weight": 600,
          fill: theme.ink,
          class: "pp-ink",
        }),
      );
    }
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
