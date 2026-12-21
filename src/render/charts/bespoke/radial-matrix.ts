import type { ChartSpec, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { fmtCoord, formatValue } from "../../../utils/number-format.js";
import { truncateText } from "../../../utils/text-metrics.js";
import {
  risographContainerAttrs,
  risographOverprintAttrs,
} from "../../chrome.js";
import { el, text } from "../../svg-builder.js";
import {
  arcRingPath,
  buildFrame,
  contrastingTextColor,
  displaySeriesLabel,
  finalizeSvg,
  polarPoint,
  readNumberCell,
  readStringCell,
  requireRows,
  themeSeriesFill,
  type BespokeRenderContext,
} from "./shared.js";

export function renderRadialMatrix(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): RenderResult {
  const rows = requireRows(spec);
  const sectorField = spec.sectorField ?? spec.x;
  const ringField = spec.ringField ?? spec.series;
  const valField = spec.valueField ?? spec.y;

  if (!sectorField || !ringField || !valField) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      'radial-matrix requires "sectorField" (or "x"), "ringField" (or "series"), and "y" (or "valueField").',
      { field: !sectorField ? "sectorField" : !ringField ? "ringField" : "y" },
    );
  }

  const aggMode = spec.aggregate ?? "none";
  const sectors: string[] = [];
  const sectorSet = new Set<string>();
  const rings: string[] = [];
  const ringSet = new Set<string>();
  const cellSum = new Map<string, number>();
  const cellCount = new Map<string, number>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const sec = readStringCell(row, sectorField);
    const rg = readStringCell(row, ringField);
    if (!sec || !rg) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing sector/ring label at row ${i}.`,
        { field: !sec ? sectorField : ringField, rowIndex: i },
      );
    }
    const val = readNumberCell(row, valField, i, {
      required: true,
      allowNegative: false,
    });
    if (!sectorSet.has(sec)) {
      sectorSet.add(sec);
      sectors.push(sec);
    }
    if (!ringSet.has(rg)) {
      ringSet.add(rg);
      rings.push(rg);
    }
    const key = `${sec}\0${rg}`;
    if (cellSum.has(key)) {
      if (aggMode === "none") {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Duplicate (sector, ring) cell "${sec} / ${rg}". Set aggregate: "sum" or "mean".`,
          { field: sectorField, rowIndex: i },
        );
      }
      cellSum.set(key, cellSum.get(key)! + val!);
      cellCount.set(key, cellCount.get(key)! + 1);
    } else {
      cellSum.set(key, val!);
      cellCount.set(key, 1);
    }
  }

  // Respect optional xAxis.order for sectors
  if (spec.xAxis?.order && spec.xAxis.order.length > 0) {
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < spec.xAxis.order.length; i++) {
      const s = spec.xAxis.order[i]!;
      if (sectorSet.has(s) && !seen.has(s)) {
        ordered.push(s);
        seen.add(s);
      }
    }
    for (let i = 0; i < sectors.length; i++) {
      const s = sectors[i]!;
      if (!seen.has(s)) ordered.push(s);
    }
    sectors.length = 0;
    sectors.push(...ordered);
  }

  if (sectors.length < 2 || sectors.length > 24) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `radial-matrix requires 2..24 sectors (got ${sectors.length}).`,
      { field: sectorField },
    );
  }
  if (rings.length < 2 || rings.length > 8) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `radial-matrix requires 2..8 rings (got ${rings.length}).`,
      { field: ringField },
    );
  }

  // Resolve cell values and find max
  const values = new Map<string, number>();
  let maxVal = 0;
  for (const [key, sum] of cellSum.entries()) {
    const cnt = cellCount.get(key) ?? 1;
    const v = aggMode === "mean" ? sum / cnt : sum;
    values.set(key, v);
    if (v > maxVal) maxVal = v;
  }
  const allZero = maxVal === 0;
  const notes: string[] = [];
  if (allZero) {
    notes.push("All radial-matrix values are zero; rendering uniform minimum dots.");
  }

  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 820,
    defaultHeight: 540,
    defaultPlate: "PLATE 02",
    sidebarWidth: 212,
    leftGutterWidth: 16,
    bottomAxisHeight: 16,
    minPlotHeight: 300,
  });

  const { plotBox, sidebarBox } = frame.boxes;
  const cx = plotBox.x + plotBox.width / 2;
  const cy = plotBox.y + plotBox.height / 2;

  // Inner ring radius floor >= 36px; outer radius reserves space for dial + sector labels
  const labelMargin = 34;
  const availR = Math.max(96, Math.min(plotBox.width, plotBox.height) / 2 - labelMargin);
  const outerR = Math.max(88, availR);
  const innerR = Math.max(36, Math.min(48, outerR * 0.24));
  const ringSpan = Math.max(20, outerR - innerR - 14);
  const ringStep = ringSpan / Math.max(1, rings.length);
  const ringRadii = rings.map((_, ri) => innerR + (ri + 0.5) * ringStep);

  // Strict zero-overlap radius ceiling: <= 0.42 * min(ringStep, minChordStep)
  const sectorStepAngle = (Math.PI * 2) / sectors.length;
  const minChordStep = 2 * ringRadii[0]! * Math.sin(sectorStepAngle / 2);
  const maxR = Math.max(2.5, 0.42 * Math.min(ringStep, minChordStep));
  const minR = Math.min(maxR * 0.35, Math.max(1.8, maxR * 0.25));

  const valueFmt = spec.yAxis?.format ?? "auto";
  const formatVal = (v: number) =>
    formatValue(v, valueFmt, {
      prefix: spec.yAxis?.prefix,
      suffix: spec.yAxis?.suffix,
    });

  const highlightSet = new Set<string>(
    (spec.highlightSectors ?? []).map((s) => s.trim()),
  );
  const idPrefix = frame.idPrefix;
  const isRiso = theme.blendMode === "multiply";
  const isArchitect = theme.supportsHatch;

  const bodyParts: string[] = [];
  let truncatedTexts = 0;
  let droppedLabels = 0;

  // Highlight sector wedges behind guide rings
  if (highlightSet.size > 0) {
    for (let si = 0; si < sectors.length; si++) {
      if (!highlightSet.has(sectors[si]!)) continue;
      const centerA = (si / sectors.length) * Math.PI * 2 - Math.PI / 2;
      const a0 = centerA - sectorStepAngle / 2;
      const a1 = centerA + sectorStepAngle / 2;
      bodyParts.push(
        el("path", {
          d: arcRingPath(cx, cy, innerR - 2, outerR, a0, a1),
          fill: theme.accent,
          opacity: theme.isDark ? 0.12 : 0.08,
          class: "pp-accent",
        }),
      );
    }
  }

  // Outer perimeter ring & 72-tick instrument dial
  bodyParts.push(
    el("circle", {
      cx: fmtCoord(cx),
      cy: fmtCoord(cy),
      r: fmtCoord(outerR),
      fill: "none",
      stroke: theme.ruleStrong,
      "stroke-width": 0.9,
      opacity: 0.65,
      class: "pp-rule-strong",
    }),
  );
  for (let d = 0; d < 72; d++) {
    const a = (d / 72) * Math.PI * 2 - Math.PI / 2;
    const major = d % 6 === 0;
    const [x0, y0] = polarPoint(cx, cy, outerR, a);
    const [x1, y1] = polarPoint(cx, cy, outerR + (major ? 6.5 : 3.2), a);
    bodyParts.push(
      el("line", {
        x1: fmtCoord(x0),
        y1: fmtCoord(y0),
        x2: fmtCoord(x1),
        y2: fmtCoord(y1),
        stroke: major ? theme.ink : theme.muted,
        "stroke-width": major ? 1.1 : 0.65,
        opacity: major ? 0.8 : 0.45,
      }),
    );
  }

  // Concentric guide rings
  for (let ri = 0; ri < rings.length; ri++) {
    bodyParts.push(
      el("circle", {
        cx: fmtCoord(cx),
        cy: fmtCoord(cy),
        r: fmtCoord(ringRadii[ri]!),
        fill: "none",
        stroke: theme.rule,
        "stroke-width": 0.85,
        "stroke-dasharray": ri === Math.floor(rings.length / 2) ? undefined : "2,3",
        class: "pp-rule",
      }),
    );
  }

  // Radial spokes + outer sector labels
  for (let si = 0; si < sectors.length; si++) {
    const sec = sectors[si]!;
    const a = (si / sectors.length) * Math.PI * 2 - Math.PI / 2;
    const [x1, y1] = polarPoint(cx, cy, innerR, a);
    const [x2, y2] = polarPoint(cx, cy, outerR, a);
    const isHot = highlightSet.has(sec);
    bodyParts.push(
      el("line", {
        x1: fmtCoord(x1),
        y1: fmtCoord(y1),
        x2: fmtCoord(x2),
        y2: fmtCoord(y2),
        stroke: theme.rule,
        "stroke-width": 0.7,
        opacity: 0.7,
        class: "pp-rule",
      }),
    );
    const [lx, ly] = polarPoint(cx, cy, outerR + 18, a);
    const cosA = Math.cos(a);
    const anchor = Math.abs(cosA) < 0.2 ? "middle" : cosA > 0 ? "start" : "end";
    const lblFit = truncateText(sec, 48, 9.2, { fontKind: "mono", fontWeight: isHot ? 700 : 600 });
    if (lblFit.truncated) truncatedTexts++;
    bodyParts.push(
      text(lblFit.text, {
        x: fmtCoord(lx),
        y: fmtCoord(ly + 3.2),
        "text-anchor": anchor,
        "font-family": theme.fontMono,
        "font-size": sectors.length > 16 ? 8.2 : 9.2,
        "font-weight": isHot ? 700 : 600,
        fill: isHot ? theme.accent : theme.secondary,
        class: isHot ? "pp-accent" : "pp-secondary",
      }),
    );
  }

  // Bubbles layer
  const bubbleEls: string[] = [];
  for (let ri = 0; ri < rings.length; ri++) {
    const rg = rings[ri]!;
    const rgLabel = displaySeriesLabel(spec, rg);
    const rPos = ringRadii[ri]!;
    const col = themeSeriesFill(theme, ri, idPrefix, ri === 0);

    for (let si = 0; si < sectors.length; si++) {
      const sec = sectors[si]!;
      const a = (si / sectors.length) * Math.PI * 2 - Math.PI / 2;
      const [bx, by] = polarPoint(cx, cy, rPos, a);
      const key = `${sec}\0${rg}`;
      const val = values.get(key);

      if (val === undefined) {
        // Missing cell renders a faint empty ring tick
        bubbleEls.push(
          el("circle", {
            cx: fmtCoord(bx),
            cy: fmtCoord(by),
            r: 2,
            fill: "none",
            stroke: theme.rule,
            "stroke-width": 0.9,
            opacity: 0.7,
          }),
        );
        continue;
      }

      const norm = allZero ? 0 : Math.max(0, Math.min(1, val / maxVal));
      const rad = allZero ? minR : minR + Math.sqrt(norm) * (maxR - minR);
      const isPeak = !allZero && norm >= 0.9;
      const tip = `${rgLabel} · ${sec}: ${formatVal(val)}`;

      const children: string[] = [
        el("circle", {
          cx: fmtCoord(bx),
          cy: fmtCoord(by),
          r: fmtCoord(rad),
          fill: col,
          "fill-opacity": isArchitect ? 1 : isPeak ? 0.96 : 0.84,
          stroke: isPeak ? theme.ink : theme.paper,
          "stroke-width": isPeak ? 1.4 : 0.9,
          filter: theme.supportsGlow && isPeak ? `url(#${idPrefix}-glow)` : undefined,
        }),
      ];

      if (isPeak && rad >= 9) {
        const valStr = formatVal(val);
        const fg = contrastingTextColor(col, theme);
        if (valStr.length <= 4 && !col.startsWith("url(")) {
          children.push(
            text(valStr, {
              x: fmtCoord(bx),
              y: fmtCoord(by + 2.8),
              "text-anchor": "middle",
              "font-family": theme.fontMono,
              "font-size": 7.5,
              "font-weight": 700,
              fill: fg,
            }),
          );
        } else {
          droppedLabels++;
        }
      }

      bubbleEls.push(
        el(
          "g",
          {
            "data-interactive": `cell-${ri}-${si}`,
            "data-group": `ring-${ri}`,
            "data-tip": tip,
            ...(isRiso ? risographOverprintAttrs() : {}),
          },
          children,
        ),
      );
    }
  }

  bodyParts.push(
    el("g", isRiso ? risographContainerAttrs() : undefined, bubbleEls),
  );

  // Center medallion
  const medR = Math.max(26, innerR - 4);
  bodyParts.push(
    el("circle", {
      cx: fmtCoord(cx),
      cy: fmtCoord(cy),
      r: fmtCoord(medR),
      fill: theme.paper,
      stroke: theme.ruleStrong,
      "stroke-width": 1.05,
      class: "pp-paper pp-rule-strong",
    }),
    text(`${rings.length}×${sectors.length}`, {
      x: fmtCoord(cx),
      y: fmtCoord(cy - 3),
      "text-anchor": "middle",
      "font-family": theme.fontDisplay,
      "font-size": 14,
      "font-weight": 700,
      fill: theme.ink,
      class: "pp-ink",
    }),
    text(`${values.size} CELLS`, {
      x: fmtCoord(cx),
      y: fmtCoord(cy + 11),
      "text-anchor": "middle",
      "font-family": theme.fontMono,
      "font-size": 8,
      "letter-spacing": "0.08em",
      fill: theme.muted,
      class: "pp-muted",
    }),
  );

  // Right sidebar: ring legend & start -> end delta
  if (sidebarBox.width > 0) {
    const sx = sidebarBox.x;
    const sy = sidebarBox.y;
    const sw = sidebarBox.width;
    const firstSec = sectors[0]!;
    const lastSec = sectors[sectors.length - 1]!;

    bodyParts.push(
      el("line", {
        x1: fmtCoord(sx - 12),
        y1: fmtCoord(sy + 4),
        x2: fmtCoord(sx - 12),
        y2: fmtCoord(sy + sidebarBox.height - 4),
        stroke: theme.rule,
        "stroke-width": 0.9,
        class: "pp-rule",
      }),
      text("CONCENTRIC RINGS", {
        x: fmtCoord(sx),
        y: fmtCoord(sy + 14),
        "font-family": theme.fontMono,
        "font-size": 9.5,
        "font-weight": 700,
        "letter-spacing": "0.1em",
        fill: theme.accent,
        class: "pp-accent",
      }),
      text(`Inner → Outer (${rings.length} rings)`, {
        x: fmtCoord(sx),
        y: fmtCoord(sy + 30),
        "font-family": theme.fontBody,
        "font-size": 10,
        fill: theme.muted,
        class: "pp-muted",
      }),
    );

    const rowStep = Math.min(40, Math.max(26, (sidebarBox.height - 80) / rings.length));
    for (let ri = 0; ri < rings.length; ri++) {
      const rg = rings[ri]!;
      const rgLabel = displaySeriesLabel(spec, rg);
      const col = themeSeriesFill(theme, ri, idPrefix, ri === 0);
      const v0 = values.get(`${firstSec}\0${rg}`);
      const v1 = values.get(`${lastSec}\0${rg}`);
      const delta =
        v0 !== undefined && v1 !== undefined ? v1 - v0 : null;
      const deltaStr =
        delta === null
          ? "—"
          : `${delta > 0 ? "+" : ""}${formatVal(delta)}`;
      const y = sy + 56 + ri * rowStep;
      const lblFit = truncateText(rgLabel, sw - 68, 11, {
        fontKind: theme.bodyFontKind,
        fontWeight: 600,
      });
      if (lblFit.truncated) truncatedTexts++;
      const rangeStr =
        v0 !== undefined && v1 !== undefined
          ? `${firstSec} ${formatVal(v0)} → ${lastSec} ${formatVal(v1)}`
          : `${firstSec} → ${lastSec}`;
      const rangeFit = truncateText(rangeStr, sw - 22, 8.8, { fontKind: "mono" });

      bodyParts.push(
        el(
          "g",
          {
            "data-interactive": `leg-${ri}`,
            "data-group": `ring-${ri}`,
            "data-tip": `${rgLabel}: ${rangeStr}`,
          },
          [
            el("circle", {
              cx: fmtCoord(sx + 6),
              cy: fmtCoord(y - 3),
              r: 6,
              fill: col,
              stroke: theme.ink,
              "stroke-width": 0.7,
            }),
            text(lblFit.text, {
              x: fmtCoord(sx + 18),
              y: fmtCoord(y),
              "font-family": theme.fontBody,
              "font-size": 11,
              "font-weight": 600,
              fill: theme.ink,
              class: "pp-ink",
            }),
            text(deltaStr, {
              x: fmtCoord(sx + sw),
              y: fmtCoord(y),
              "text-anchor": "end",
              "font-family": theme.fontMono,
              "font-size": 10.2,
              "font-weight": 700,
              fill:
                delta !== null && delta > 0
                  ? theme.positive
                  : delta !== null && delta < 0
                    ? theme.negative
                    : theme.muted,
            }),
            text(rangeFit.text, {
              x: fmtCoord(sx + 18),
              y: fmtCoord(y + 13),
              "font-family": theme.fontMono,
              "font-size": 8.8,
              fill: theme.muted,
              class: "pp-muted",
            }),
          ],
        ),
      );
    }

    if (highlightSet.size > 0 && sidebarBox.height >= 260) {
      const boxY = sy + sidebarBox.height - 56;
      const hs = [...highlightSet].join(" · ");
      const hsFit = truncateText(hs, sw - 20, 9.8, { fontKind: "mono", fontWeight: 700 });
      bodyParts.push(
        el("rect", {
          x: fmtCoord(sx),
          y: fmtCoord(boxY),
          width: fmtCoord(sw),
          height: 46,
          rx: 4,
          fill: theme.paper2,
          stroke: theme.rule,
          "stroke-width": 0.9,
          class: "pp-paper2 pp-rule",
        }),
        text("HIGHLIGHT WEDGE", {
          x: fmtCoord(sx + 10),
          y: fmtCoord(boxY + 17),
          "font-family": theme.fontMono,
          "font-size": 8.5,
          "font-weight": 700,
          "letter-spacing": "0.08em",
          fill: theme.accent,
          class: "pp-accent",
        }),
        text(hsFit.text, {
          x: fmtCoord(sx + 10),
          y: fmtCoord(boxY + 34),
          "font-family": theme.fontMono,
          "font-size": 9.8,
          "font-weight": 700,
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
      seriesCount: rings.length,
      pointCount: values.size,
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
