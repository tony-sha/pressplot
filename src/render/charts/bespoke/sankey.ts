import type { ChartSpec, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { fmtCoord, formatValue } from "../../../utils/number-format.js";
import { truncateText } from "../../../utils/text-metrics.js";
import { haloAttrs } from "../../chrome.js";
import { el, text } from "../../svg-builder.js";
import {
  buildFrame,
  finalizeSvg,
  readNumberCell,
  readStringCell,
  requireRows,
  themeSeriesFill,
  type BespokeRenderContext,
} from "./shared.js";

interface SankeyLink {
  source: string;
  target: string;
  value: number;
}

interface SankeyNode {
  id: string;
  stage: number;
  inSum: number;
  outSum: number;
  value: number;
  x: number;
  y: number;
  h: number;
  outOff: number;
  inOff: number;
  color: string;
  colorIdx: number;
  orderIdx: number;
}

export function renderSankey(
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
      'sankey requires "sourceField", "targetField", and "valueField" (or "y").',
      { field: !srcField ? "sourceField" : !tgtField ? "targetField" : "valueField" },
    );
  }

  const linkMap = new Map<string, SankeyLink>();
  const nodeIds = new Set<string>();
  const explicitStageMap = new Map<string, string>();
  let dupCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const source = readStringCell(row, srcField);
    const target = readStringCell(row, tgtField);
    if (!source || !target) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing source/target node at row ${i}.`,
        { field: !source ? srcField : tgtField, rowIndex: i },
      );
    }
    if (source === target) {
      throw new PressPlotError(
        "SANKEY_CYCLE",
        `Self-loop detected on node "${source}" at row ${i}.`,
        { field: srcField, rowIndex: i },
      );
    }
    const value = readNumberCell(row, valField, i, {
      required: true,
      allowZero: false,
    });
    if (spec.stageField) {
      const st = readStringCell(row, spec.stageField);
      if (st) explicitStageMap.set(source, st);
    }
    nodeIds.add(source);
    nodeIds.add(target);
    const key = `${source}\0${target}`;
    const existing = linkMap.get(key);
    if (existing) {
      existing.value += value!;
      dupCount++;
    } else {
      linkMap.set(key, { source, target, value: value! });
    }
  }

  const links = [...linkMap.values()];
  if (links.length < 1 || links.length > 80) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `sankey supports 1..80 unique links (got ${links.length}).`,
      { field: "data" },
    );
  }

  const notes: string[] = [];
  if (dupCount > 0) {
    notes.push(`Summed ${dupCount} duplicate (source, target) link(s).`);
  }

  // Adjacency & Kahn topological sort for cycle detection + layer assignment
  const outAdj = new Map<string, string[]>();
  const inAdj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  const inSum = new Map<string, number>();
  const outSum = new Map<string, number>();

  for (const id of nodeIds) {
    outAdj.set(id, []);
    inAdj.set(id, []);
    inDeg.set(id, 0);
    inSum.set(id, 0);
    outSum.set(id, 0);
  }

  for (let i = 0; i < links.length; i++) {
    const lk = links[i]!;
    outAdj.get(lk.source)!.push(lk.target);
    inAdj.get(lk.target)!.push(lk.source);
    inDeg.set(lk.target, (inDeg.get(lk.target) ?? 0) + 1);
    outSum.set(lk.source, (outSum.get(lk.source) ?? 0) + lk.value);
    inSum.set(lk.target, (inSum.get(lk.target) ?? 0) + lk.value);
  }

  const queue: string[] = [];
  for (const id of nodeIds) {
    if ((inDeg.get(id) ?? 0) === 0) queue.push(id);
  }
  queue.sort();

  const topoOrder: string[] = [];
  const layerMap = new Map<string, number>();
  for (let i = 0; i < queue.length; i++) {
    layerMap.set(queue[i]!, 0);
  }

  let head = 0;
  while (head < queue.length) {
    const u = queue[head++]!;
    topoOrder.push(u);
    const uLayer = layerMap.get(u) ?? 0;
    const nbrs = outAdj.get(u)!;
    for (let i = 0; i < nbrs.length; i++) {
      const v = nbrs[i]!;
      const cand = uLayer + 1;
      if (cand > (layerMap.get(v) ?? 0)) {
        layerMap.set(v, cand);
      }
      const nextDeg = (inDeg.get(v) ?? 1) - 1;
      inDeg.set(v, nextDeg);
      if (nextDeg === 0) {
        queue.push(v);
      }
    }
  }

  if (topoOrder.length !== nodeIds.size) {
    throw new PressPlotError(
      "SANKEY_CYCLE",
      "Sankey graph contains a cycle and cannot be laid out as a DAG.",
      { field: srcField },
    );
  }

  // If explicit stageOrder provided, map nodes & reject backward edges
  let stageTitles: string[] = [];
  if (spec.stageOrder && spec.stageOrder.length > 0) {
    const orderIdx = new Map<string, number>();
    for (let i = 0; i < spec.stageOrder.length; i++) {
      orderIdx.set(spec.stageOrder[i]!, i);
    }
    stageTitles = [...spec.stageOrder];

    const resolvedStage = new Map<string, number>();
    for (const id of topoOrder) {
      const explicitName = explicitStageMap.get(id);
      if (explicitName !== undefined && orderIdx.has(explicitName)) {
        resolvedStage.set(id, orderIdx.get(explicitName)!);
      } else if (orderIdx.has(id)) {
        resolvedStage.set(id, orderIdx.get(id)!);
      } else {
        // Infer safely from topological layer clamped to valid stage indices
        const inferred = Math.min(stageTitles.length - 1, layerMap.get(id) ?? 0);
        resolvedStage.set(id, inferred);
      }
    }

    // Strict backward-edge check against stageOrder
    for (let i = 0; i < links.length; i++) {
      const lk = links[i]!;
      const sStage = resolvedStage.get(lk.source)!;
      const tStage = resolvedStage.get(lk.target)!;
      if (sStage >= tStage) {
        throw new PressPlotError(
          "SANKEY_CYCLE",
          `Link "${lk.source}" -> "${lk.target}" violates stageOrder (stage ${sStage} -> ${tStage}).`,
          { field: "stageOrder" },
        );
      }
    }

    for (const [id, st] of resolvedStage.entries()) {
      layerMap.set(id, st);
    }
  }

  // Compact stage indices to contiguous 0..S-1
  const usedLayers = [...new Set(layerMap.values())].sort((a, b) => a - b);
  const remap = new Map<number, number>();
  for (let i = 0; i < usedLayers.length; i++) {
    remap.set(usedLayers[i]!, i);
  }
  const numStages = usedLayers.length;
  if (numStages < 2 || numStages > 6) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `sankey requires 2..6 stages (got ${numStages}).`,
      { field: "stageOrder" },
    );
  }

  const stageNodes: string[][] = Array.from({ length: numStages }, () => []);
  for (const id of topoOrder) {
    const compacted = remap.get(layerMap.get(id) ?? 0)!;
    layerMap.set(id, compacted);
    stageNodes[compacted]!.push(id);
  }

  if (stageTitles.length > 0) {
    stageTitles = usedLayers.map((raw) => spec.stageOrder![raw] ?? `STAGE ${raw + 1}`);
  } else {
    stageTitles = Array.from({ length: numStages }, (_, i) =>
      i === 0
        ? "SOURCE"
        : i === numStages - 1
          ? "DESTINATION"
          : `STAGE ${i + 1}`,
    );
  }

  // Check flow conservation for internal nodes
  let imbalancedNodes = 0;
  for (const id of nodeIds) {
    const iS = inSum.get(id) ?? 0;
    const oS = outSum.get(id) ?? 0;
    if (iS > 0 && oS > 0 && Math.abs(iS - oS) > 1e-6) {
      imbalancedNodes++;
    }
  }
  if (imbalancedNodes > 0) {
    notes.push(`${imbalancedNodes} internal node(s) have unequal inflow and outflow.`);
  }

  // Build deterministic node records
  const nodeMap = new Map<string, SankeyNode>();
  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 840,
    defaultHeight: 510,
    defaultPlate: "PLATE 03",
    leftGutterWidth: 16,
    rightGutterWidth: 16,
    bottomAxisHeight: 16,
    minPlotHeight: 280,
  });

  const { plotBox } = frame.boxes;
  const idPrefix = frame.idPrefix;
  const isArchitect = theme.supportsHatch;

  // Deterministic initial sort within each stage: descending value, then id
  for (let s = 0; s < numStages; s++) {
    stageNodes[s]!.sort((a, b) => {
      const va = Math.max(inSum.get(a) ?? 0, outSum.get(a) ?? 0);
      const vb = Math.max(inSum.get(b) ?? 0, outSum.get(b) ?? 0);
      if (vb !== va) return vb - va;
      return a < b ? -1 : a > b ? 1 : 0;
    });
  }

  // 2-pass barycenter crossing minimization
  const updateOrderIdx = (s: number) => {
    const list = stageNodes[s]!;
    for (let i = 0; i < list.length; i++) {
      const nd = nodeMap.get(list[i]!);
      if (nd) nd.orderIdx = i;
    }
  };

  for (const id of nodeIds) {
    const iS = inSum.get(id) ?? 0;
    const oS = outSum.get(id) ?? 0;
    const st = layerMap.get(id)!;
    const colorIdx = stageNodes[st]!.indexOf(id);
    const fill = isArchitect
      ? themeSeriesFill(theme, colorIdx, idPrefix, colorIdx === 0)
      : theme.palette[colorIdx % theme.palette.length]!;
    nodeMap.set(id, {
      id,
      stage: st,
      inSum: iS,
      outSum: oS,
      value: Math.max(iS, oS),
      x: 0,
      y: 0,
      h: 0,
      outOff: 0,
      inOff: 0,
      color: fill,
      colorIdx,
      orderIdx: colorIdx,
    });
  }

  for (let pass = 0; pass < 2; pass++) {
    // Forward pass
    for (let s = 1; s < numStages; s++) {
      const list = stageNodes[s]!;
      const bary = new Map<string, number>();
      for (let i = 0; i < list.length; i++) {
        const id = list[i]!;
        const preds = inAdj.get(id)!;
        if (preds.length === 0) {
          bary.set(id, i);
          continue;
        }
        let wSum = 0;
        let pSum = 0;
        for (let j = 0; j < preds.length; j++) {
          const p = preds[j]!;
          const lk = linkMap.get(`${p}\0${id}`);
          const w = lk ? lk.value : 1;
          wSum += w;
          pSum += w * (nodeMap.get(p)?.orderIdx ?? 0);
        }
        bary.set(id, wSum > 0 ? pSum / wSum : i);
      }
      list.sort((a, b) => {
        const ba = bary.get(a) ?? 0;
        const bb = bary.get(b) ?? 0;
        if (ba !== bb) return ba - bb;
        return a < b ? -1 : a > b ? 1 : 0;
      });
      updateOrderIdx(s);
    }

    // Backward pass
    for (let s = numStages - 2; s >= 0; s--) {
      const list = stageNodes[s]!;
      const bary = new Map<string, number>();
      for (let i = 0; i < list.length; i++) {
        const id = list[i]!;
        const succs = outAdj.get(id)!;
        if (succs.length === 0) {
          bary.set(id, i);
          continue;
        }
        let wSum = 0;
        let sSum = 0;
        for (let j = 0; j < succs.length; j++) {
          const q = succs[j]!;
          const lk = linkMap.get(`${id}\0${q}`);
          const w = lk ? lk.value : 1;
          wSum += w;
          sSum += w * (nodeMap.get(q)?.orderIdx ?? 0);
        }
        bary.set(id, wSum > 0 ? sSum / wSum : i);
      }
      list.sort((a, b) => {
        const ba = bary.get(a) ?? 0;
        const bb = bary.get(b) ?? 0;
        if (ba !== bb) return ba - bb;
        return a < b ? -1 : a > b ? 1 : 0;
      });
      updateOrderIdx(s);
    }
  }

  // Geometry layout
  const nodeW = 16;
  const headerH = 22;
  const topY = plotBox.y + headerH;
  const availH = Math.max(80, plotBox.height - headerH - 6);
  const colStep =
    numStages > 1 ? (plotBox.width - nodeW) / (numStages - 1) : 0;

  let maxNodesInStage = 1;
  let maxStageTotal = 0;
  for (let s = 0; s < numStages; s++) {
    const list = stageNodes[s]!;
    if (list.length > maxNodesInStage) maxNodesInStage = list.length;
    let sum = 0;
    for (let i = 0; i < list.length; i++) {
      sum += nodeMap.get(list[i]!)!.value;
    }
    if (sum > maxStageTotal) maxStageTotal = sum;
  }

  let nodeGap = Math.min(18, Math.max(4, availH / Math.max(1, maxNodesInStage * 4)));
  const maxTotalGap = availH * 0.4;
  if (nodeGap * Math.max(0, maxNodesInStage - 1) > maxTotalGap && maxNodesInStage > 1) {
    nodeGap = maxTotalGap / (maxNodesInStage - 1);
  }
  const scale =
    maxStageTotal > 0
      ? (availH - nodeGap * Math.max(0, maxNodesInStage - 1)) / maxStageTotal
      : 1;

  for (let s = 0; s < numStages; s++) {
    const list = stageNodes[s]!;
    let stageH = 0;
    for (let i = 0; i < list.length; i++) {
      stageH += Math.max(4, nodeMap.get(list[i]!)!.value * scale);
    }
    stageH += nodeGap * Math.max(0, list.length - 1);
    let curY = topY + Math.max(0, (availH - stageH) / 2);
    const x = plotBox.x + s * colStep;
    for (let i = 0; i < list.length; i++) {
      const nd = nodeMap.get(list[i]!)!;
      nd.x = x;
      nd.y = curY;
      nd.h = Math.max(4, nd.value * scale);
      curY += nd.h + nodeGap;
    }
  }

  // Sort links deterministically by source order then target order
  const sortedLinks = [...links].sort((a, b) => {
    const sa = nodeMap.get(a.source)!;
    const sb = nodeMap.get(b.source)!;
    if (sa.stage !== sb.stage) return sa.stage - sb.stage;
    if (sa.orderIdx !== sb.orderIdx) return sa.orderIdx - sb.orderIdx;
    const ta = nodeMap.get(a.target)!;
    const tb = nodeMap.get(b.target)!;
    return ta.orderIdx - tb.orderIdx;
  });

  const valueFmt = spec.yAxis?.format ?? "auto";
  const formatVal = (v: number) =>
    formatValue(v, valueFmt, {
      prefix: spec.yAxis?.prefix,
      suffix: spec.yAxis?.suffix,
    });

  // Per-link linearGradient defs (solid accent/muted on architect)
  const extraDefs: string[] = [];
  if (!isArchitect) {
    for (let i = 0; i < sortedLinks.length; i++) {
      const lk = sortedLinks[i]!;
      const sn = nodeMap.get(lk.source)!;
      const dn = nodeMap.get(lk.target)!;
      const op = lk.value >= maxStageTotal * 0.16 ? 0.54 : 0.28;
      extraDefs.push(
        el(
          "linearGradient",
          {
            id: `${idPrefix}-lg-${i}`,
            x1: "0%",
            y1: "0%",
            x2: "100%",
            y2: "0%",
          },
          [
            el("stop", { offset: "0%", "stop-color": sn.color, "stop-opacity": op }),
            el("stop", { offset: "100%", "stop-color": dn.color, "stop-opacity": op }),
          ],
        ),
      );
    }
  }

  const bodyParts: string[] = [];
  let truncatedTexts = 0;

  // Stage headers
  for (let s = 0; s < numStages; s++) {
    const x = plotBox.x + s * colStep;
    const anchor = s === 0 ? "start" : s === numStages - 1 ? "end" : "middle";
    const tx = s === 0 ? x : s === numStages - 1 ? x + nodeW : x + nodeW / 2;
    bodyParts.push(
      text(stageTitles[s]!.toUpperCase(), {
        x: fmtCoord(tx),
        y: fmtCoord(plotBox.y + 11),
        "text-anchor": anchor,
        "font-family": theme.fontMono,
        "font-size": 9,
        "font-weight": 700,
        "letter-spacing": "0.1em",
        fill: theme.muted,
        class: "pp-muted",
      }),
    );
  }

  // Cubic-Bézier ribbons (exact equal width for flow conservation)
  const placedLinkLabels: Array<{ l: number; t: number; r: number; b: number }> = [];
  for (let i = 0; i < sortedLinks.length; i++) {
    const lk = sortedLinks[i]!;
    const sn = nodeMap.get(lk.source)!;
    const dn = nodeMap.get(lk.target)!;
    const lh = Math.max(1, lk.value * scale);
    const y0t = sn.y + sn.outOff;
    const y0b = y0t + lh;
    const y1t = dn.y + dn.inOff;
    const y1b = y1t + lh;
    sn.outOff += lk.value * scale;
    dn.inOff += lk.value * scale;

    const x0 = sn.x + nodeW;
    const x1 = dn.x;
    const xm = (x0 + x1) / 2;
    const d =
      `M${fmtCoord(x0)} ${fmtCoord(y0t)} ` +
      `C${fmtCoord(xm)} ${fmtCoord(y0t)}, ${fmtCoord(xm)} ${fmtCoord(y1t)}, ${fmtCoord(x1)} ${fmtCoord(y1t)} ` +
      `L${fmtCoord(x1)} ${fmtCoord(y1b)} ` +
      `C${fmtCoord(xm)} ${fmtCoord(y1b)}, ${fmtCoord(xm)} ${fmtCoord(y0b)}, ${fmtCoord(x0)} ${fmtCoord(y0b)} Z`;

    const isMajor = lk.value >= maxStageTotal * 0.16;
    const fill = isArchitect
      ? isMajor
        ? theme.accent
        : theme.muted
      : `url(#${idPrefix}-lg-${i})`;
    const pct = maxStageTotal > 0 ? (lk.value / maxStageTotal) * 100 : 0;
    const tip = `${sn.id} → ${dn.id}: ${formatVal(lk.value)} (${fmtCoord(pct)}%)`;

    bodyParts.push(
      el("path", {
        d,
        fill,
        "fill-opacity": isArchitect ? (isMajor ? 0.42 : 0.18) : 1,
        stroke: isMajor && isArchitect ? theme.accent : "none",
        "stroke-width": isMajor && isArchitect ? 0.6 : undefined,
        "data-interactive": `lk-${i}`,
        "data-group": `src-${sn.id}`,
        "data-tip": tip,
      }),
    );

    if (isMajor && lh >= 16) {
      const my = (y0t + y0b + y1t + y1b) / 4;
      const valStr = formatVal(lk.value);
      const halfW = valStr.length * 3.4 + 4;
      const cand = { l: xm - halfW, t: my - 7, r: xm + halfW, b: my + 6 };
      const collides = placedLinkLabels.some(
        (b) => cand.l < b.r && cand.r > b.l && cand.t < b.b && cand.b > b.t,
      );
      if (!collides) {
        placedLinkLabels.push(cand);
        bodyParts.push(
          text(valStr, {
            x: fmtCoord(xm),
            y: fmtCoord(my + 3.2),
            "text-anchor": "middle",
            "font-family": theme.fontMono,
            "font-size": 9,
            "font-weight": 700,
            fill: theme.ink,
            opacity: 0.85,
            "pointer-events": "none",
            ...haloAttrs(theme, 2.8),
          }),
        );
      }
    }
  }

  // Nodes + paper-halo direct labels
  const halo = haloAttrs(theme, 3.5);
  for (const nd of nodeMap.values()) {
    const isRight = nd.stage === numStages - 1;
    const lx = isRight ? nd.x - 9 : nd.x + nodeW + 9;
    const anchor = isRight ? "end" : "start";
    const cy = nd.y + nd.h / 2;
    const maxLblW = Math.max(60, colStep - nodeW - 22);
    const lblFit = truncateText(nd.id, maxLblW, 11, {
      fontKind: theme.bodyFontKind,
      fontWeight: 700,
    });
    if (lblFit.truncated) truncatedTexts++;
    const pct = maxStageTotal > 0 ? (nd.value / maxStageTotal) * 100 : 0;
    const tip = `${nd.id} · ${formatVal(nd.value)} (${fmtCoord(pct)}%)`;

    const children: string[] = [
      el("rect", {
        x: fmtCoord(nd.x),
        y: fmtCoord(nd.y),
        width: nodeW,
        height: fmtCoord(nd.h),
        rx: 2,
        fill: nd.color,
        stroke: isArchitect ? theme.ink : theme.paper,
        "stroke-width": 1.1,
      }),
      text(lblFit.text, {
        x: fmtCoord(lx),
        y: fmtCoord(nd.h >= 24 ? cy - 2 : cy + 3.5),
        "text-anchor": anchor,
        "font-family": theme.fontBody,
        "font-size": 10.8,
        "font-weight": 700,
        fill: theme.ink,
        ...halo,
      }),
    ];
    if (nd.h >= 24) {
      children.push(
        text(`${formatVal(nd.value)} (${fmtCoord(pct)}%)`, {
          x: fmtCoord(lx),
          y: fmtCoord(cy + 11),
          "text-anchor": anchor,
          "font-family": theme.fontMono,
          "font-size": 9.2,
          fill: theme.muted,
          ...halo,
        }),
      );
    }

    bodyParts.push(
      el(
        "g",
        {
          "data-interactive": `nd-${nd.stage}-${nd.orderIdx}`,
          "data-group": `src-${nd.id}`,
          "data-tip": tip,
        },
        children,
      ),
    );
  }

  return finalizeSvg(
    spec,
    frame,
    extraDefs,
    bodyParts.join(compact ? "" : "\n"),
    {
      seriesCount: numStages,
      pointCount: links.length,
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
