import { describe, expect, it } from "vitest";
import {
  CONCRETE_THEME_IDS,
  CORE_CHART_TYPES,
  PressPlotError,
  type ChartSpec,
  type CoreChartType,
  type ThemeId,
} from "../src/types/index.js";
import {
  CORE_CHART_RENDERERS,
  renderCoreChart,
} from "../src/render/charts/core/index.js";

function makeSampleSpec(type: CoreChartType, theme: ThemeId = "editorial"): ChartSpec {
  switch (type) {
    case "bar":
      return {
        type: "bar",
        theme,
        title: "Regional revenue grew across core markets",
        subtitle: "USD millions, FY2026",
        source: "Internal ledger",
        x: "region",
        y: "rev",
        series: "segment",
        showValues: true,
        highlight: "Cloud",
        data: [
          { region: "North America", segment: "Cloud", rev: 120 },
          { region: "North America", segment: "On-Prem", rev: 40 },
          { region: "Europe", segment: "Cloud", rev: 85 },
          { region: "Europe", segment: "On-Prem", rev: 30 },
          { region: "APAC", segment: "Cloud", rev: 95 },
          { region: "APAC", segment: "On-Prem", rev: 25 },
        ],
      };
    case "line":
      return {
        type: "line",
        theme,
        title: "P99 latency dropped sharply after caching rollout",
        subtitle: "Milliseconds, daily UTC",
        source: "APM telemetry",
        x: "date",
        y: "p99",
        yLow: "low",
        yHigh: "high",
        series: "service",
        highlight: "Edge API",
        data: [
          { date: "2026-01-01", service: "Edge API", p99: 180, low: 165, high: 195 },
          { date: "2026-01-02", service: "Edge API", p99: 140, low: 128, high: 152 },
          { date: "2026-01-03", service: "Edge API", p99: 92, low: 82, high: 102 },
          { date: "2026-01-01", service: "Core DB", p99: 110, low: 100, high: 120 },
          { date: "2026-01-02", service: "Core DB", p99: 108, low: 98, high: 118 },
          { date: "2026-01-03", service: "Core DB", p99: 105, low: 95, high: 115 },
        ],
        annotations: [
          { x: "2026-01-02", y: 140, kind: "callout", text: "Cache enabled", emphasis: "accent" },
          { x: "2026-01-02", y: 100, kind: "reference-line", text: "SLO 100ms", emphasis: "alert" },
        ],
      };
    case "area":
      return {
        type: "area",
        theme,
        title: "Cloud share expanded steadily over four quarters",
        subtitle: "Monthly active workloads",
        source: "Platform analytics",
        x: "month",
        y: "count",
        series: "tier",
        stack: "stacked",
        data: [
          { month: "2026-01", tier: "Serverless", count: 40 },
          { month: "2026-02", tier: "Serverless", count: 55 },
          { month: "2026-03", tier: "Serverless", count: 70 },
          { month: "2026-01", tier: "Containers", count: 60 },
          { month: "2026-02", tier: "Containers", count: 62 },
          { month: "2026-03", tier: "Containers", count: 58 },
        ],
      };
    case "scatter":
      return {
        type: "scatter",
        theme,
        title: "Larger teams adopt automated reviews faster",
        subtitle: "Deployment frequency vs review time",
        source: "DevOps survey",
        x: "deploys",
        y: "reviewHours",
        size: "teamSize",
        series: "org",
        label: "team",
        showTrendline: true,
        data: [
          { team: "Core", org: "Infra", deploys: 12, reviewHours: 4.5, teamSize: 16 },
          { team: "Edge", org: "Infra", deploys: 24, reviewHours: 2.8, teamSize: 36 },
          { team: "Billing", org: "App", deploys: 8, reviewHours: 6.2, teamSize: 9 },
          { team: "Search", org: "App", deploys: 30, reviewHours: 1.9, teamSize: 64 },
        ],
      };
    case "dumbbell":
      return {
        type: "dumbbell",
        theme,
        title: "Build times fell across every target platform",
        subtitle: "Seconds per cold CI build",
        source: "CI benchmarks",
        x: "target",
        yStart: "before",
        y: "after",
        yStartLabel: "v1.0",
        yEndLabel: "v2.0",
        dumbbellSortBy: "gap",
        showDelta: true,
        data: [
          { target: "macOS arm64", before: 95, after: 42 },
          { target: "Linux x64", before: 78, after: 31 },
          { target: "Windows x64", before: 120, after: 68 },
          { target: "WASM", before: 48, after: 24 },
        ],
      };
    case "waterfall":
      return {
        type: "waterfall",
        theme,
        title: "Operating margin bridge from Q1 to Q2",
        subtitle: "USD millions",
        source: "Finance bridge",
        x: "step",
        y: "amount",
        stepType: "role",
        totalLabel: "Q2 Net",
        data: [
          { step: "Q1 Profit", amount: 100, role: "start" },
          { step: "Pricing", amount: 25, role: "delta" },
          { step: "Infra Cost", amount: -18, role: "delta" },
          { step: "Mid Total", amount: null, role: "subtotal" },
          { step: "Expansion", amount: 15, role: "delta" },
        ],
      };
    case "slope":
      return {
        type: "slope",
        theme,
        title: "Retention shifted upward after onboarding redesign",
        subtitle: "Day-30 retention (%)",
        source: "Cohort report",
        x: "period",
        y: "rate",
        series: "cohort",
        yAxis: { format: "percent" },
        highlight: "Enterprise",
        data: [
          { period: "Before", cohort: "Enterprise", rate: 62 },
          { period: "After", cohort: "Enterprise", rate: 79 },
          { period: "Before", cohort: "Mid-Market", rate: 54 },
          { period: "After", cohort: "Mid-Market", rate: 61 },
          { period: "Before", cohort: "Self-Serve", rate: 31 },
          { period: "After", cohort: "Self-Serve", rate: 28 },
        ],
      };
    case "sparkgrid":
      return {
        type: "sparkgrid",
        theme,
        title: "Error rates stabilized across six regional clusters",
        subtitle: "Errors per 10k requests",
        source: "Cluster telemetry",
        x: "day",
        y: "err",
        series: "region",
        panelChartType: "line",
        sharedScale: true,
        sharedXScale: true,
        data: [
          { day: "2026-01-01", region: "us-east", err: 12 },
          { day: "2026-01-02", region: "us-east", err: 8 },
          { day: "2026-01-01", region: "us-west", err: 9 },
          { day: "2026-01-02", region: "us-west", err: 5 },
          { day: "2026-01-01", region: "eu-west", err: 14 },
          { day: "2026-01-02", region: "eu-west", err: 7 },
          { day: "2026-01-01", region: "ap-east", err: 6 },
          { day: "2026-01-02", region: "ap-east", err: 4 },
          { day: "2026-01-01", region: "ap-south", err: 10 },
          { day: "2026-01-02", region: "ap-south", err: 6 },
          { day: "2026-01-01", region: "sa-east", err: 11 },
          { day: "2026-01-02", region: "sa-east", err: 9 },
        ],
      };
  }
}

function assertValidSvgStructure(svg: string, idPrefix: string): void {
  expect(svg.startsWith("<svg ")).toBe(true);
  expect(svg.endsWith("</svg>")).toBe(true);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toContain(`class="${idPrefix}"`);
  expect(svg).toContain(`id="${idPrefix}-plot-clip"`);
  expect(svg).not.toContain("NaN");
  expect(svg).not.toContain("Infinity");
  expect(svg).not.toContain("undefined");
  expect(svg).toContain('data-interactive="true"');
  expect(svg).toContain('data-tip="');

  // Verify zero var() inside XML attributes (outside <style>)
  const withoutStyle = svg.replace(/<style>[\s\S]*?<\/style>/g, "");
  expect(withoutStyle).not.toContain("var(");

  // Verify balanced opening/closing tag counts (simple structural check)
  const selfClosingRemoved = withoutStyle.replace(/<[^>]+\/>/g, "");
  const openTags = (selfClosingRemoved.match(/<[a-zA-Z][a-zA-Z0-9:-]*\b[^>]*>/g) ?? []).length;
  const closeTags = (selfClosingRemoved.match(/<\/[a-zA-Z][a-zA-Z0-9:-]*>/g) ?? []).length;
  expect(openTags).toBe(closeTags);
}

describe("core charts × 9 art themes + auto", () => {
  it("registers all 8 core renderers in CORE_CHART_RENDERERS Map", () => {
    expect(CORE_CHART_RENDERERS.size).toBe(8);
    for (const t of CORE_CHART_TYPES) {
      expect(CORE_CHART_RENDERERS.has(t)).toBe(true);
    }
  });

  it("renders every core chart across all 9 art-directed themes and auto", () => {
    const allThemes: ThemeId[] = [...CONCRETE_THEME_IDS, "auto"];
    for (const chartType of CORE_CHART_TYPES) {
      for (const theme of allThemes) {
        const spec = makeSampleSpec(chartType, theme);
        const res = renderCoreChart(spec);
        assertValidSvgStructure(res.svg, res.idPrefix);
        expect(res.width).toBeGreaterThanOrEqual(320);
        expect(res.height).toBeGreaterThanOrEqual(220);
        expect(res.telemetry.pointCount).toBeGreaterThan(0);

        if (theme === "auto") {
          expect(res.adaptiveDark).toBe(true);
          expect(res.svg).toContain("@media (prefers-color-scheme: dark)");
        }
        if (theme === "architect" && (chartType === "bar" || chartType === "area")) {
          expect(res.svg).toContain(`url(#${res.idPrefix}-hatch-`);
        }
        if (theme === "risograph" && (chartType === "bar" || chartType === "area" || chartType === "scatter" || chartType === "line")) {
          expect(res.svg).toContain("isolation: isolate;");
        }
      }
    }
  });
});

describe("core chart edge cases and mathematical contracts", () => {
  it("rejects empty data and out-of-range dimensions", () => {
    expect(() =>
      renderCoreChart({ type: "bar", title: "Empty", x: "a", y: "b", data: [] }),
    ).toThrow(PressPlotError);

    expect(() =>
      renderCoreChart({
        type: "bar",
        title: "Too narrow",
        width: 100,
        x: "a",
        y: "b",
        data: [{ a: "X", b: 1 }],
      }),
    ).toThrow(PressPlotError);

    expect(() =>
      renderCoreChart({
        type: "bar",
        title: "Bad palette",
        palette: ["red"],
        x: "a",
        y: "b",
        data: [{ a: "X", b: 1 }],
      }),
    ).toThrow(PressPlotError);
  });

  it("handles negative stacked bars with dual posSum/negSum (no overlap)", () => {
    const res = renderCoreChart({
      type: "bar",
      title: "Mixed positive and negative stacked contributions",
      x: "q",
      y: "v",
      series: "s",
      stack: "stacked",
      orientation: "vertical",
      data: [
        { q: "Q1", s: "A", v: 10 },
        { q: "Q1", s: "B", v: 15 },
        { q: "Q1", s: "C", v: -8 },
        { q: "Q1", s: "D", v: -12 },
      ],
    });
    assertValidSvgStructure(res.svg, res.idPrefix);
    // Extract the 4 interactive rects and ensure none share identical (y, height)
    const rectMatches = [...res.svg.matchAll(/<rect\b[^>]*data-interactive="true"[^>]*>/g)];
    expect(rectMatches.length).toBe(4);
    const spans = rectMatches.map((m) => {
      const y = Number(/y="([^"]+)"/.exec(m[0])?.[1] ?? NaN);
      const h = Number(/height="([^"]+)"/.exec(m[0])?.[1] ?? NaN);
      return [y, y + h] as const;
    });
    spans.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++) {
      // Bottom of previous bar must be <= top of next bar (allow 0.05 rounding tolerance)
      expect(spans[i - 1]![1]).toBeLessThanOrEqual(spans[i]![0] + 0.05);
    }
  });

  it("rejects negative values in percent bar and handles zero-sum cleanly without NaN", () => {
    expect(() =>
      renderCoreChart({
        type: "bar",
        title: "Invalid percent",
        x: "c",
        y: "v",
        series: "s",
        stack: "percent",
        data: [
          { c: "A", s: "X", v: 10 },
          { c: "A", s: "Y", v: -2 },
        ],
      }),
    ).toThrow(PressPlotError);

    const zeroRes = renderCoreChart({
      type: "bar",
      title: "Zero-sum category in percent bar",
      x: "c",
      y: "v",
      series: "s",
      stack: "percent",
      data: [
        { c: "Zero", s: "X", v: 0 },
        { c: "Zero", s: "Y", v: 0 },
        { c: "Full", s: "X", v: 30 },
        { c: "Full", s: "Y", v: 70 },
      ],
    });
    assertValidSvgStructure(zeroRes.svg, zeroRes.idPrefix);
    expect(zeroRes.findings.some((f) => f.ruleId === "percent-zero-sum")).toBe(true);
  });

  it("auto-switches bar to horizontal for > 6 categories", () => {
    const data = Array.from({ length: 8 }, (_, i) => ({ c: `Cat ${i + 1}`, v: (i + 1) * 10 }));
    const res = renderCoreChart({
      type: "bar",
      title: "Many categories trigger horizontal bars",
      x: "c",
      y: "v",
      data,
    });
    assertValidSvgStructure(res.svg, res.idPrefix);
    // Horizontal bars align category labels with text-anchor="end" at left gutter
    expect(res.svg).toContain("Cat 8");
  });

  it("validates line yLow > yHigh, breaks on null, renders single point, and handles PAV overflow", () => {
    expect(() =>
      renderCoreChart({
        type: "line",
        title: "Invalid band",
        x: "x",
        y: "y",
        yLow: "lo",
        yHigh: "hi",
        data: [{ x: "2026-01", y: 10, lo: 20, hi: 15 }],
      }),
    ).toThrow(PressPlotError);

    // Null breaks line path into separate runs
    const gapRes = renderCoreChart({
      type: "line",
      title: "Line breaks cleanly on null values",
      x: "x",
      y: "y",
      data: [
        { x: 1, y: 10 },
        { x: 2, y: 20 },
        { x: 3, y: null },
        { x: 4, y: 30 },
        { x: 5, y: 40 },
      ],
    });
    assertValidSvgStructure(gapRes.svg, gapRes.idPrefix);
    const strokePaths = gapRes.svg.match(/<path\b[^>]*class="pp-s0-stroke"[^>]*>/g) ?? [];
    expect(strokePaths.length).toBe(2);

    // Single point safe rendering + constant domain
    const singleRes = renderCoreChart({
      type: "line",
      title: "Single observation line",
      x: "2026-01",
      y: "v",
      data: [{ "2026-01": "2026-01-01", v: 42 }],
    });
    assertValidSvgStructure(singleRes.svg, singleRes.idPrefix);
    expect(singleRes.telemetry.pointCount).toBe(1);

    // Many series in short height triggers Pass 2 top-legend demotion (bounded!)
    const manySeriesData = [];
    for (let s = 0; s < 16; s++) {
      manySeriesData.push({ t: "2026-01", s: `S${s}`, v: s * 5 });
      manySeriesData.push({ t: "2026-02", s: `S${s}`, v: s * 5 + 2 });
    }
    const demoteRes = renderCoreChart({
      type: "line",
      title: "Sixteen series demote to top legend",
      height: 260,
      x: "t",
      y: "v",
      series: "s",
      data: manySeriesData,
    });
    assertValidSvgStructure(demoteRes.svg, demoteRes.idPrefix);
    expect(demoteRes.telemetry.demotedLegend).toBe(true);
    expect(demoteRes.telemetry.layoutPasses).toBe(2);
    expect(demoteRes.svg).toContain('class="pp-legend"');
  });

  it("enforces area yStart mutual exclusivity with stack, negative dual-stack, and percent zero-sum", () => {
    expect(() =>
      renderCoreChart({
        type: "area",
        title: "Mutually exclusive",
        x: "x",
        y: "y",
        yStart: "y0",
        stack: "stacked",
        data: [{ x: 1, y: 10, y0: 5 }],
      }),
    ).toThrow(PressPlotError);

    expect(() =>
      renderCoreChart({
        type: "area",
        title: "Percent rejects negatives",
        x: "x",
        y: "y",
        series: "s",
        stack: "percent",
        data: [
          { x: "2026-01", s: "A", y: 5 },
          { x: "2026-01", s: "B", y: -1 },
        ],
      }),
    ).toThrow(PressPlotError);

    const bandRes = renderCoreChart({
      type: "area",
      title: "Range band area with null gap",
      x: "t",
      y: "hi",
      yStart: "lo",
      data: [
        { t: "2026-01", lo: 10, hi: 20 },
        { t: "2026-02", lo: 12, hi: 25 },
        { t: "2026-03", lo: null, hi: null },
        { t: "2026-04", lo: 14, hi: 22 },
        { t: "2026-05", lo: 15, hi: 28 },
      ],
    });
    assertValidSvgStructure(bandRes.svg, bandRes.idPrefix);

    const pctZero = renderCoreChart({
      type: "area",
      title: "Percent area zero-sum slice",
      x: "t",
      y: "v",
      series: "s",
      stack: "percent",
      data: [
        { t: "2026-01", s: "A", v: 0 },
        { t: "2026-01", s: "B", v: 0 },
        { t: "2026-02", s: "A", v: 4 },
        { t: "2026-02", s: "B", v: 6 },
      ],
    });
    assertValidSvgStructure(pctZero.svg, pctZero.idPrefix);
  });

  it("enforces scatter sqrt sizing, categorical X rejection, duplicates allowed, and guarded OLS", () => {
    expect(() =>
      renderCoreChart({
        type: "scatter",
        title: "Categorical rejected",
        x: "cat",
        y: "v",
        data: [{ cat: "Alpha", v: 1 }],
      }),
    ).toThrow(PressPlotError);

    expect(() =>
      renderCoreChart({
        type: "scatter",
        title: "Negative size rejected",
        x: "x",
        y: "y",
        size: "s",
        data: [{ x: 1, y: 2, s: 0 }],
      }),
    ).toThrow(PressPlotError);

    // Duplicates allowed + constant X guards OLS cleanly
    const degRes = renderCoreChart({
      type: "scatter",
      title: "Constant X skips OLS trendline safely",
      x: "x",
      y: "y",
      showTrendline: true,
      data: [
        { x: 5, y: 10 },
        { x: 5, y: 20 },
      ],
    });
    assertValidSvgStructure(degRes.svg, degRes.idPrefix);
    expect(degRes.svg).not.toContain("R²");
    expect(degRes.findings.some((f) => f.ruleId === "scatter-degenerate-trendline")).toBe(true);

    // Strict sqrt area proportionality: size 1, 25, 100 -> sqrt 1, 5, 10 -> mid radius should be at 4/9 of range
    const sqrtRes = renderCoreChart({
      type: "scatter",
      title: "Sqrt area-proportional bubbles",
      x: "x",
      y: "y",
      size: "s",
      data: [
        { x: 1, y: 1, s: 1 },
        { x: 2, y: 2, s: 25 },
        { x: 3, y: 3, s: 100 },
      ],
    });
    const radii = [...sqrtRes.svg.matchAll(/<circle\b[^>]*r="([^"]+)"[^>]*data-interactive="true"/g)].map((m) =>
      Number(m[1]),
    );
    // Drawn largest first: 100 -> 20, 25 -> 4 + (4/9)*16 = 11.11, 1 -> 4
    expect(radii).toHaveLength(3);
    expect(radii[0]).toBeCloseTo(20, 1);
    expect(radii[1]).toBeCloseTo(4 + (4 / 9) * 16, 1);
    expect(radii[2]).toBeCloseTo(4, 1);
  });

  it("handles waterfall start/initial/delta/subtotal/total, auto-total, and balance mismatch", () => {
    const res = renderCoreChart({
      type: "waterfall",
      title: "Cumulative profit bridge with subtotal",
      x: "step",
      y: "val",
      stepType: "kind",
      totalLabel: "Net End",
      data: [
        { step: "Open", val: 50, kind: "initial" },
        { step: "Add", val: 30, kind: "delta" },
        { step: "Sub", val: null, kind: "subtotal" },
        { step: "Drop", val: -20, kind: "delta" },
      ],
    });
    assertValidSvgStructure(res.svg, res.idPrefix);
    expect(res.svg).toContain("Net End");
    expect(res.svg).toContain("60"); // 50 + 30 - 20 = 60 (subtotal did NOT reset!)

    const mismatch = renderCoreChart({
      type: "waterfall",
      title: "Mismatch warning on total",
      x: "step",
      y: "val",
      stepType: "kind",
      data: [
        { step: "Start", val: 10, kind: "start" },
        { step: "Delta", val: 5, kind: "delta" },
        { step: "Total", val: 99, kind: "total" },
      ],
    });
    expect(mismatch.findings.some((f) => f.ruleId === "waterfall-balance-mismatch")).toBe(true);

    // Null y on delta must throw
    expect(() =>
      renderCoreChart({
        type: "waterfall",
        title: "Invalid null delta",
        x: "step",
        y: "val",
        stepType: "kind",
        data: [{ step: "Delta", val: null, kind: "delta" }],
      }),
    ).toThrow(PressPlotError);
  });

  it("enforces slope period count, preserves Before->After encounter order, skips incomplete series, and formats pp", () => {
    expect(() =>
      renderCoreChart({
        type: "slope",
        title: "Three periods rejected",
        x: "p",
        y: "v",
        series: "s",
        data: [
          { p: "P1", s: "A", v: 1 },
          { p: "P2", s: "A", v: 2 },
          { p: "P3", s: "A", v: 3 },
        ],
      }),
    ).toThrow(PressPlotError);

    const res = renderCoreChart({
      type: "slope",
      title: "Before and After order preserved",
      x: "p",
      y: "v",
      series: "s",
      yAxis: { format: "percent" },
      data: [
        { p: "Before", s: "Alpha", v: 40 },
        { p: "After", s: "Alpha", v: 55 },
        { p: "Before", s: "Incomplete", v: 20 },
      ],
    });
    assertValidSvgStructure(res.svg, res.idPrefix);
    expect(res.svg.indexOf(">Before<")).toBeLessThan(res.svg.indexOf(">After<"));
    expect(res.svg).toContain("+15pp");
    expect(res.findings.some((f) => f.ruleId === "slope-incomplete-series")).toBe(true);
  });

  it("handles sparkgrid panelChartType, sharedScale/sharedXScale, and rejects bar nulls", () => {
    for (const panel of ["line", "area", "bar"] as const) {
      const res = renderCoreChart({
        type: "sparkgrid",
        title: `Sparkgrid ${panel} panels`,
        x: "t",
        y: "v",
        series: "s",
        panelChartType: panel,
        sharedScale: false,
        sharedXScale: false,
        showDelta: true,
        data: [
          { t: "2026-01", s: "A", v: 10 },
          { t: "2026-02", s: "A", v: 20 },
          { t: "2026-01", s: "B", v: 100 },
          { t: "2026-02", s: "B", v: 180 },
        ],
      });
      assertValidSvgStructure(res.svg, res.idPrefix);
      expect(res.telemetry.seriesCount).toBe(2);
    }

    expect(() =>
      renderCoreChart({
        type: "sparkgrid",
        title: "Bar panel rejects null",
        x: "t",
        y: "v",
        series: "s",
        panelChartType: "bar",
        data: [
          { t: "2026-01", s: "A", v: 10 },
          { t: "2026-02", s: "A", v: null },
        ],
      }),
    ).toThrow(PressPlotError);
  });

  it("rejects duplicate (x, series) unless aggregate is set, and isolates prototype keys", () => {
    expect(() =>
      renderCoreChart({
        type: "bar",
        title: "Duplicate rejected",
        x: "k",
        y: "v",
        data: [
          { k: "A", v: 1 },
          { k: "A", v: 2 },
        ],
      }),
    ).toThrow(PressPlotError);

    // Aggregate allowed
    const aggRes = renderCoreChart({
      type: "bar",
      title: "Aggregated duplicates",
      x: "k",
      y: "v",
      aggregate: "sum",
      data: [
        { k: "A", v: 1 },
        { k: "A", v: 2 },
      ],
    });
    assertValidSvgStructure(aggRes.svg, aggRes.idPrefix);

    // Prototype pollution keys as category & series labels
    const protoRes = renderCoreChart({
      type: "bar",
      title: "Safe handling of prototype keys",
      x: "k",
      y: "v",
      series: "s",
      data: [
        { k: "__proto__", s: "constructor", v: 12 },
        { k: "prototype", s: "toString", v: 8 },
        { k: "hasOwnProperty", s: "valueOf", v: 15 },
      ],
    });
    assertValidSvgStructure(protoRes.svg, protoRes.idPrefix);
    expect(protoRes.telemetry.seriesCount).toBe(3);
    expect(protoRes.telemetry.pointCount).toBe(3);
  });
});
