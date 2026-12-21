import type {
  ChartSpec,
  LintFinding,
  LintReport,
  RenderTelemetry,
} from "../types/index.js";
import { parseStrictNumber } from "../utils/number-format.js";
import { detectTimeColumn } from "../utils/time.js";
import { visualTextLength } from "../utils/text-metrics.js";

const GENERIC_TITLE_RE =
  /^(chart|graph|plot|data|report|summary|overview|untitled|test|figure|diagram|图表|数据|统计|报告|标题)$/i;
const VS_TITLE_RE = /^[\w\s-]{1,24}\s+vs\.?\s+[\w\s-]{1,24}$/i;

export interface LintContext {
  decimatedRatio?: number;
}

function getString(v: unknown): string | null {
  if (typeof v === "string") {
    const t = v.trim();
    return t.length > 0 ? t : null;
  }
  if (typeof v === "number" && Number.isFinite(v)) {
    return String(v);
  }
  return null;
}

/**
 * Deterministic Anti-Slop Chart Linter implementing all v2 + v3 rules.
 * Scores specs `0..100` using `clamp(100 - 25*errors - 10*warnings - 3*infos, 0, 100)`.
 */
export function lintChart(
  spec: ChartSpec,
  telemetry?: RenderTelemetry,
  ctx?: LintContext,
): LintReport {
  const findings: LintFinding[] = [];
  const data = Array.isArray(spec.data) ? spec.data : [];

  // 1. truncated-bar-baseline (error)
  if (spec.type === "bar") {
    const min = spec.yAxis?.min;
    const truncatedMin = typeof min === "number" && Number.isFinite(min) && min > 0;
    const disabledZero = spec.yAxis?.includeZero === false;
    if (disabledZero || truncatedMin) {
      findings.push({
        ruleId: "truncated-bar-baseline",
        severity: "error",
        field: truncatedMin ? "yAxis.min" : "yAxis.includeZero",
        message: "Bar chart uses a non-zero baseline, which exaggerates relative differences.",
        suggestion: "Set yAxis.includeZero to true and remove positive yAxis.min, or switch to dumbbell/line.",
      });
    }
  }

  // 2. slope-period-mismatch (error) & 4. slope-incomplete-series (warning)
  if (spec.type === "slope" && spec.x && spec.series) {
    const periods = new Set<string>();
    const seriesPeriods = new Map<string, Set<string>>();
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (!row) continue;
      const xVal = getString(row[spec.x]);
      const sVal = getString(row[spec.series]);
      if (xVal === null) continue;
      periods.add(xVal);
      if (sVal !== null) {
        let pSet = seriesPeriods.get(sVal);
        if (!pSet) {
          pSet = new Set<string>();
          seriesPeriods.set(sVal, pSet);
        }
        pSet.add(xVal);
      }
    }

    if (periods.size !== 2) {
      findings.push({
        ruleId: "slope-period-mismatch",
        severity: "error",
        field: "x",
        message: `Slope chart requires exactly 2 distinct periods, found ${periods.size}.`,
        suggestion: "Filter data to 2 periods for slope, or switch chart type to line/bump for 3+ periods.",
        meta: { periodCount: periods.size },
      });
    } else {
      const incomplete: string[] = [];
      for (const [sKey, pSet] of seriesPeriods.entries()) {
        if (pSet.size < 2) incomplete.push(sKey);
      }
      if (incomplete.length > 0) {
        findings.push({
          ruleId: "slope-incomplete-series",
          severity: "warning",
          field: "series",
          message: `${incomplete.length} series missing one of the two slope periods.`,
          suggestion: "Provide values for both periods or remove incomplete series.",
          meta: { incompleteCount: incomplete.length },
        });
      }
    }
  }

  // 3. spaghetti-overload (warning)
  if ((spec.type === "line" || spec.type === "area") && spec.series) {
    const seriesSet = new Set<string>();
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (!row) continue;
      const sVal = getString(row[spec.series]);
      if (sVal !== null) seriesSet.add(sVal);
    }
    const hasHighlight = Array.isArray(spec.highlight)
      ? spec.highlight.length > 0
      : Boolean(spec.highlight);
    if (seriesSet.size > 6 && !hasHighlight) {
      findings.push({
        ruleId: "spaghetti-overload",
        severity: "warning",
        field: "series",
        message: `${spec.type} chart has ${seriesSet.size} series without a highlight spotlight.`,
        suggestion: "Highlight 1-2 focal series via `highlight`, or switch to `sparkgrid`.",
        meta: { seriesCount: seriesSet.size },
      });
    }
  }

  // 5. missing-insight-headline (warning) with CJK 2x weighting
  const titleTrim = (spec.title ?? "").trim();
  const weightedLen = visualTextLength(titleTrim);
  if (
    weightedLen < 4 ||
    GENERIC_TITLE_RE.test(titleTrim) ||
    VS_TITLE_RE.test(titleTrim)
  ) {
    findings.push({
      ruleId: "missing-insight-headline",
      severity: "warning",
      field: "title",
      message: titleTrim.length === 0
        ? "Chart is missing an insight-led headline."
        : `Title "${titleTrim}" is too generic or short to convey a takeaway.`,
      suggestion: "Write a concise headline stating the key pattern or conclusion.",
    });
  }

  // 6. label-crowding (warning)
  const decimated = ctx?.decimatedRatio ?? 0;
  if (telemetry?.demotedLegend === true || decimated > 0.7) {
    findings.push({
      ruleId: "label-crowding",
      severity: "warning",
      message:
        telemetry?.demotedLegend === true
          ? "Direct endpoint labels overflowed vertical space and were demoted to a top legend."
          : `More than 70% (${Math.round(decimated * 100)}%) of categorical X ticks were decimated.`,
      suggestion: "Use horizontal orientation, increase chart dimensions, or reduce categories.",
    });
  }

  // 7. waterfall-balance-mismatch (warning)
  if (spec.type === "waterfall" && spec.y && spec.stepType) {
    let running = 0;
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (!row) continue;
      const role = (getString(row[spec.stepType]) ?? "delta").toLowerCase();
      const val = parseStrictNumber(row[spec.y]);
      if (role === "start" || role === "initial") {
        if (val !== null) running = val;
      } else if (role === "delta") {
        if (val !== null) running += val;
      } else if (role === "total" || role === "subtotal") {
        if (val !== null && Math.abs(val - running) > 1e-6) {
          findings.push({
            ruleId: "waterfall-balance-mismatch",
            severity: "warning",
            field: spec.y,
            rowIndex: i,
            message: `Explicit ${role} value (${val}) deviates from cumulative sum (${running}).`,
            suggestion: "Fix the total value or omit `y` so the engine computes it automatically.",
            meta: { expected: running, actual: val },
          });
        }
      }
    }
  }

  // 8. unsorted-categorical-bar (info) - uses pure-UTC time.ts to exclude temporal axes
  if ((spec.type === "bar" || spec.type === "dumbbell") && spec.x) {
    const sortMode = spec.sort ?? "desc";
    const hasExplicitOrder = (spec.xAxis?.order?.length ?? 0) > 0;
    if (sortMode === "none" && !hasExplicitOrder) {
      const xValues: unknown[] = [];
      const cats = new Set<string>();
      for (let i = 0; i < data.length; i++) {
        const row = data[i];
        if (!row) continue;
        const raw = row[spec.x];
        xValues.push(raw);
        const s = getString(raw);
        if (s !== null) cats.add(s);
      }
      const timeInfo =
        spec.xAxis?.type === "time"
          ? { isTime: true }
          : spec.xAxis?.type === "category"
            ? { isTime: false }
            : detectTimeColumn(xValues);
      if (!timeInfo.isTime && cats.size > 4) {
        findings.push({
          ruleId: "unsorted-categorical-bar",
          severity: "info",
          field: "sort",
          message: `Categorical ${spec.type} with ${cats.size} items is unsorted (sort: "none").`,
          suggestion: 'Set `sort: "desc"` (or provide explicit `xAxis.order`) for faster comparison.',
          meta: { categoryCount: cats.size },
        });
      }
    }
  }

  // 9. missing-units-or-source (info)
  const hasUnits = Boolean(
    spec.subtitle?.trim() ||
      (spec.yAxis?.format && spec.yAxis.format !== "auto") ||
      spec.yAxis?.prefix ||
      spec.yAxis?.suffix ||
      spec.yAxis?.label?.trim(),
  );
  const hasSource = Boolean(spec.source?.trim());
  if (!hasUnits || !hasSource) {
    const missing: string[] = [];
    if (!hasUnits) missing.push("units/subtitle");
    if (!hasSource) missing.push("source");
    findings.push({
      ruleId: "missing-units-or-source",
      severity: "info",
      message: `Chart is missing ${missing.join(" and ")}.`,
      suggestion: "Add measurement units (or subtitle) and cite a data source.",
    });
  }

  // 10. sparkgrid-scale-crush (info)
  if (spec.type === "sparkgrid" && spec.series && spec.y && spec.sharedScale !== false) {
    const maxBySeries = new Map<string, number>();
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (!row) continue;
      const sVal = getString(row[spec.series]);
      const yVal = parseStrictNumber(row[spec.y]);
      if (sVal === null || yVal === null) continue;
      const absY = Math.abs(yVal);
      const prev = maxBySeries.get(sVal);
      if (prev === undefined || absY > prev) {
        maxBySeries.set(sVal, absY);
      }
    }
    if (maxBySeries.size >= 2) {
      let maxOfMax = 0;
      let minOfMax = Infinity;
      for (const m of maxBySeries.values()) {
        if (m > maxOfMax) maxOfMax = m;
        if (m < minOfMax) minOfMax = m;
      }
      if (maxOfMax > 0 && maxOfMax / Math.max(minOfMax, 1e-9) > 20) {
        findings.push({
          ruleId: "sparkgrid-scale-crush",
          severity: "info",
          field: "sharedScale",
          message: "Sparkgrid series magnitudes differ by more than 20× on a shared Y scale.",
          suggestion: "Consider `sharedScale: false` so smaller series retain legible shape.",
        });
      }
    }
  }

  // 11. sankey-flow-imbalance (info)
  if (spec.type === "sankey" && spec.sourceField && spec.targetField) {
    const valField = spec.valueField ?? spec.y;
    if (valField) {
      const inflow = new Map<string, number>();
      const outflow = new Map<string, number>();
      for (let i = 0; i < data.length; i++) {
        const row = data[i];
        if (!row) continue;
        const src = getString(row[spec.sourceField]);
        const tgt = getString(row[spec.targetField]);
        const v = parseStrictNumber(row[valField]);
        if (src === null || tgt === null || v === null || v <= 0) continue;
        outflow.set(src, (outflow.get(src) ?? 0) + v);
        inflow.set(tgt, (inflow.get(tgt) ?? 0) + v);
      }
      let imbalanced = 0;
      for (const [node, inSum] of inflow.entries()) {
        const outSum = outflow.get(node);
        if (outSum === undefined) continue; // terminal sink
        if (Math.abs(inSum - outSum) > 1e-6) {
          imbalanced++;
        }
      }
      if (imbalanced > 0) {
        findings.push({
          ruleId: "sankey-flow-imbalance",
          severity: "info",
          message: `${imbalanced} internal Sankey node(s) have unequal inflow and outflow totals.`,
          suggestion: "Verify flow conservation or add an explicit loss/remainder branch.",
          meta: { imbalancedNodes: imbalanced },
        });
      }
    }
  }

  // 12. sunburst-deep-nesting (warning)
  if (spec.type === "sunburst") {
    const valField = spec.valueField ?? spec.y;
    let maxDepth = 0;
    let grandTotal = 0;
    const leafValues: number[] = [];

    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (!row) continue;
      let depth = 0;
      if (spec.levels && spec.levels.length > 0) {
        for (let k = 0; k < spec.levels.length; k++) {
          const seg = getString(row[spec.levels[k]!]);
          if (seg !== null) depth++;
        }
      } else if (spec.pathField) {
        const rawPath = getString(row[spec.pathField]);
        if (rawPath !== null) {
          depth = rawPath.split("/").filter((s) => s.trim().length > 0).length;
        }
      }
      if (depth > maxDepth) maxDepth = depth;
      const v = valField ? parseStrictNumber(row[valField]) : null;
      if (v !== null && v > 0) {
        grandTotal += v;
        leafValues.push(v);
      }
    }

    if (maxDepth >= 4 && grandTotal > 0) {
      let tiny = 0;
      for (let i = 0; i < leafValues.length; i++) {
        if (leafValues[i]! / grandTotal < 0.03) tiny++;
      }
      if (tiny > 0) {
        findings.push({
          ruleId: "sunburst-deep-nesting",
          severity: "warning",
          message: `Sunburst has ${maxDepth} rings with ${tiny} narrow slice(s) under 3% of total.`,
          suggestion: 'Group small tail nodes into "Other" or collapse depth to 3 rings.',
          meta: { maxDepth, tinySlices: tiny },
        });
      }
    }
  }

  // 13. chord-hairball (warning)
  if (spec.type === "chord" && spec.sourceField && spec.targetField) {
    const entities = new Set<string>();
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (!row) continue;
      const src = getString(row[spec.sourceField]);
      const tgt = getString(row[spec.targetField]);
      if (src !== null) entities.add(src);
      if (tgt !== null) entities.add(tgt);
    }
    const hasHighlight = Array.isArray(spec.highlight)
      ? spec.highlight.length > 0
      : Boolean(spec.highlight);
    if (entities.size > 10 && !hasHighlight) {
      findings.push({
        ruleId: "chord-hairball",
        severity: "warning",
        message: `Chord diagram has ${entities.size} entities without a spotlight highlight.`,
        suggestion: "Highlight 1-2 key entities or aggregate minor nodes to avoid a hairball.",
        meta: { entityCount: entities.size },
      });
    }
  }

  // 14. marimekko-tiny-tiles (info)
  if (spec.type === "marimekko" && spec.x && spec.series) {
    const valField = spec.valueField ?? spec.y;
    if (valField) {
      const colTotals = new Map<string, number>();
      const cells: Array<{ col: string; val: number }> = [];
      let grandTotal = 0;
      for (let i = 0; i < data.length; i++) {
        const row = data[i];
        if (!row) continue;
        const col = getString(row[spec.x]);
        const v = parseStrictNumber(row[valField]);
        if (col === null || v === null || v <= 0) continue;
        colTotals.set(col, (colTotals.get(col) ?? 0) + v);
        cells.push({ col, val: v });
        grandTotal += v;
      }
      if (cells.length > 0 && grandTotal > 0) {
        let tinyCount = 0;
        for (let i = 0; i < cells.length; i++) {
          const c = cells[i]!;
          const areaFrac = c.val / grandTotal;
          const colFrac = (colTotals.get(c.col) ?? 0) / grandTotal;
          const segFrac = c.val / Math.max(colTotals.get(c.col) ?? 1, 1e-9);
          if (areaFrac < 0.025 || colFrac < 0.06 || segFrac < 0.08) {
            tinyCount++;
          }
        }
        if (tinyCount / cells.length > 0.3) {
          findings.push({
            ruleId: "marimekko-tiny-tiles",
            severity: "info",
            message: `${Math.round((tinyCount / cells.length) * 100)}% of Marimekko tiles fall below the inline label threshold.`,
            suggestion: "Merge small segments or limit to top categories for readable mosaic labels.",
            meta: { tinyCount, totalTiles: cells.length },
          });
        }
      }
    }
  }

  // 15. upset-excess-sets (warning)
  if (spec.type === "upset") {
    let setCount = spec.sets?.length ?? 0;
    if (setCount === 0 && spec.x) {
      const derived = new Set<string>();
      for (let i = 0; i < data.length; i++) {
        const row = data[i];
        if (!row) continue;
        const combo = getString(row[spec.x]);
        if (!combo) continue;
        const parts = combo.split("&");
        for (let j = 0; j < parts.length; j++) {
          const p = parts[j]!.trim();
          if (p.length > 0) derived.add(p);
        }
      }
      setCount = derived.size;
    }
    if (setCount > 7) {
      findings.push({
        ruleId: "upset-excess-sets",
        severity: "warning",
        field: "sets",
        message: `UpSet plot defines ${setCount} sets, which can overcrowd the membership matrix.`,
        suggestion: "Focus on the top 5-7 sets or keep maxIntersections concise.",
        meta: { setCount },
      });
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  for (let i = 0; i < findings.length; i++) {
    const sev = findings[i]!.severity;
    if (sev === "error") errorCount++;
    else if (sev === "warning") warningCount++;
    else infoCount++;
  }

  const rawScore = 100 - 25 * errorCount - 10 * warningCount - 3 * infoCount;
  const score = Math.max(0, Math.min(100, rawScore));

  return {
    score,
    passed: errorCount === 0,
    errorCount,
    warningCount,
    infoCount,
    findings,
  };
}
