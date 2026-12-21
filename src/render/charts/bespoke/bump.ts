import type { ChartSpec, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { fmtCoord } from "../../../utils/number-format.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import { el, text, tspan } from "../../svg-builder.js";
import {
  buildFrame,
  buildHighlightSet,
  contrastingTextColor,
  displaySeriesLabel,
  finalizeSvg,
  readNumberCell,
  readStringCell,
  requireRows,
  type BespokeRenderContext,
} from "./shared.js";

export function renderBump(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): RenderResult {
  const rows = requireRows(spec);
  const xField = spec.x;
  const seriesField = spec.series;
  const valField = spec.valueField ?? spec.y;

  if (!xField || !seriesField || !valField) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      'bump requires "x", "series", and "y" (or "valueField").',
      { field: !xField ? "x" : !seriesField ? "series" : "y" },
    );
  }

  const aggMode = spec.aggregate ?? "none";
  const periods: string[] = [];
  const periodSet = new Set<string>();
  const entities: string[] = [];
  const entitySet = new Set<string>();
  const valSum = new Map<string, number>();
  const valCount = new Map<string, number>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const p = readStringCell(row, xField);
    const s = readStringCell(row, seriesField);
    if (!p || !s) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing period/series at row ${i}.`,
        { field: !p ? xField : seriesField, rowIndex: i },
      );
    }
    const v = readNumberCell(row, valField, i, { required: true })!;
    if (!periodSet.has(p)) {
      periodSet.add(p);
      periods.push(p);
    }
    if (!entitySet.has(s)) {
      entitySet.add(s);
      entities.push(s);
    }
    const key = `${p}\0${s}`;
    if (valSum.has(key)) {
      if (aggMode === "none") {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Duplicate (period, series) entry "${p} / ${s}". Set aggregate: "sum" or "mean".`,
          { field: xField, rowIndex: i },
        );
      }
      valSum.set(key, valSum.get(key)! + v);
      valCount.set(key, valCount.get(key)! + 1);
    } else {
      valSum.set(key, v);
      valCount.set(key, 1);
    }
  }

  if (spec.xAxis?.order && spec.xAxis.order.length > 0) {
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < spec.xAxis.order.length; i++) {
      const p = spec.xAxis.order[i]!;
      if (periodSet.has(p) && !seen.has(p)) {
        ordered.push(p);
        seen.add(p);
      }
    }
    for (let i = 0; i < periods.length; i++) {
      const p = periods[i]!;
      if (!seen.has(p)) ordered.push(p);
    }
    periods.length = 0;
    periods.push(...ordered);
  }

  if (periods.length < 2) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `bump requires at least 2 periods (got ${periods.length}).`,
      { field: xField },
    );
  }
  if (entities.length < 2 || entities.length > 12) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `bump supports 2..12 entities (got ${entities.length}).`,
      { field: seriesField },
    );
  }

  // Compute ranks 1..N per period with deterministic tie-breaking:
  // previous-period rank ascending -> alphabetical series key ascending
  const valuesAreRanks = spec.valuesAreRanks === true;
  const rankOrder = spec.rankOrder ?? "desc";
  const ranksByEntity = new Map<string, Array<number | null>>();
  for (let i = 0; i < entities.length; i++) {
    ranksByEntity.set(entities[i]!, new Array<number | null>(periods.length).fill(null));
  }

  const prevRank = new Map<string, number>();
  let maxRank = entities.length;

  for (let pi = 0; pi < periods.length; pi++) {
    const p = periods[pi]!;
    const entries: Array<{ entity: string; val: number; prev: number }> = [];
    for (let ei = 0; ei < entities.length; ei++) {
      const e = entities[ei]!;
      const key = `${p}\0${e}`;
      const sum = valSum.get(key);
      if (sum === undefined) continue;
      const cnt = valCount.get(key) ?? 1;
      const val = aggMode === "mean" ? sum / cnt : sum;
      entries.push({
        entity: e,
        val,
        prev: prevRank.get(e) ?? Number.POSITIVE_INFINITY,
      });
    }

    if (valuesAreRanks) {
      // Ignore rankOrder; treat 1 as top rank (smaller = better)
      entries.sort((a, b) => {
        if (a.val !== b.val) return a.val - b.val;
        if (a.prev !== b.prev) return a.prev - b.prev;
        return a.entity < b.entity ? -1 : a.entity > b.entity ? 1 : 0;
      });
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]!;
        const rk = e.val;
        ranksByEntity.get(e.entity)![pi] = rk;
        prevRank.set(e.entity, rk);
        if (rk > maxRank) maxRank = rk;
      }
    } else {
      entries.sort((a, b) => {
        if (a.val !== b.val) {
          return rankOrder === "asc" ? a.val - b.val : b.val - a.val;
        }
        if (a.prev !== b.prev) return a.prev - b.prev;
        return a.entity < b.entity ? -1 : a.entity > b.entity ? 1 : 0;
      });
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]!;
        const rk = i + 1;
        ranksByEntity.get(e.entity)![pi] = rk;
        prevRank.set(e.entity, rk);
      }
    }
  }

  const maxLabelW = Math.min(
    162,
    Math.max(
      110,
      ...entities.map(
        (e) =>
          measureText(displaySeriesLabel(spec, e), 11, {
            fontKind: "sans",
            fontWeight: 600,
          }) + 34,
      ),
    ),
  );

  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 820,
    defaultHeight: Math.max(420, Math.min(640, 220 + entities.length * 42)),
    defaultPlate: "03-BMP",
    leftGutterWidth: maxLabelW,
    rightGutterWidth: maxLabelW + 26,
    bottomAxisHeight: 20,
    minPlotHeight: 220,
  });

  const { plotBox } = frame.boxes;
  const idPrefix = frame.idPrefix;
  const highlightSet = buildHighlightSet(spec.highlight);

  const headerH = 26;
  const x0 = plotBox.x + 12;
  const x1 = plotBox.x + plotBox.width - 12;
  const y0 = plotBox.y + headerH + 14;
  const y1 = plotBox.y + plotBox.height - 14;
  const sx = (i: number) =>
    x0 + (i / Math.max(1, periods.length - 1)) * (x1 - x0);
  const sy = (rk: number) =>
    y0 + ((rk - 1) / Math.max(1, maxRank - 1)) * (y1 - y0);

  const bodyParts: string[] = [];
  let truncatedTexts = 0;

  // Vertical period guide lines + header labels
  for (let pi = 0; pi < periods.length; pi++) {
    const xx = sx(pi);
    const isLast = pi === periods.length - 1;
    bodyParts.push(
      el("line", {
        x1: fmtCoord(xx),
        y1: fmtCoord(y0 - 12),
        x2: fmtCoord(xx),
        y2: fmtCoord(y1 + 10),
        stroke: theme.rule,
        "stroke-width": 0.8,
        "stroke-dasharray": "2,3",
        class: "pp-rule",
      }),
      text(periods[pi]!, {
        x: fmtCoord(xx),
        y: fmtCoord(y0 - 20),
        "text-anchor": "middle",
        "font-family": theme.fontMono,
        "font-size": 9.8,
        "font-weight": isLast ? 700 : 500,
        fill: isLast ? theme.accent : theme.muted,
        class: isLast ? "pp-accent" : "pp-muted",
      }),
    );
  }

  // Sort draw order so spotlight tracks render cleanly on top
  const rankedEntities = entities.map((key, idx) => {
    const arr = ranksByEntity.get(key)!;
    let firstIdx = -1;
    let lastIdx = -1;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] !== null) {
        if (firstIdx === -1) firstIdx = i;
        lastIdx = i;
      }
    }
    const isSpot =
      highlightSet.size > 0
        ? highlightSet.has(key)
        : lastIdx !== -1 && arr[lastIdx] === 1;
    return { key, idx, arr, firstIdx, lastIdx, isSpot };
  });

  rankedEntities.sort((a, b) => {
    if (a.isSpot !== b.isSpot) return a.isSpot ? 1 : -1;
    return b.idx - a.idx;
  });

  for (let ri = 0; ri < rankedEntities.length; ri++) {
    const ent = rankedEntities[ri]!;
    const label = displaySeriesLabel(spec, ent.key);
    const col = ent.isSpot
      ? theme.accent
      : theme.palette[ent.idx % theme.palette.length]!;
    const firstRank = ent.firstIdx >= 0 ? ent.arr[ent.firstIdx]! : null;
    const lastRank = ent.lastIdx >= 0 ? ent.arr[ent.lastIdx]! : null;
    const delta =
      firstRank !== null && lastRank !== null ? firstRank - lastRank : 0;
    const deltaStr =
      delta > 0 ? `↑+${delta}` : delta < 0 ? `↓${delta}` : "—";

    // Build broken cubic S-curve segments whenever a period is missing
    let d = "";
    let prevValid = -1;
    for (let pi = 0; pi < periods.length; pi++) {
      const rk = ent.arr[pi];
      if (rk === null || rk === undefined) {
        prevValid = -1;
        continue;
      }
      const x = sx(pi);
      const y = sy(rk);
      if (prevValid === -1) {
        d += `${d.length > 0 ? " " : ""}M${fmtCoord(x)} ${fmtCoord(y)}`;
      } else {
        const px = sx(prevValid);
        const py = sy(ent.arr[prevValid]!);
        const xm = (px + x) / 2;
        d += ` C${fmtCoord(xm)} ${fmtCoord(py)}, ${fmtCoord(xm)} ${fmtCoord(y)}, ${fmtCoord(x)} ${fmtCoord(y)}`;
      }
      prevValid = pi;
    }

    const tip = `${label}: #${firstRank ?? "—"} → #${lastRank ?? "—"} (${deltaStr})`;
    const children: string[] = [];

    if (d.length > 0) {
      // Opaque paper knockout halo underneath so crossing ribbons weave cleanly
      children.push(
        el("path", {
          d,
          fill: "none",
          stroke: theme.paper,
          "stroke-width": ent.isSpot ? 10 : 7,
          "stroke-linecap": "round",
          class: "pp-paper",
        }),
        el("path", {
          d,
          fill: "none",
          stroke: col,
          "stroke-width": ent.isSpot ? 4.6 : 2.6,
          "stroke-linecap": "round",
          opacity: ent.isSpot ? 1 : 0.8,
          filter:
            theme.supportsGlow && ent.isSpot
              ? `url(#${idPrefix}-glow)`
              : undefined,
        }),
      );
    }

    for (let pi = 0; pi < periods.length; pi++) {
      const rk = ent.arr[pi];
      if (rk === null || rk === undefined) continue;
      const x = sx(pi);
      const y = sy(rk);
      const isEnd = pi === ent.firstIdx || pi === ent.lastIdx;
      children.push(
        el("circle", {
          cx: fmtCoord(x),
          cy: fmtCoord(y),
          r: isEnd ? 10 : 4,
          fill: isEnd ? col : theme.paper,
          stroke: col,
          "stroke-width": isEnd ? 1.4 : 2,
        }),
      );
      if (isEnd) {
        const fg = contrastingTextColor(col, theme);
        children.push(
          text(String(rk), {
            x: fmtCoord(x),
            y: fmtCoord(y + 3.4),
            "text-anchor": "middle",
            "font-family": theme.fontMono,
            "font-size": 9.2,
            "font-weight": 700,
            fill: fg,
          }),
        );
      }
    }

    // Left direct label
    if (ent.firstIdx >= 0 && firstRank !== null) {
      const fitL = truncateText(label, maxLabelW - 18, 11, {
        fontKind: theme.bodyFontKind,
        fontWeight: ent.isSpot ? 700 : 500,
      });
      if (fitL.truncated) truncatedTexts++;
      children.push(
        text(fitL.text, {
          x: fmtCoord(sx(ent.firstIdx) - 16),
          y: fmtCoord(sy(firstRank) + 3.6),
          "text-anchor": "end",
          "font-family": theme.fontBody,
          "font-size": 11,
          "font-weight": ent.isSpot ? 700 : 500,
          fill: ent.isSpot ? theme.accent : theme.secondary,
        }),
      );
    }

    // Right direct label + delta badge
    if (ent.lastIdx >= 0 && lastRank !== null) {
      const fitR = truncateText(label, maxLabelW - 22, 11, {
        fontKind: theme.bodyFontKind,
        fontWeight: ent.isSpot ? 700 : 600,
      });
      if (fitR.truncated) truncatedTexts++;
      const showDelta = spec.showDelta !== false;
      const badge = showDelta
        ? tspan(` ${deltaStr}`, {
            fill: delta > 0 ? theme.positive : delta < 0 ? theme.negative : theme.muted,
            "font-family": theme.fontMono,
            "font-size": 9.5,
            "font-weight": 700,
          })
        : "";
      children.push(
        el(
          "text",
          {
            x: fmtCoord(sx(ent.lastIdx) + 16),
            y: fmtCoord(sy(lastRank) + 3.6),
            "font-family": theme.fontBody,
            "font-size": 11,
            "font-weight": ent.isSpot ? 700 : 600,
            fill: ent.isSpot ? theme.accent : theme.ink,
          },
          [el("tspan", {}, fitR.text), badge],
        ),
      );
    }

    bodyParts.push(
      el(
        "g",
        {
          "data-interactive": `tr-${ent.idx}`,
          "data-group": `tr-${ent.idx}`,
          "data-tip": tip,
        },
        children,
      ),
    );
  }

  return finalizeSvg(
    spec,
    frame,
    [],
    bodyParts.join(compact ? "" : "\n"),
    {
      seriesCount: entities.length,
      pointCount: rows.length,
      rowCount: rows.length,
      droppedLabels: 0,
      demotedLegend: false,
      layoutPasses: 1,
      truncatedTexts,
    },
    compact,
  );
}
