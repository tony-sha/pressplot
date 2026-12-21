import type { ChartSpec, RenderResult, SidebarMetric } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { packFocalBubbles } from "../../../layout/circle-pack.js";
import { fmtCoord, formatValue, parseStrictNumber } from "../../../utils/number-format.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import {
  haloAttrs,
  risographContainerAttrs,
  risographOverprintAttrs,
} from "../../chrome.js";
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

interface BubbleDatum {
  id: string;
  label: string;
  group: string;
  value: number;
  count: number;
}

export function renderFocalBubble(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): RenderResult {
  const rows = requireRows(spec);
  const xField = spec.x;
  const valField = spec.valueField ?? spec.y;
  if (!xField || !valField) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      'focal-bubble requires "x" and "y" (or "valueField").',
      { field: !xField ? "x" : "valueField" },
    );
  }

  // Validate optional sidebarMetrics strictly
  let sidebarMetrics: SidebarMetric[] | undefined;
  if (spec.sidebarMetrics !== undefined) {
    if (!Array.isArray(spec.sidebarMetrics)) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        "sidebarMetrics must be an array.",
        { field: "sidebarMetrics" },
      );
    }
    if (spec.sidebarMetrics.length > 8) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `sidebarMetrics supports at most 8 items (got ${spec.sidebarMetrics.length}).`,
        { field: "sidebarMetrics" },
      );
    }
    sidebarMetrics = [];
    for (let i = 0; i < spec.sidebarMetrics.length; i++) {
      const m = spec.sidebarMetrics[i];
      if (
        !m ||
        typeof m.label !== "string" ||
        m.label.trim().length === 0 ||
        typeof m.value !== "number" ||
        !Number.isFinite(m.value) ||
        m.value < 0
      ) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid sidebarMetrics entry at index ${i}: expected non-empty label and finite value >= 0.`,
          { field: "sidebarMetrics", rowIndex: i },
        );
      }
      const parsed = parseStrictNumber(m.value);
      if (parsed === null || parsed < 0) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid sidebarMetrics value at index ${i}.`,
          { field: "sidebarMetrics", rowIndex: i },
        );
      }
      sidebarMetrics.push({ label: m.label.trim(), value: parsed });
    }
  }

  const aggMode = spec.aggregate ?? "none";
  const bucketMap = new Map<string, BubbleDatum>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const id = readStringCell(row, xField);
    if (!id) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing label "${xField}" at row ${i}.`,
        { field: xField, rowIndex: i },
      );
    }
    const val = readNumberCell(row, valField, i, { required: true, allowZero: false });
    const label = readStringCell(row, spec.label) ?? id;
    const group = spec.series ? (readStringCell(row, spec.series) ?? "Primary") : id;
    const existing = bucketMap.get(id);
    if (existing) {
      if (aggMode === "none") {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Duplicate bubble key "${id}". Set aggregate: "sum" or "mean" to combine duplicates.`,
          { field: xField, rowIndex: i },
        );
      }
      existing.value += val!;
      existing.count += 1;
    } else {
      bucketMap.set(id, { id, label, group, value: val!, count: 1 });
    }
  }

  const items: BubbleDatum[] = [];
  for (const item of bucketMap.values()) {
    if (aggMode === "mean" && item.count > 1) {
      item.value = item.value / item.count;
    }
    items.push(item);
  }

  if (items.length < 1 || items.length > 60) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `focal-bubble supports 1..60 bubbles (got ${items.length}).`,
      { field: "data" },
    );
  }

  // Build deterministic group color index
  const groupOrder: string[] = [];
  const groupIdxMap = new Map<string, number>();
  const groupTotals = new Map<string, number>();
  let grandTotal = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    grandTotal += it.value;
    groupTotals.set(it.group, (groupTotals.get(it.group) ?? 0) + it.value);
    if (!groupIdxMap.has(it.group)) {
      groupIdxMap.set(it.group, groupOrder.length);
      groupOrder.push(it.group);
    }
  }

  // Choose focal node
  let focalId = spec.focalId;
  if (focalId && !bucketMap.has(focalId)) {
    focalId = undefined;
  }

  const requestedW = ctx?.width ?? spec.width ?? 820;
  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 820,
    defaultHeight: 520,
    defaultPlate: "PLATE 01",
    sidebarWidth: requestedW >= 540 ? 212 : 0,
    leftGutterWidth: 12,
    bottomAxisHeight: 16,
    minPlotHeight: 280,
  });

  const { plotBox, sidebarBox } = frame.boxes;
  const cx = plotBox.x + plotBox.width / 2;
  const cy = plotBox.y + plotBox.height / 2;

  const packRes = packFocalBubbles(
    items.map((it) => ({
      id: it.id,
      value: it.value,
      label: it.label,
      group: it.group,
      isFocal: focalId ? it.id === focalId : false,
    })),
    {
      cx,
      cy,
      width: plotBox.width,
      height: plotBox.height,
      minPad: items.length > 25 ? 4 : 6,
      padding: 14,
      iterations: 60,
    },
  );

  const focalNode = packRes.nodes.find((n) => n.isFocal) ?? packRes.nodes[0]!;
  const focalDatum = bucketMap.get(focalNode.id)!;
  const valueFmt = spec.yAxis?.format ?? "auto";
  const formatVal = (v: number) =>
    formatValue(v, valueFmt, {
      prefix: spec.yAxis?.prefix,
      suffix: spec.yAxis?.suffix,
    });

  // Ensure focal group renders with index 0 spotlight on architect
  const isArchitect = theme.supportsHatch;
  const isRiso = theme.blendMode === "multiply";
  const idPrefix = frame.idPrefix;

  const bodyParts: string[] = [];
  let droppedLabels = 0;
  let truncatedTexts = 0;

  // Orbital reference rings & precision crosshairs behind cluster
  const maxOrbit = Math.min(plotBox.width, plotBox.height) * 0.46;
  const orbitRadii = [
    Math.min(maxOrbit * 0.98, focalNode.r + 28),
    Math.min(maxOrbit * 0.98, maxOrbit * 0.72),
    maxOrbit,
  ];
  for (let i = 0; i < orbitRadii.length; i++) {
    const rr = orbitRadii[i]!;
    if (rr <= focalNode.r + 4) continue;
    bodyParts.push(
      el("circle", {
        cx: fmtCoord(cx),
        cy: fmtCoord(cy),
        r: fmtCoord(rr),
        fill: "none",
        stroke: theme.rule,
        "stroke-width": i === 0 ? 1.05 : 0.75,
        "stroke-dasharray": i === 0 ? "4,3" : "2,4",
        opacity: theme.isDark ? 0.65 : 0.85,
        class: "pp-rule",
      }),
    );
  }
  bodyParts.push(
    el("line", {
      x1: fmtCoord(plotBox.x + 8),
      y1: fmtCoord(cy),
      x2: fmtCoord(plotBox.x + plotBox.width - 8),
      y2: fmtCoord(cy),
      stroke: theme.rule,
      "stroke-width": 0.6,
      opacity: 0.48,
      class: "pp-rule",
    }),
    el("line", {
      x1: fmtCoord(cx),
      y1: fmtCoord(plotBox.y + 8),
      x2: fmtCoord(cx),
      y2: fmtCoord(plotBox.y + plotBox.height - 8),
      stroke: theme.rule,
      "stroke-width": 0.6,
      opacity: 0.48,
      class: "pp-rule",
    }),
  );

  // Bubbles layer
  const bubbleEls: string[] = [];
  for (let i = 0; i < packRes.nodes.length; i++) {
    const nd = packRes.nodes[i]!;
    const datum = bucketMap.get(nd.id)!;
    const rawGroupIdx = groupIdxMap.get(datum.group) ?? 0;
    const fill = nd.isFocal
      ? isArchitect
        ? theme.accent
        : theme.palette[rawGroupIdx % theme.palette.length]!
      : themeSeriesFill(theme, rawGroupIdx, idPrefix, false);
    const stroke = nd.isFocal
      ? theme.ink
      : isArchitect
        ? theme.ink
        : theme.paper;
    const share = grandTotal > 0 ? (nd.value / grandTotal) * 100 : 0;
    const tip = `${datum.label} · ${formatVal(nd.value)} (${fmtCoord(share)}%)`;
    const gAttrs: Record<string, string | number | undefined> = {
      "data-interactive": `node-${i}`,
      "data-group": `grp-${rawGroupIdx}`,
      "data-tip": tip,
      ...(isRiso ? risographOverprintAttrs() : {}),
    };

    const children: string[] = [];
    if (nd.isFocal) {
      // Double focus halo ring
      children.push(
        el("circle", {
          cx: fmtCoord(nd.x),
          cy: fmtCoord(nd.y),
          r: fmtCoord(nd.r + 8),
          fill: "none",
          stroke: theme.accent,
          "stroke-width": 1.4,
          "stroke-dasharray": "3,3",
          opacity: 0.85,
          class: "pp-accent-stroke",
        }),
        el("circle", {
          cx: fmtCoord(nd.x),
          cy: fmtCoord(nd.y),
          r: fmtCoord(nd.r),
          fill,
          stroke,
          "stroke-width": isArchitect ? 2 : 1.6,
          filter: theme.supportsGlow ? `url(#${idPrefix}-glow)` : undefined,
        }),
      );
      if (nd.r >= 24) {
        children.push(
          el("circle", {
            cx: fmtCoord(nd.x),
            cy: fmtCoord(nd.y),
            r: fmtCoord(nd.r - 6.5),
            fill: "none",
            stroke: theme.isDark ? theme.paper : "#FFFFFF",
            "stroke-width": 0.9,
            opacity: 0.42,
          }),
        );
      }

      const fg = contrastingTextColor(fill, theme);
      const valText = formatVal(nd.value);
      if (nd.r >= 52) {
        const labelFit = truncateText(datum.label, nd.r * 1.6, 11, {
          fontKind: theme.bodyFontKind,
          fontWeight: 600,
        });
        if (labelFit.truncated) truncatedTexts++;
        children.push(
          text("FOCAL CORE", {
            x: fmtCoord(nd.x),
            y: fmtCoord(nd.y - Math.max(23, nd.r * 0.4)),
            "text-anchor": "middle",
            "font-family": theme.fontMono,
            "font-size": 8.5,
            "font-weight": 700,
            "letter-spacing": "0.1em",
            fill: fg,
            opacity: 0.86,
          }),
          text(valText, {
            x: fmtCoord(nd.x),
            y: fmtCoord(nd.y + 1),
            "text-anchor": "middle",
            "font-family": theme.fontDisplay,
            "font-size": Math.min(26, Math.max(16, Math.round(nd.r * 0.32))),
            "font-weight": 700,
            fill: fg,
          }),
          text(labelFit.text, {
            x: fmtCoord(nd.x),
            y: fmtCoord(nd.y + Math.max(21, Math.min(26, nd.r * 0.38))),
            "text-anchor": "middle",
            "font-family": theme.fontBody,
            "font-size": 10.5,
            "font-weight": 600,
            fill: fg,
          }),
          text(`${fmtCoord(share)}% share`, {
            x: fmtCoord(nd.x),
            y: fmtCoord(nd.y + Math.max(35, Math.min(41, nd.r * 0.6))),
            "text-anchor": "middle",
            "font-family": theme.fontMono,
            "font-size": 9,
            fill: fg,
            opacity: 0.86,
          }),
        );
      } else if (nd.r >= 24) {
        const labelFit = truncateText(datum.label, nd.r * 1.55, 9.5, {
          fontKind: theme.bodyFontKind,
          fontWeight: 700,
        });
        if (labelFit.truncated) truncatedTexts++;
        children.push(
          text(valText, {
            x: fmtCoord(nd.x),
            y: fmtCoord(nd.y + 1),
            "text-anchor": "middle",
            "font-family": theme.fontMono,
            "font-size": 11,
            "font-weight": 700,
            fill: fg,
          }),
          text(labelFit.text, {
            x: fmtCoord(nd.x),
            y: fmtCoord(nd.y + 13),
            "text-anchor": "middle",
            "font-family": theme.fontBody,
            "font-size": 8.5,
            fill: fg,
          }),
        );
      } else {
        children.push(
          text(valText, {
            x: fmtCoord(nd.x),
            y: fmtCoord(nd.y + 3.5),
            "text-anchor": "middle",
            "font-family": theme.fontMono,
            "font-size": 8.5,
            "font-weight": 700,
            fill: fg,
          }),
        );
      }
    } else {
      children.push(
        el("circle", {
          cx: fmtCoord(nd.x),
          cy: fmtCoord(nd.y),
          r: fmtCoord(nd.r),
          fill,
          "fill-opacity": isArchitect ? 1 : theme.isDark ? 0.86 : 0.9,
          stroke,
          "stroke-width": isArchitect ? 1.2 : 1.3,
        }),
      );
      const isPattern = fill.startsWith("url(");
      const fg = isPattern ? theme.ink : contrastingTextColor(fill, theme);
      const halo = isPattern ? haloAttrs(theme, 2.8) : {};
      const valText = formatVal(nd.value);

      if (nd.r >= 32) {
        const fit = truncateText(datum.label, nd.r * 1.62, nd.r >= 44 ? 10.5 : 9.2, {
          fontKind: theme.bodyFontKind,
          fontWeight: 700,
        });
        if (fit.truncated) truncatedTexts++;
        children.push(
          text(fit.text, {
            x: fmtCoord(nd.x),
            y: fmtCoord(nd.y - 3),
            "text-anchor": "middle",
            "font-family": theme.fontBody,
            "font-size": nd.r >= 44 ? 10.5 : 9.2,
            "font-weight": 700,
            fill: fg,
            ...halo,
          }),
          text(valText, {
            x: fmtCoord(nd.x),
            y: fmtCoord(nd.y + 11),
            "text-anchor": "middle",
            "font-family": theme.fontMono,
            "font-size": nd.r >= 44 ? 10.5 : 9.2,
            "font-weight": 700,
            fill: fg,
            ...halo,
          }),
        );
      } else if (nd.r >= 20) {
        const w = measureText(valText, 8.5, { fontKind: "mono", fontWeight: 700 });
        if (w <= nd.r * 1.75) {
          children.push(
            text(valText, {
              x: fmtCoord(nd.x),
              y: fmtCoord(nd.y + 3),
              "text-anchor": "middle",
              "font-family": theme.fontMono,
              "font-size": 8.5,
              "font-weight": 700,
              fill: fg,
              ...halo,
            }),
          );
        } else {
          droppedLabels++;
        }
      } else {
        droppedLabels++;
      }
    }

    bubbleEls.push(el("g", gAttrs, children));
  }

  bodyParts.push(
    el("g", isRiso ? risographContainerAttrs() : undefined, bubbleEls),
  );

  // Right editorial anatomy sidebar
  if (sidebarBox.width > 0) {
    const sx = sidebarBox.x;
    const sy = sidebarBox.y;
    const sw = sidebarBox.width;
    const focalShare = grandTotal > 0 ? (focalNode.value / grandTotal) * 100 : 0;

    // Vertical divider rule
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
    );

    // Curved leader from focal halo edge to sidebar header
    const anchorX = focalNode.x + Math.cos(-0.42) * (focalNode.r + 8);
    const anchorY = focalNode.y + Math.sin(-0.42) * (focalNode.r + 8);
    const targetX = sx - 12;
    const targetY = sy + 20;
    const midX = anchorX + (targetX - anchorX) * 0.5;
    bodyParts.push(
      el("path", {
        d: `M${fmtCoord(anchorX)} ${fmtCoord(anchorY)} C${fmtCoord(midX)} ${fmtCoord(anchorY - 26)}, ${fmtCoord(midX)} ${fmtCoord(targetY)}, ${fmtCoord(targetX)} ${fmtCoord(targetY)}`,
        fill: "none",
        stroke: theme.accent,
        "stroke-width": 1.15,
        class: "pp-accent-stroke",
      }),
      el("circle", {
        cx: fmtCoord(anchorX),
        cy: fmtCoord(anchorY),
        r: 2.8,
        fill: theme.accent,
        class: "pp-accent",
      }),
    );

    const focalTitleFit = truncateText(focalDatum.label, sw, 14, {
      fontKind: theme.displayFontKind,
      fontWeight: 700,
    });
    if (focalTitleFit.truncated) truncatedTexts++;

    bodyParts.push(
      text("FOCAL BREAKDOWN", {
        x: fmtCoord(sx),
        y: fmtCoord(sy + 14),
        "font-family": theme.fontMono,
        "font-size": 9.5,
        "font-weight": 700,
        "letter-spacing": "0.1em",
        fill: theme.accent,
        class: "pp-accent",
      }),
      text(focalTitleFit.text, {
        x: fmtCoord(sx),
        y: fmtCoord(sy + 35),
        "font-family": theme.fontDisplay,
        "font-size": 14,
        "font-weight": 700,
        fill: theme.ink,
        class: "pp-ink",
      }),
      text(`${formatVal(focalNode.value)} · ${fmtCoord(focalShare)}% of total`, {
        x: fmtCoord(sx),
        y: fmtCoord(sy + 52),
        "font-family": theme.fontMono,
        "font-size": 10,
        fill: theme.secondary,
        class: "pp-secondary",
      }),
    );

    // Breakdown bars: prefer explicit sidebarMetrics, else top groups
    const bars: SidebarMetric[] =
      sidebarMetrics && sidebarMetrics.length > 0
        ? sidebarMetrics
        : groupOrder
            .map((g) => ({ label: displaySeriesLabel(spec, g), value: groupTotals.get(g) ?? 0 }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 5);
    const barTotal = bars.reduce((acc, b) => acc + b.value, 0) || 1;
    let maxBarVal = 0;
    for (let i = 0; i < bars.length; i++) {
      if (bars[i]!.value > maxBarVal) maxBarVal = bars[i]!.value;
    }
    maxBarVal = Math.max(maxBarVal, 1e-9);

    const mixHeaderY = sy + 76;
    const areaLegendReserve = 82;
    const availMixH = Math.max(60, sidebarBox.height - (mixHeaderY - sy) - areaLegendReserve);
    const barStep = Math.min(30, Math.max(20, availMixH / Math.max(1, bars.length)));

    bodyParts.push(
      text(sidebarMetrics ? "SUB-CLUSTER MIX" : "GROUP SHARE", {
        x: fmtCoord(sx),
        y: fmtCoord(mixHeaderY),
        "font-family": theme.fontMono,
        "font-size": 9,
        "letter-spacing": "0.08em",
        fill: theme.muted,
        class: "pp-muted",
      }),
    );

    for (let i = 0; i < bars.length; i++) {
      const b = bars[i]!;
      const by = mixHeaderY + 18 + i * barStep;
      const pct = (b.value / barTotal) * 100;
      const bw = Math.max(2, (b.value / maxBarVal) * sw);
      const fill = i === 0 ? theme.accent : themeSeriesFill(theme, i, idPrefix, false);
      const lblFit = truncateText(b.label, sw - 46, 10, { fontKind: theme.bodyFontKind });
      if (lblFit.truncated) truncatedTexts++;
      bodyParts.push(
        el(
          "g",
          {
            "data-interactive": `mix-${i}`,
            "data-group": `mix-${i}`,
            "data-tip": `${b.label}: ${formatVal(b.value)} (${fmtCoord(pct)}%)`,
          },
          [
            text(lblFit.text, {
              x: fmtCoord(sx),
              y: fmtCoord(by),
              "font-family": theme.fontBody,
              "font-size": 10,
              fill: theme.ink,
              class: "pp-ink",
            }),
            text(`${fmtCoord(pct)}%`, {
              x: fmtCoord(sx + sw),
              y: fmtCoord(by),
              "text-anchor": "end",
              "font-family": theme.fontMono,
              "font-size": 9.5,
              "font-weight": 700,
              fill: theme.ink,
              class: "pp-ink",
            }),
            el("rect", {
              x: fmtCoord(sx),
              y: fmtCoord(by + 5),
              width: fmtCoord(sw),
              height: 4.5,
              rx: 2,
              fill: theme.rule,
              opacity: 0.45,
            }),
            el("rect", {
              x: fmtCoord(sx),
              y: fmtCoord(by + 5),
              width: fmtCoord(bw),
              height: 4.5,
              rx: 2,
              fill,
            }),
          ],
        ),
      );
    }

    // Nested sqrt(value) area scale legend at bottom of sidebar
    const maxVal = Math.max(...items.map((it) => it.value), 1e-9);
    const legBaseY = sy + sidebarBox.height - 12;
    const legR1 = Math.min(22, Math.max(14, focalNode.r * 0.34));
    const legR2 = legR1 * Math.sqrt(0.4);
    const legR3 = legR1 * Math.sqrt(0.1);
    const legCx = sx + legR1 + 2;

    bodyParts.push(
      text("AREA SCALE (√VALUE)", {
        x: fmtCoord(sx),
        y: fmtCoord(legBaseY - legR1 * 2 - 12),
        "font-family": theme.fontMono,
        "font-size": 8.8,
        "letter-spacing": "0.08em",
        fill: theme.muted,
        class: "pp-muted",
      }),
      el("circle", {
        cx: fmtCoord(legCx),
        cy: fmtCoord(legBaseY - legR1),
        r: fmtCoord(legR1),
        fill: "none",
        stroke: theme.secondary,
        "stroke-width": 0.9,
      }),
      el("circle", {
        cx: fmtCoord(legCx),
        cy: fmtCoord(legBaseY - legR2),
        r: fmtCoord(legR2),
        fill: "none",
        stroke: theme.secondary,
        "stroke-width": 0.9,
      }),
      el("circle", {
        cx: fmtCoord(legCx),
        cy: fmtCoord(legBaseY - legR3),
        r: fmtCoord(legR3),
        fill: "none",
        stroke: theme.secondary,
        "stroke-width": 0.9,
      }),
      text(`${formatVal(maxVal)} · ${formatVal(maxVal * 0.4)}`, {
        x: fmtCoord(sx + legR1 * 2 + 12),
        y: fmtCoord(legBaseY - legR1 + 2),
        "font-family": theme.fontMono,
        "font-size": 9,
        fill: theme.secondary,
        class: "pp-secondary",
      }),
      text(`· ${formatVal(maxVal * 0.1)} (area ∝ val)`, {
        x: fmtCoord(sx + legR1 * 2 + 12),
        y: fmtCoord(legBaseY - legR1 + 16),
        "font-family": theme.fontBody,
        "font-size": 8.8,
        fill: theme.muted,
        class: "pp-muted",
      }),
    );
  }

  return finalizeSvg(
    spec,
    frame,
    [],
    bodyParts.join(compact ? "" : "\n"),
    {
      seriesCount: groupOrder.length,
      pointCount: items.length,
      rowCount: rows.length,
      droppedLabels,
      demotedLegend: false,
      layoutPasses: 1,
      truncatedTexts,
      notes:
        packRes.overlaps > 0
          ? [`Warning: ${packRes.overlaps} bubble overlap(s) remained after radius scaling.`]
          : undefined,
    },
    compact,
  );
}
