import type { ChartSpec, Label1DInput, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { solveLabels1D } from "../../../layout/collision-1d.js";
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
  buildHighlightSet,
  finalizeSvg,
  polarPoint,
  readNumberCell,
  readStringCell,
  requireRows,
  themeSeriesFill,
  type BespokeRenderContext,
} from "./shared.js";

interface EntityArc {
  idx: number;
  name: string;
  totalFlow: number;
  a0: number;
  a1: number;
  curOut: number;
  fill: string;
  solidColor: string;
}

interface ChordRibbon {
  i: number;
  j: number;
  vij: number;
  vji: number;
  sa0: number;
  sa1: number;
  ta0: number;
  ta1: number;
  dominant: number;
  total: number;
}

export function renderChord(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): RenderResult {
  const rows = requireRows(spec);
  const srcField = spec.sourceField;
  const tgtField = spec.targetField;
  const valField = spec.valueField ?? spec.y;

  if (!srcField || !tgtField || !valField) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      'chord requires "sourceField", "targetField", and "valueField" (or "y").',
      { field: !srcField ? "sourceField" : !tgtField ? "targetField" : "valueField" },
    );
  }

  const flowMap = new Map<string, number>();
  const entityTotals = new Map<string, number>();
  let dupCount = 0;
  let grandFlow = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const src = readStringCell(row, srcField);
    const tgt = readStringCell(row, tgtField);
    if (!src || !tgt) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing source/target entity at row ${i}.`,
        { field: !src ? srcField : tgtField, rowIndex: i },
      );
    }
    const val = readNumberCell(row, valField, i, {
      required: true,
      allowZero: false,
    });
    const key = `${src}\0${tgt}`;
    if (flowMap.has(key)) {
      flowMap.set(key, flowMap.get(key)! + val!);
      dupCount++;
    } else {
      flowMap.set(key, val!);
    }
    entityTotals.set(src, (entityTotals.get(src) ?? 0) + val!);
    if (src !== tgt) {
      entityTotals.set(tgt, (entityTotals.get(tgt) ?? 0) + val!);
    } else {
      // Self-loop contributes twice on entity arc (out + in)
      entityTotals.set(src, (entityTotals.get(src) ?? 0) + val!);
    }
    grandFlow += val!;
  }

  if (grandFlow <= 0 || entityTotals.size === 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "chord requires positive flow matrix.",
      { field: valField },
    );
  }

  if (entityTotals.size < 2 || entityTotals.size > 14) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `chord supports 2..14 unique entities (got ${entityTotals.size}).`,
      { field: srcField },
    );
  }

  // Deterministic entity ordering: xAxis.order or descending total flow + alpha tie-break
  let entities = [...entityTotals.keys()].sort((a, b) => {
    const ta = entityTotals.get(a) ?? 0;
    const tb = entityTotals.get(b) ?? 0;
    if (tb !== ta) return tb - ta;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  if (spec.xAxis?.order && spec.xAxis.order.length > 0) {
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < spec.xAxis.order.length; i++) {
      const e = spec.xAxis.order[i]!;
      if (entityTotals.has(e) && !seen.has(e)) {
        ordered.push(e);
        seen.add(e);
      }
    }
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i]!;
      if (!seen.has(e)) ordered.push(e);
    }
    entities = ordered;
  }

  const n = entities.length;
  const idxMap = new Map<string, number>();
  for (let i = 0; i < n; i++) idxMap.set(entities[i]!, i);

  // Build bilateral matrix via dense array indexed by entity index
  const matrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (const [key, val] of flowMap.entries()) {
    const sep = key.indexOf("\0");
    const src = key.slice(0, sep);
    const tgt = key.slice(sep + 1);
    const si = idxMap.get(src)!;
    const ti = idxMap.get(tgt)!;
    matrix[si]![ti] = (matrix[si]![ti] ?? 0) + val;
  }

  const notes: string[] = [];
  if (dupCount > 0) {
    notes.push(`Summed ${dupCount} duplicate (source, target) flow(s).`);
  }

  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 820,
    defaultHeight: 530,
    defaultPlate: "01-CHD",
    sidebarWidth: 214,
    leftGutterWidth: 16,
    bottomAxisHeight: 16,
    minPlotHeight: 300,
  });

  const { plotBox, sidebarBox } = frame.boxes;
  const cx = plotBox.x + plotBox.width / 2;
  const cy = plotBox.y + plotBox.height / 2;
  const thick = 15;
  const outerR = Math.max(76, Math.min(plotBox.width, plotBox.height) / 2 - 58);
  const R = outerR - thick;
  const rIn = R - 3;

  const idPrefix = frame.idPrefix;
  const isArchitect = theme.supportsHatch;
  const isRiso = theme.blendMode === "multiply";
  const highlightSet = buildHighlightSet(spec.highlight);

  // Allocate outer arcs proportional to total entity flow (out + in)
  const totalArcMass = entities.reduce((s, e) => s + (entityTotals.get(e) ?? 0), 0);
  const gap = Math.min(0.055, (Math.PI * 0.45) / Math.max(1, n));
  const availAngle = Math.PI * 2 - gap * n;
  let curA = -Math.PI / 2;

  const arcs: EntityArc[] = [];
  for (let i = 0; i < n; i++) {
    const name = entities[i]!;
    const tf = entityTotals.get(name) ?? 0;
    const span = (tf / totalArcMass) * availAngle;
    const fill = themeSeriesFill(theme, i, idPrefix, i === 0);
    const solidColor = theme.palette[i % theme.palette.length]!;
    arcs.push({
      idx: i,
      name,
      totalFlow: tf,
      a0: curA,
      a1: curA + span,
      curOut: curA,
      fill,
      solidColor,
    });
    curA += span + gap;
  }

  // Build ribbons for bilateral pairs (i < j) and self-loops (i === j)
  const ribbons: ChordRibbon[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      if (i === j) {
        const vii = matrix[i]![i]!;
        if (vii <= 0) continue;
        const arc = arcs[i]!;
        const span = (arc.a1 - arc.a0) * ((2 * vii) / Math.max(arc.totalFlow, 1e-9));
        const sa0 = arc.curOut;
        const sa1 = sa0 + span * 0.5;
        const ta0 = sa1;
        const ta1 = sa0 + span;
        arc.curOut = ta1;
        ribbons.push({
          i,
          j: i,
          vij: vii,
          vji: vii,
          sa0,
          sa1,
          ta0,
          ta1,
          dominant: i,
          total: vii,
        });
        continue;
      }

      const vij = matrix[i]![j]!;
      const vji = matrix[j]![i]!;
      if (vij <= 0 && vji <= 0) continue;
      const ai = arcs[i]!;
      const aj = arcs[j]!;
      const pairSum = vij + vji;
      const iSpan = (ai.a1 - ai.a0) * (pairSum / Math.max(ai.totalFlow, 1e-9));
      const jSpan = (aj.a1 - aj.a0) * (pairSum / Math.max(aj.totalFlow, 1e-9));
      const sa0 = ai.curOut;
      const sa1 = sa0 + iSpan;
      ai.curOut = sa1;
      const ta0 = aj.curOut;
      const ta1 = ta0 + jSpan;
      aj.curOut = ta1;

      ribbons.push({
        i,
        j,
        vij,
        vji,
        sa0,
        sa1,
        ta0,
        ta1,
        dominant: vij >= vji ? i : j,
        total: pairSum,
      });
    }
  }

  const maxPair = Math.max(...ribbons.map((r) => r.total), 1e-9);
  const valueFmt = spec.yAxis?.format ?? "auto";
  const formatVal = (v: number) =>
    formatValue(v, valueFmt, {
      prefix: spec.yAxis?.prefix,
      suffix: spec.yAxis?.suffix,
    });

  const bodyParts: string[] = [
    el("circle", {
      cx: fmtCoord(cx),
      cy: fmtCoord(cy),
      r: fmtCoord(outerR + 7),
      fill: "none",
      stroke: theme.rule,
      "stroke-width": 0.7,
      "stroke-dasharray": "2,3",
      class: "pp-rule",
    }),
  ];

  // Ribbons layer (drawn from smallest to largest so major corridors sit crisp on top)
  const ribbonEls: string[] = [];
  const sortedRibbons = [...ribbons].sort((a, b) => a.total - b.total);
  for (let k = 0; k < sortedRibbons.length; k++) {
    const rb = sortedRibbons[k]!;
    const ai = arcs[rb.i]!;
    const aj = arcs[rb.j]!;
    const domArc = arcs[rb.dominant]!;
    const isHighlighted =
      highlightSet.size === 0 ||
      highlightSet.has(ai.name) ||
      highlightSet.has(aj.name);
    const isMajor = rb.total >= maxPair * 0.62;
    const [sx0, sy0] = polarPoint(cx, cy, rIn, rb.sa0);
    const [sx1, sy1] = polarPoint(cx, cy, rIn, rb.sa1);
    const [tx0, ty0] = polarPoint(cx, cy, rIn, rb.ta0);
    const [tx1, ty1] = polarPoint(cx, cy, rIn, rb.ta1);

    let d: string;
    let tip: string;
    if (rb.i === rb.j) {
      // Smooth inner self-flow loop
      const midA = (rb.sa0 + rb.ta1) / 2;
      const [ctrlX, ctrlY] = polarPoint(cx, cy, rIn * 0.42, midA);
      d =
        `M${fmtCoord(sx0)} ${fmtCoord(sy0)} ` +
        `A${fmtCoord(rIn)} ${fmtCoord(rIn)} 0 0 1 ${fmtCoord(tx1)} ${fmtCoord(ty1)} ` +
        `Q${fmtCoord(ctrlX)} ${fmtCoord(ctrlY)} ${fmtCoord(sx0)} ${fmtCoord(sy0)} Z`;
      tip = `${ai.name} (self-flow): ${formatVal(rb.vij)}`;
    } else {
      d =
        `M${fmtCoord(sx0)} ${fmtCoord(sy0)} ` +
        `A${fmtCoord(rIn)} ${fmtCoord(rIn)} 0 0 1 ${fmtCoord(sx1)} ${fmtCoord(sy1)} ` +
        `Q${fmtCoord(cx)} ${fmtCoord(cy)} ${fmtCoord(tx0)} ${fmtCoord(ty0)} ` +
        `A${fmtCoord(rIn)} ${fmtCoord(rIn)} 0 0 1 ${fmtCoord(tx1)} ${fmtCoord(ty1)} ` +
        `Q${fmtCoord(cx)} ${fmtCoord(cy)} ${fmtCoord(sx0)} ${fmtCoord(sy0)} Z`;
      tip = `${ai.name} ⇄ ${aj.name}: ${formatVal(rb.vij)} → / ← ${formatVal(rb.vji)}`;
    }

    const col = isArchitect ? (isMajor ? theme.accent : theme.muted) : domArc.solidColor;
    const baseOp = isHighlighted ? (isMajor ? 0.5 : 0.28) : 0.1;

    ribbonEls.push(
      el("path", {
        d,
        fill: col,
        "fill-opacity": baseOp,
        stroke: col,
        "stroke-width": isMajor ? 0.9 : 0.45,
        "stroke-opacity": isHighlighted ? 0.65 : 0.18,
        "data-interactive": `rb-${k}`,
        "data-group": `ent-${rb.dominant}`,
        "data-nodes": rb.i === rb.j ? `ent-${rb.i}` : `ent-${rb.i} ent-${rb.j}`,
        "data-tip": tip,
        ...(isRiso ? risographOverprintAttrs() : {}),
      }),
    );
  }
  bodyParts.push(el("g", isRiso ? risographContainerAttrs() : undefined, ribbonEls));

  // Outer arcs + 1D PAV collision-nudged left/right labels
  interface SideLabel {
    arc: EntityArc;
    lx: number;
    anchorY: number;
    isRight: boolean;
  }
  const leftLabels: SideLabel[] = [];
  const rightLabels: SideLabel[] = [];

  for (let i = 0; i < arcs.length; i++) {
    const a = arcs[i]!;
    const mid = (a.a0 + a.a1) / 2;
    const [lx, ly] = polarPoint(cx, cy, outerR + 18, mid);
    const isRight = Math.cos(mid) >= -0.05;
    const tip = `${a.name} · total flow ${formatVal(a.totalFlow)}`;

    bodyParts.push(
      el(
        "g",
        {
          "data-interactive": `arc-${i}`,
          "data-group": `ent-${i}`,
          "data-node": `ent-${i}`,
          "data-tip": tip,
        },
        [
          el("path", {
            d: arcRingPath(cx, cy, R, outerR, a.a0, a.a1),
            fill: a.fill,
            stroke: isArchitect ? theme.ink : theme.paper,
            "stroke-width": 1,
            filter:
              theme.supportsGlow && (i === 0 || highlightSet.has(a.name))
                ? `url(#${idPrefix}-glow)`
                : undefined,
          }),
        ],
      ),
    );

    const item: SideLabel = { arc: a, lx, anchorY: ly, isRight };
    if (isRight) rightLabels.push(item);
    else leftLabels.push(item);
  }

  let truncatedTexts = 0;
  const placeSide = (list: SideLabel[], isRight: boolean) => {
    if (list.length === 0) return;
    const byId = new Map<string, SideLabel>();
    const inputs: Label1DInput[] = list.map((it) => {
      const id = `el-${it.arc.idx}`;
      byId.set(id, it);
      return {
        id,
        text: it.arc.name,
        anchorY: it.anchorY,
        height: 24,
        priority: it.arc.totalFlow,
      };
    });
    const solved = solveLabels1D(inputs, {
      yMin: plotBox.y + 8,
      yMax: plotBox.y + plotBox.height - 8,
      minGap: 3,
    });
    for (let i = 0; i < solved.placed.length; i++) {
      const p = solved.placed[i]!;
      const orig = byId.get(p.id)!;
      const maxW = isRight
        ? Math.max(48, plotBox.x + plotBox.width - orig.lx - 4)
        : Math.max(48, orig.lx - plotBox.x - 4);
      const fit = truncateText(orig.arc.name, maxW, 10.5, {
        fontKind: theme.bodyFontKind,
        fontWeight: 700,
      });
      if (fit.truncated) truncatedTexts++;
      bodyParts.push(
        text(fit.text, {
          x: fmtCoord(orig.lx),
          y: fmtCoord(p.y - 1),
          "text-anchor": isRight ? "start" : "end",
          "font-family": theme.fontBody,
          "font-size": 10.5,
          "font-weight": 700,
          fill: theme.ink,
          class: "pp-ink",
        }),
        text(formatVal(orig.arc.totalFlow), {
          x: fmtCoord(orig.lx),
          y: fmtCoord(p.y + 11),
          "text-anchor": isRight ? "start" : "end",
          "font-family": theme.fontMono,
          "font-size": 9,
          fill: theme.muted,
          class: "pp-muted",
        }),
      );
    }
  };
  placeSide(leftLabels, false);
  placeSide(rightLabels, true);

  // Right-hand Top Corridors ledger
  if (sidebarBox.width > 0) {
    const sx = sidebarBox.x;
    const sy = sidebarBox.y;
    const sw = sidebarBox.width;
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
      text("TOP CORRIDORS", {
        x: fmtCoord(sx),
        y: fmtCoord(sy + 14),
        "font-family": theme.fontMono,
        "font-size": 9.5,
        "font-weight": 700,
        "letter-spacing": "0.1em",
        fill: theme.accent,
        class: "pp-accent",
      }),
    );

    const topPairs = [...ribbons].sort((a, b) => b.total - a.total).slice(0, 6);
    const stepY = Math.min(46, Math.max(32, (sidebarBox.height - 34) / Math.max(1, topPairs.length)));
    for (let i = 0; i < topPairs.length; i++) {
      const rb = topPairs[i]!;
      const y = sy + 42 + i * stepY;
      const ai = arcs[rb.i]!;
      const aj = arcs[rb.j]!;
      const pairLabel = rb.i === rb.j ? `${ai.name} (self)` : `${ai.name} ⇄ ${aj.name}`;
      const fit = truncateText(pairLabel, sw - 12, 10.6, {
        fontKind: theme.bodyFontKind,
        fontWeight: 600,
      });
      if (fit.truncated) truncatedTexts++;
      const col = themeSeriesFill(theme, rb.dominant, idPrefix, rb.dominant === 0);

      bodyParts.push(
        el(
          "g",
          {
            "data-interactive": `led-${i}`,
            "data-group": `ent-${rb.dominant}`,
            "data-nodes": rb.i === rb.j ? `ent-${rb.i}` : `ent-${rb.i} ent-${rb.j}`,
            "data-tip": `${pairLabel}: ${formatVal(rb.total)}`,
          },
          [
            el("rect", {
              x: fmtCoord(sx),
              y: fmtCoord(y - 9),
              width: 3.5,
              height: 22,
              rx: 1.5,
              fill: col,
            }),
            text(fit.text, {
              x: fmtCoord(sx + 10),
              y: fmtCoord(y),
              "font-family": theme.fontBody,
              "font-size": 10.6,
              "font-weight": 600,
              fill: theme.ink,
              class: "pp-ink",
            }),
            text(`Volume: ${formatVal(rb.total)}`, {
              x: fmtCoord(sx + 10),
              y: fmtCoord(y + 13),
              "font-family": theme.fontMono,
              "font-size": 9.2,
              fill: theme.muted,
              class: "pp-muted",
            }),
          ],
        ),
      );
    }
  }

  return finalizeSvg(
    spec,
    frame,
    [],
    bodyParts.join(compact ? "" : "\n"),
    {
      seriesCount: n,
      pointCount: ribbons.length,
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
