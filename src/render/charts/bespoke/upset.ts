import type { ChartSpec, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { computeNiceScale } from "../../../utils/nice-scale.js";
import {
  fmtCoord,
  formatValue,
  parseBooleanFlag,
} from "../../../utils/number-format.js";
import { measureText, truncateText } from "../../../utils/text-metrics.js";
import { el, text } from "../../svg-builder.js";
import {
  buildFrame,
  displaySeriesLabel,
  finalizeSvg,
  readCell,
  readNumberCell,
  readStringCell,
  requireRows,
  themeSeriesFill,
  type BespokeRenderContext,
} from "./shared.js";

interface ComboEntry {
  key: string;
  mask: boolean[];
  count: number;
  activeCount: number;
}

export function renderUpset(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): RenderResult {
  const rows = requireRows(spec);
  const maxIntersections = Math.max(
    2,
    Math.min(20, Math.round(spec.maxIntersections ?? 12)),
  );

  let setNames: string[] = [];
  const comboCounts = new Map<string, number>();
  const setTotals = new Map<string, number>();
  let totalItems = 0;

  if (Array.isArray(spec.sets) && spec.sets.length > 0) {
    // Raw binary/truthy set membership columns mode
    if (spec.sets.length < 2 || spec.sets.length > 10) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `upset requires 2..10 sets (got ${spec.sets.length}).`,
        { field: "sets" },
      );
    }
    const seenSets = new Set<string>();
    for (let s = 0; s < spec.sets.length; s++) {
      const name = spec.sets[s]!;
      if (seenSets.has(name)) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `upset sets must be unique; duplicate set "${name}".`,
          { field: "sets" },
        );
      }
      seenSets.add(name);
    }
    setNames = [...spec.sets];
    for (let s = 0; s < setNames.length; s++) {
      setTotals.set(setNames[s]!, 0);
    }

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const bits: string[] = [];
      let anyOn = false;
      for (let s = 0; s < setNames.length; s++) {
        const col = setNames[s]!;
        const raw = readCell(row, col);
        const flag = parseBooleanFlag(raw);
        if (flag === null) {
          throw new PressPlotError(
            "VALIDATION_ERROR",
            `Invalid boolean flag "${String(raw)}" in set column "${col}" at row ${i}. Allowed: true, false, 1, 0, "true", "false", "1", "0".`,
            { field: col, rowIndex: i },
          );
        }
        if (flag) {
          bits.push("1");
          setTotals.set(col, (setTotals.get(col) ?? 0) + 1);
          anyOn = true;
        } else {
          bits.push("0");
        }
      }
      if (!anyOn) continue; // omit empty intersections
      const key = bits.join("");
      comboCounts.set(key, (comboCounts.get(key) ?? 0) + 1);
      totalItems++;
    }
  } else {
    // Pre-aggregated mode: x = "A&B", y = count >= 0
    const xField = spec.x;
    const valField = spec.valueField ?? spec.y;
    if (!xField || !valField) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        'upset requires either "sets" (2..10 boolean columns) or "x" (e.g. "A&B") + "y".',
        { field: !xField ? "sets" : "y" },
      );
    }

    const parsedCombos: Array<{ members: string[]; count: number }> = [];
    const discovered = new Set<string>();

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rawCombo = readStringCell(row, xField);
      if (!rawCombo) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Missing set combination string "${xField}" at row ${i}.`,
          { field: xField, rowIndex: i },
        );
      }
      const count = readNumberCell(row, valField, i, {
        required: true,
        allowNegative: false,
      })!;
      if (count <= 0) continue; // omit empty intersections
      const members = rawCombo
        .split("&")
        .map((m) => m.trim())
        .filter((m) => m.length > 0);
      if (members.length === 0) continue;
      for (let j = 0; j < members.length; j++) discovered.add(members[j]!);
      parsedCombos.push({ members, count });
    }

    setNames = [...discovered];
    if (setNames.length < 2 || setNames.length > 10) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `upset requires 2..10 unique sets (got ${setNames.length}).`,
        { field: "x" },
      );
    }
    const setIdx = new Map<string, number>();
    for (let s = 0; s < setNames.length; s++) {
      setIdx.set(setNames[s]!, s);
      setTotals.set(setNames[s]!, 0);
    }

    for (let i = 0; i < parsedCombos.length; i++) {
      const pc = parsedCombos[i]!;
      const bits = new Array<string>(setNames.length).fill("0");
      for (let j = 0; j < pc.members.length; j++) {
        const m = pc.members[j]!;
        const idx = setIdx.get(m)!;
        if (bits[idx] === "0") {
          bits[idx] = "1";
          setTotals.set(m, (setTotals.get(m) ?? 0) + pc.count);
        }
      }
      const key = bits.join("");
      comboCounts.set(key, (comboCounts.get(key) ?? 0) + pc.count);
      totalItems += pc.count;
    }
  }

  if (comboCounts.size === 0) {
    throw new PressPlotError(
      "EMPTY_DATA",
      "upset has no non-empty intersections to render.",
      { field: "data" },
    );
  }

  // Sort sets descending by total cardinality (alpha tie-break)
  setNames.sort((a, b) => {
    const ta = setTotals.get(a) ?? 0;
    const tb = setTotals.get(b) ?? 0;
    if (tb !== ta) return tb - ta;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  // Remap bit strings to sorted set order
  const originalSets = Array.isArray(spec.sets) && spec.sets.length > 0 ? spec.sets : [...setTotals.keys()];
  const origIdxMap = new Map<string, number>();
  for (let i = 0; i < originalSets.length; i++) {
    origIdxMap.set(originalSets[i]!, i);
  }
  const combos: ComboEntry[] = [];
  for (const [rawKey, count] of comboCounts.entries()) {
    const mask: boolean[] = [];
    let activeCount = 0;
    for (let s = 0; s < setNames.length; s++) {
      const origPos = origIdxMap.get(setNames[s]!) ?? s;
      const on = rawKey.charAt(origPos) === "1";
      mask.push(on);
      if (on) activeCount++;
    }
    combos.push({
      key: mask.map((b) => (b ? "1" : "0")).join(""),
      mask,
      count,
      activeCount,
    });
  }

  combos.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
  const topCombos = combos.slice(0, maxIntersections);

  const maxSetNameW = Math.min(
    115,
    Math.max(
      68,
      ...setNames.map((s) =>
        measureText(displaySeriesLabel(spec, s), 10.6, {
          fontKind: "sans",
          fontWeight: 600,
        }),
      ),
    ),
  );
  const setBarMaxW = 92;
  const leftZoneW = setBarMaxW + maxSetNameW + 44;

  const { frame, theme, compact } = buildFrame(spec, ctx, {
    defaultWidth: 820,
    defaultHeight: Math.max(460, Math.min(640, 350 + setNames.length * 32)),
    defaultPlate: "05-UPS",
    leftGutterWidth: leftZoneW,
    rightGutterWidth: 16,
    bottomAxisHeight: 16,
    minPlotHeight: 280,
  });

  const { plotBox } = frame.boxes;
  const idPrefix = frame.idPrefix;
  const isArchitect = theme.supportsHatch;

  // 3 strictly synchronized zones
  const xLeft = plotBox.x;
  const xRight = plotBox.x + plotBox.width;
  const matrixH = Math.min(plotBox.height * 0.44, Math.max(96, setNames.length * 32));
  const zoneGap = 28;
  const matBot = plotBox.y + plotBox.height - 6;
  const matTop = matBot - matrixH;
  const barBot = matTop - zoneGap;
  const barTop = plotBox.y + 18;
  const barH = Math.max(72, barBot - barTop);

  const colW = (xRight - xLeft) / topCombos.length;
  const rowStep = matrixH / setNames.length;
  const maxComboCount = Math.max(...topCombos.map((c) => c.count), 1);
  const maxSetTotal = Math.max(...setNames.map((s) => setTotals.get(s) ?? 0), 1);

  const yScale = computeNiceScale(0, maxComboCount * 1.08, {
    tickCount: 4,
    includeZero: true,
  });
  const bodyParts: string[] = [];
  let truncatedTexts = 0;

  const formatInt = (v: number) => formatValue(v, spec.yAxis?.format ?? "integer");

  // Zone 1: Top intersection bar chart axis & horizontal gridlines
  for (let i = 0; i < yScale.ticks.length; i++) {
    const tk = yScale.ticks[i]!;
    if (tk < 0 || tk > yScale.max + 1e-6) continue;
    const yy = barBot - (tk / Math.max(yScale.max, 1e-9)) * barH;
    bodyParts.push(
      el("line", {
        x1: fmtCoord(xLeft),
        y1: fmtCoord(yy),
        x2: fmtCoord(xRight),
        y2: fmtCoord(yy),
        stroke: theme.rule,
        "stroke-width": tk === 0 ? 1.1 : 0.7,
        class: "pp-rule",
      }),
      text(formatInt(tk), {
        x: fmtCoord(xLeft - 8),
        y: fmtCoord(yy + 3.2),
        "text-anchor": "end",
        "font-family": theme.fontMono,
        "font-size": 9,
        fill: theme.muted,
        class: "pp-muted",
      }),
    );
  }
  const axisTitleX = xLeft - 38;
  const axisTitleY = (barTop + barBot) / 2;
  bodyParts.push(
    text("INTERSECTION SIZE", {
      x: fmtCoord(axisTitleX),
      y: fmtCoord(axisTitleY),
      "text-anchor": "middle",
      transform: `rotate(-90 ${fmtCoord(axisTitleX)} ${fmtCoord(axisTitleY)})`,
      "font-family": theme.fontMono,
      "font-size": 8.6,
      "letter-spacing": "0.08em",
      fill: theme.muted,
      class: "pp-muted",
    }),
  );

  // Zone 3: Left horizontal set-size bars + alternating matrix row bands
  const setBarRight = xLeft - maxSetNameW - 18;
  bodyParts.push(
    text("SET TOTAL", {
      x: fmtCoord(setBarRight),
      y: fmtCoord(matTop - 10),
      "text-anchor": "end",
      "font-family": theme.fontMono,
      "font-size": 8.8,
      "letter-spacing": "0.06em",
      fill: theme.muted,
      class: "pp-muted",
    }),
  );

  const secondaryFill = themeSeriesFill(theme, 1, idPrefix, false);
  for (let si = 0; si < setNames.length; si++) {
    const sName = setNames[si]!;
    const sLabel = displaySeriesLabel(spec, sName);
    const sTotal = setTotals.get(sName) ?? 0;
    const cy = matTop + si * rowStep + rowStep / 2;

    if (si % 2 === 0) {
      bodyParts.push(
        el("rect", {
          x: fmtCoord(xLeft - 4),
          y: fmtCoord(cy - rowStep / 2 + 1.5),
          width: fmtCoord(xRight - xLeft + 8),
          height: fmtCoord(Math.max(4, rowStep - 3)),
          rx: 2.5,
          fill: theme.rule,
          opacity: theme.isDark ? 0.24 : 0.3,
        }),
      );
    }

    const bw = Math.max(2, (sTotal / maxSetTotal) * setBarMaxW);
    const lblFit = truncateText(sLabel, maxSetNameW, 10.6, {
      fontKind: theme.bodyFontKind,
      fontWeight: 600,
    });
    if (lblFit.truncated) truncatedTexts++;

    bodyParts.push(
      el(
        "g",
        {
          "data-interactive": `set-${si}`,
          "data-group": `set-${si}`,
          "data-tip": `${sLabel}: total ${formatInt(sTotal)}`,
        },
        [
          el("rect", {
            x: fmtCoord(setBarRight - bw),
            y: fmtCoord(cy - 6),
            width: fmtCoord(bw),
            height: 12,
            rx: 2,
            fill: secondaryFill,
            "fill-opacity": isArchitect ? 1 : 0.85,
            stroke: isArchitect ? theme.ink : undefined,
            "stroke-width": isArchitect ? 0.6 : undefined,
          }),
          text(formatInt(sTotal), {
            x: fmtCoord(setBarRight - bw - 6),
            y: fmtCoord(cy + 3.4),
            "text-anchor": "end",
            "font-family": theme.fontMono,
            "font-size": 9,
            fill: theme.muted,
            class: "pp-muted",
          }),
          text(lblFit.text, {
            x: fmtCoord(xLeft - 10),
            y: fmtCoord(cy + 3.4),
            "text-anchor": "end",
            "font-family": theme.fontBody,
            "font-size": 10.6,
            "font-weight": 600,
            fill: theme.ink,
            class: "pp-ink",
          }),
        ],
      ),
    );
  }

  // Zone 1 & 2 synchronized: intersection bars + vertical spine + membership dots
  for (let ci = 0; ci < topCombos.length; ci++) {
    const cb = topCombos[ci]!;
    const cx = xLeft + ci * colW + colW / 2;
    const bh = Math.max(2, (cb.count / Math.max(yScale.max, 1e-9)) * barH);
    const bw = Math.min(30, Math.max(10, colW * 0.56));
    const isSpot = ci === 0;
    const col = isSpot ? theme.accent : secondaryFill;
    const strokeCol = isSpot ? theme.accent : theme.ink;
    const activeNames = setNames
      .filter((_, si) => cb.mask[si])
      .map((s) => displaySeriesLabel(spec, s))
      .join(" ∩ ");
    const tip = `${activeNames}: ${formatInt(cb.count)}`;

    const children: string[] = [
      el("rect", {
        x: fmtCoord(cx - bw / 2),
        y: fmtCoord(barBot - bh),
        width: fmtCoord(bw),
        height: fmtCoord(bh),
        rx: 2,
        fill: col,
        "fill-opacity": isArchitect ? 1 : isSpot ? 0.96 : 0.8,
        stroke: isArchitect ? theme.ink : undefined,
        "stroke-width": isArchitect ? 0.8 : undefined,
        filter:
          theme.supportsGlow && isSpot
            ? `url(#${idPrefix}-glow)`
            : undefined,
      }),
      text(formatInt(cb.count), {
        x: fmtCoord(cx),
        y: fmtCoord(barBot - bh - 5),
        "text-anchor": "middle",
        "font-family": theme.fontMono,
        "font-size": 9.8,
        "font-weight": 700,
        fill: isSpot ? theme.accent : theme.ink,
      }),
    ];

    const activeIndices: number[] = [];
    for (let si = 0; si < setNames.length; si++) {
      if (cb.mask[si]) activeIndices.push(si);
    }
    if (activeIndices.length >= 2) {
      const yMin = matTop + activeIndices[0]! * rowStep + rowStep / 2;
      const yMax =
        matTop + activeIndices[activeIndices.length - 1]! * rowStep + rowStep / 2;
      children.push(
        el("line", {
          x1: fmtCoord(cx),
          y1: fmtCoord(yMin),
          x2: fmtCoord(cx),
          y2: fmtCoord(yMax),
          stroke: col.startsWith("url(") ? strokeCol : col,
          "stroke-width": 2.4,
        }),
      );
    }

    const dotR = Math.min(6, Math.max(3.6, Math.min(rowStep, colW) * 0.24));
    for (let si = 0; si < setNames.length; si++) {
      const on = cb.mask[si]!;
      const cy = matTop + si * rowStep + rowStep / 2;
      children.push(
        el("circle", {
          cx: fmtCoord(cx),
          cy: fmtCoord(cy),
          r: fmtCoord(on ? dotR : dotR * 0.72),
          fill: on
            ? col.startsWith("url(")
              ? strokeCol
              : col
            : theme.rule,
          opacity: on ? 1 : 0.45,
          stroke: on ? theme.paper : undefined,
          "stroke-width": on ? 1.1 : undefined,
        }),
      );
    }

    bodyParts.push(
      el(
        "g",
        {
          "data-interactive": `cb-${ci}`,
          "data-group": `cb-${ci}`,
          "data-tip": tip,
        },
        children,
      ),
    );
  }

  const notes: string[] = [];
  if (combos.length > maxIntersections) {
    notes.push(
      `Showing top ${maxIntersections} of ${combos.length} non-empty intersections (${totalItems} total items).`,
    );
  }

  return finalizeSvg(
    spec,
    frame,
    [],
    bodyParts.join(compact ? "" : "\n"),
    {
      seriesCount: setNames.length,
      pointCount: topCombos.length,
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
