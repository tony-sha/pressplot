import type { ChartSpec, Label1DInput, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { solveLabels1D } from "../../../layout/collision-1d.js";
import { fmtCoord, formatValue } from "../../../utils/number-format.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import {
  haloAttrs,
  risographContainerAttrs,
  risographOverprintAttrs,
} from "../../chrome.js";
import { el, text, textPath } from "../../svg-builder.js";
import {
  arcRingPath,
  buildFrame,
  contrastingTextColor,
  finalizeSvg,
  FORBIDDEN_KEYS,
  polarPoint,
  readNumberCell,
  readStringCell,
  requireRows,
  themeSeriesFill,
  uprightTextArcPath,
  type BespokeRenderContext,
} from "./shared.js";

interface TreeNode {
  name: string;
  value: number;
  children: Map<string, TreeNode>;
}

interface PendingCallout {
  id: string;
  name: string;
  pct: number;
  midA: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  right: boolean;
  color: string;
  groupIdx: number;
  tip: string;
}

function getOrCreateChild(parent: TreeNode, segment: string): TreeNode {
  let child = parent.children.get(segment);
  if (!child) {
    child = { name: segment, value: 0, children: new Map<string, TreeNode>() };
    parent.children.set(segment, child);
  }
  return child;
}

function sumTree(node: TreeNode): number {
  if (node.children.size === 0) return node.value;
  let total = node.value;
  for (const child of node.children.values()) {
    total += sumTree(child);
  }
  node.value = total;
  return total;
}

function countLeaves(node: TreeNode): number {
  if (node.children.size === 0) return 1;
  let total = 0;
  for (const child of node.children.values()) {
    total += countLeaves(child);
  }
  return total;
}

function sortedChildren(node: TreeNode): TreeNode[] {
  return [...node.children.values()].sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

export function renderSunburst(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): RenderResult {
  const rows = requireRows(spec);
  const valField = spec.valueField ?? spec.y;
  const hasLevels = Array.isArray(spec.levels) && spec.levels.length > 0;
  const hasPath = Boolean(spec.pathField);

  if (!valField || (!hasLevels && !hasPath)) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      'sunburst requires ("pathField" OR "levels") and "y" (or "valueField").',
      { field: !valField ? "valueField" : "pathField" },
    );
  }

  // Build strict Map-backed prefix tree with prototype-pollution guard
  const root: TreeNode = { name: "root", value: 0, children: new Map<string, TreeNode>() };
  let maxDepth = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const value = readNumberCell(row, valField, i, {
      required: true,
      allowZero: false,
    });

    let segments: string[] = [];
    if (hasLevels) {
      for (let k = 0; k < spec.levels!.length; k++) {
        const seg = readStringCell(row, spec.levels![k]!);
        if (!seg) {
          throw new PressPlotError(
            "VALIDATION_ERROR",
            `Empty hierarchy segment in column "${spec.levels![k]!}" at row ${i}.`,
            { field: spec.levels![k]!, rowIndex: i },
          );
        }
        segments.push(seg);
      }
    } else {
      const rawPath = readStringCell(row, spec.pathField);
      if (!rawPath) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Missing hierarchy path "${spec.pathField}" at row ${i}.`,
          { field: spec.pathField, rowIndex: i },
        );
      }
      const parts = rawPath.split("/");
      segments = [];
      for (let k = 0; k < parts.length; k++) {
        const seg = parts[k]!.trim();
        if (seg.length === 0) {
          throw new PressPlotError(
            "VALIDATION_ERROR",
            `Empty path segment in "${rawPath}" at row ${i}.`,
            { field: spec.pathField, rowIndex: i },
          );
        }
        segments.push(seg);
      }
    }

    if (segments.length < 1 || segments.length > 4) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `sunburst supports hierarchy depth 1..4 (got ${segments.length} at row ${i}).`,
        { field: hasLevels ? "levels" : spec.pathField, rowIndex: i },
      );
    }

    // Reject prototype-pollution path segments explicitly
    for (let k = 0; k < segments.length; k++) {
      const seg = segments[k]!;
      if (FORBIDDEN_KEYS.has(seg)) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Forbidden hierarchy path segment "${seg}" at row ${i}.`,
          { field: hasLevels ? "levels" : spec.pathField, rowIndex: i },
        );
      }
    }

    if (segments.length > maxDepth) maxDepth = segments.length;
    let cur = root;
    for (let k = 0; k < segments.length; k++) {
      cur = getOrCreateChild(cur, segments[k]!);
    }
    cur.value += value!;
  }

  const leafCount = root.children.size === 0 ? 0 : countLeaves(root);

  if (leafCount < 1 || leafCount > 120) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `sunburst supports 1..120 leaf paths (got ${leafCount}).`,
      { field: "data" },
    );
  }

  const grandTotal = sumTree(root);
  if (grandTotal <= 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "sunburst total value must be > 0.",
      { field: valField },
    );
  }

  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 820,
    defaultHeight: 540,
    defaultPlate: "PLATE 04",
    sidebarWidth: 214,
    leftGutterWidth: 16,
    bottomAxisHeight: 16,
    minPlotHeight: 300,
  });

  const { plotBox, sidebarBox } = frame.boxes;
  const cx = plotBox.x + plotBox.width / 2;
  const cy = plotBox.y + plotBox.height / 2;
  const maxOuter = Math.max(92, Math.min(plotBox.width, plotBox.height) / 2 - 44);
  const centerR = Math.max(42, Math.min(54, maxOuter * 0.28));
  const ringGap = 3.5;
  const ringThick = Math.max(
    22,
    (maxOuter - centerR - ringGap * Math.max(0, maxDepth - 1)) / Math.max(1, maxDepth),
  );

  const ringRadii: Array<[number, number]> = [];
  for (let d = 0; d < maxDepth; d++) {
    const r0 = centerR + 4 + d * (ringThick + ringGap);
    const r1 = r0 + ringThick;
    ringRadii.push([r0, r1]);
  }
  const outerEdgeR = ringRadii[ringRadii.length - 1]![1];

  const idPrefix = frame.idPrefix;
  const isArchitect = theme.supportsHatch;
  const isRiso = theme.blendMode === "multiply";
  const valueFmt = spec.yAxis?.format ?? "auto";
  const formatVal = (v: number) =>
    formatValue(v, valueFmt, {
      prefix: spec.yAxis?.prefix,
      suffix: spec.yAxis?.suffix,
    });

  const extraDefs: string[] = [];
  const arcEls: string[] = [];
  const leftCallouts: PendingCallout[] = [];
  const rightCallouts: PendingCallout[] = [];
  let pathIdx = 0;
  let truncatedTexts = 0;
  let curA = -Math.PI / 2;

  const walk = (
    nodes: TreeNode[],
    depth: number,
    parentColorIdx: number,
    lineage: string[],
  ) => {
    const [r0, r1] = ringRadii[depth]!;
    const gap = depth === 0 ? 0.02 : 0.012;

    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i]!;
      const span = (nd.value / grandTotal) * Math.PI * 2;
      const effectiveGap = Math.min(gap, span * 0.35);
      const a0 = curA + effectiveGap / 2;
      const a1 = curA + span - effectiveGap / 2;
      const colorIdx = depth === 0 ? i : parentColorIdx;
      const fill = themeSeriesFill(theme, colorIdx, idPrefix, depth === 0 && colorIdx === 0);
      const op = isArchitect ? 1 : depth === 0 ? 0.96 : depth === 1 ? 0.8 : depth === 2 ? 0.64 : 0.52;
      const pathNames = lineage.concat(nd.name);
      const pct = (nd.value / grandTotal) * 100;
      const tip = `${pathNames.join(" › ")}: ${formatVal(nd.value)} (${fmtCoord(pct)}%)`;
      const idx = pathIdx++;

      const children: string[] = [
        el("path", {
          d: arcRingPath(cx, cy, r0, r1, a0, a1),
          fill,
          "fill-opacity": op,
          stroke: isArchitect ? theme.ink : theme.paper,
          "stroke-width": depth === 0 ? 1.5 : 1.0,
        }),
      ];

      // Decide upright curved <textPath> vs external radial callout
      const midR = (r0 + r1) / 2;
      const arcLen = Math.max(0, a1 - a0) * midR;
      const fontSize = depth === 0 ? 10.5 : 9.4;
      const estW = measureText(nd.name, fontSize, {
        fontKind: theme.bodyFontKind,
        fontWeight: depth === 0 ? 700 : 600,
      });

      if (arcLen > estW + 10) {
        const pid = `${idPrefix}-tp-${idx}`;
        extraDefs.push(
          el("path", {
            id: pid,
            d: uprightTextArcPath(cx, cy, midR, a0, a1),
          }),
        );
        const isPat = fill.startsWith("url(");
        const fg = isPat ? theme.ink : contrastingTextColor(fill, theme);
        const textAttrs: Record<string, string | number | undefined> = {
          "font-family": theme.fontBody,
          "font-size": fontSize,
          "font-weight": depth === 0 ? 700 : 600,
          fill: fg,
          dy: "3.3",
          ...(isPat ? haloAttrs(theme, 2.5) : {}),
        };
        children.push(
          el(
            "text",
            textAttrs,
            textPath(nd.name, `#${pid}`, {
              startOffset: "50%",
              "text-anchor": "middle",
            }),
          ),
        );
      } else if (nd.children.size === 0 && pct >= 1.5) {
        // Queue narrow outer leaf slice for 1D PAV non-overlapping leader callout
        const midA = (a0 + a1) / 2;
        const [x1, y1] = polarPoint(cx, cy, r1 + 2, midA);
        const [x2, y2] = polarPoint(cx, cy, outerEdgeR + 14, midA);
        const right = Math.cos(midA) >= 0;
        const item: PendingCallout = {
          id: `co-${idx}`,
          name: nd.name,
          pct,
          midA,
          x1,
          y1,
          x2,
          y2,
          right,
          color: fill,
          groupIdx: colorIdx,
          tip,
        };
        if (right) rightCallouts.push(item);
        else leftCallouts.push(item);
      }

      arcEls.push(
        el(
          "g",
          {
            "data-interactive": `sb-${idx}`,
            "data-group": `branch-${colorIdx}`,
            "data-tip": tip,
            ...(isRiso ? risographOverprintAttrs() : {}),
          },
          children,
        ),
      );

      if (nd.children.size > 0 && depth + 1 < maxDepth) {
        const saved = curA;
        walk(sortedChildren(nd), depth + 1, colorIdx, pathNames);
        curA = saved + span;
      } else {
        curA += span;
      }
    }
  };

  const topBranches = sortedChildren(root);
  walk(topBranches, 0, 0, []);

  const bodyParts: string[] = [
    el("circle", {
      cx: fmtCoord(cx),
      cy: fmtCoord(cy),
      r: fmtCoord(outerEdgeR + 6),
      fill: "none",
      stroke: theme.rule,
      "stroke-width": 0.7,
      "stroke-dasharray": "2,4",
      class: "pp-rule",
    }),
    el("g", isRiso ? risographContainerAttrs() : undefined, arcEls),
  ];

  // Solve non-overlapping external callouts via 1D PAV on left & right sides
  const renderCalloutSide = (list: PendingCallout[], isRight: boolean) => {
    if (list.length === 0) return;
    const inputs: Label1DInput[] = list.map((c) => ({
      id: c.id,
      text: `${c.name} ${fmtCoord(c.pct)}%`,
      anchorY: c.y2,
      height: 13,
      priority: c.pct,
    }));
    const byId = new Map<string, PendingCallout>();
    for (let i = 0; i < list.length; i++) byId.set(list[i]!.id, list[i]!);

    const solved = solveLabels1D(inputs, {
      yMin: plotBox.y + 8,
      yMax: plotBox.y + plotBox.height - 8,
      minGap: 3,
    });

    for (let i = 0; i < solved.placed.length; i++) {
      const p = solved.placed[i]!;
      const orig = byId.get(p.id)!;
      const edgeX = isRight
        ? Math.min(plotBox.x + plotBox.width - 78, orig.x2 + 12)
        : Math.max(plotBox.x + 78, orig.x2 - 12);
      const maxTxtW = isRight
        ? plotBox.x + plotBox.width - edgeX - 4
        : edgeX - plotBox.x - 4;
      const lblFit = truncateText(p.text, Math.max(36, maxTxtW), 8.8, {
        fontKind: theme.bodyFontKind,
        fontWeight: 600,
      });
      if (lblFit.truncated) truncatedTexts++;
      bodyParts.push(
        el("polyline", {
          fill: "none",
          stroke: theme.muted,
          "stroke-width": 0.85,
          points: `${fmtCoord(orig.x1)},${fmtCoord(orig.y1)} ${fmtCoord(orig.x2)},${fmtCoord(p.y)} ${fmtCoord(edgeX)},${fmtCoord(p.y)}`,
        }),
        text(lblFit.text, {
          x: fmtCoord(edgeX + (isRight ? 4 : -4)),
          y: fmtCoord(p.y + 3),
          "text-anchor": isRight ? "start" : "end",
          "font-family": theme.fontBody,
          "font-size": 8.8,
          "font-weight": 600,
          fill: theme.ink,
          class: "pp-ink",
        }),
      );
    }
  };
  renderCalloutSide(leftCallouts, false);
  renderCalloutSide(rightCallouts, true);

  // Center medallion
  bodyParts.push(
    el("circle", {
      cx: fmtCoord(cx),
      cy: fmtCoord(cy),
      r: fmtCoord(centerR),
      fill: theme.paper,
      stroke: theme.ruleStrong,
      "stroke-width": 1.15,
      class: "pp-paper pp-rule-strong",
    }),
    text("TOTAL", {
      x: fmtCoord(cx),
      y: fmtCoord(cy - 12),
      "text-anchor": "middle",
      "font-family": theme.fontMono,
      "font-size": 8,
      "letter-spacing": "0.1em",
      fill: theme.muted,
      class: "pp-muted",
    }),
    text(formatVal(grandTotal), {
      x: fmtCoord(cx),
      y: fmtCoord(cy + 8),
      "text-anchor": "middle",
      "font-family": theme.fontDisplay,
      "font-size": Math.min(18, Math.max(12, Math.round(centerR * 0.36))),
      "font-weight": 700,
      fill: theme.ink,
      class: "pp-ink",
    }),
    text(`${maxDepth}R · ${leafCount}L`, {
      x: fmtCoord(cx),
      y: fmtCoord(cy + 22),
      "text-anchor": "middle",
      "font-family": theme.fontMono,
      "font-size": 8.2,
      "font-weight": 700,
      fill: theme.accent,
      class: "pp-accent",
    }),
  );

  // Right editorial hierarchy summary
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
      text("HIERARCHY SUMMARY", {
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

    const visibleBranches = topBranches.slice(0, 6);
    const branchStep = Math.min(
      82,
      Math.max(40, (sidebarBox.height - 34) / Math.max(1, visibleBranches.length)),
    );

    for (let bi = 0; bi < visibleBranches.length; bi++) {
      const br = visibleBranches[bi]!;
      const by = sy + 42 + bi * branchStep;
      const pct = (br.value / grandTotal) * 100;
      const fill = themeSeriesFill(theme, bi, idPrefix, bi === 0);
      const nameFit = truncateText(br.name, sw - 64, 12.5, {
        fontKind: theme.displayFontKind,
        fontWeight: 700,
      });
      if (nameFit.truncated) truncatedTexts++;
      const subNodes = sortedChildren(br).slice(0, 3);
      const subText = subNodes
        .map((c) => `${c.name} ${fmtCoord((c.value / grandTotal) * 100)}%`)
        .join(" · ");
      const subFit = truncateText(subText, sw, 9.5, { fontKind: theme.bodyFontKind });

      const children: string[] = [
        el("rect", {
          x: fmtCoord(sx),
          y: fmtCoord(by - 10),
          width: 10,
          height: 10,
          rx: 2,
          fill,
          stroke: theme.ink,
          "stroke-width": 0.65,
        }),
        text(nameFit.text, {
          x: fmtCoord(sx + 16),
          y: fmtCoord(by - 1),
          "font-family": theme.fontDisplay,
          "font-size": 12.5,
          "font-weight": 700,
          fill: theme.ink,
          class: "pp-ink",
        }),
        text(`${fmtCoord(pct)}%`, {
          x: fmtCoord(sx + sw),
          y: fmtCoord(by - 1),
          "text-anchor": "end",
          "font-family": theme.fontMono,
          "font-size": 12,
          "font-weight": 700,
          fill: bi === 0 ? theme.accent : theme.ink,
        }),
      ];
      if (subText.length > 0 && branchStep >= 48) {
        children.push(
          text(subFit.text, {
            x: fmtCoord(sx),
            y: fmtCoord(by + 16),
            "font-family": theme.fontBody,
            "font-size": 9.5,
            fill: theme.secondary,
            class: "pp-secondary",
          }),
        );
      }
      if (bi < visibleBranches.length - 1) {
        children.push(
          el("line", {
            x1: fmtCoord(sx),
            y1: fmtCoord(by + branchStep - 22),
            x2: fmtCoord(sx + sw),
            y2: fmtCoord(by + branchStep - 22),
            stroke: theme.rule,
            "stroke-width": 0.7,
            class: "pp-rule",
          }),
        );
      }

      bodyParts.push(
        el(
          "g",
          {
            "data-interactive": `br-${bi}`,
            "data-group": `branch-${bi}`,
            "data-tip": `${br.name}: ${formatVal(br.value)} (${fmtCoord(pct)}%)`,
          },
          children,
        ),
      );
    }
  }

  return finalizeSvg(
    spec,
    frame,
    extraDefs,
    bodyParts.join(compact ? "" : "\n"),
    {
      seriesCount: topBranches.length,
      pointCount: leafCount,
      rowCount: rows.length,
      droppedLabels: 0,
      demotedLegend: false,
      layoutPasses: 1,
      truncatedTexts,
    },
    compact,
  );
}
