import { describe, expect, it } from "vitest";
import { lintChart } from "../src/linter/index.js";

describe("lintChart", () => {
  it("flags truncated bar baseline and slope period mismatch as errors", () => {
    const barReport = lintChart({
      type: "bar",
      title: "Latency dropped significantly after upgrade",
      subtitle: "Milliseconds",
      source: "Internal benchmark",
      x: "region",
      y: "ms",
      yAxis: { min: 10, format: "ms" },
      data: [{ region: "A", ms: 20 }],
    });
    expect(barReport.passed).toBe(false);
    expect(barReport.findings.some((f) => f.ruleId === "truncated-bar-baseline")).toBe(true);

    const slopeReport = lintChart({
      type: "slope",
      title: "Rank shifts across quarters",
      subtitle: "Score",
      source: "Survey",
      x: "period",
      y: "score",
      series: "name",
      data: [
        { period: "Q1", name: "A", score: 1 },
        { period: "Q2", name: "A", score: 2 },
        { period: "Q3", name: "A", score: 3 },
      ],
    });
    expect(slopeReport.passed).toBe(false);
    expect(slopeReport.findings.some((f) => f.ruleId === "slope-period-mismatch")).toBe(true);
  });

  it("uses CJK 2x weighting for headline length and excludes temporal bars from unsorted warning", () => {
    const cjkReport = lintChart({
      type: "bar",
      title: "延迟骤降",
      subtitle: "ms",
      source: "Bench",
      sort: "none",
      x: "date",
      y: "val",
      data: [
        { date: "2026-01", val: 50 },
        { date: "2026-02", val: 40 },
        { date: "2026-03", val: 30 },
        { date: "2026-04", val: 20 },
        { date: "2026-05", val: 10 },
      ],
    });
    expect(cjkReport.findings.some((f) => f.ruleId === "missing-insight-headline")).toBe(false);
    expect(cjkReport.findings.some((f) => f.ruleId === "unsorted-categorical-bar")).toBe(false);
    expect(cjkReport.score).toBe(100);
  });

  it("detects spaghetti, incomplete slope, waterfall mismatch, crowding, and sparkgrid crush", () => {
    const spaghetti = lintChart({
      type: "line",
      title: "Multi-region throughput trends",
      subtitle: "rps",
      source: "Telemetry",
      x: "t",
      y: "v",
      series: "s",
      data: Array.from({ length: 8 }, (_, i) => ({ t: "2026-01", s: `S${i}`, v: i })),
    });
    expect(spaghetti.findings.some((f) => f.ruleId === "spaghetti-overload")).toBe(true);

    const incompleteSlope = lintChart({
      type: "slope",
      title: "Two-period change across teams",
      subtitle: "%",
      source: "HR",
      x: "p",
      y: "v",
      series: "s",
      data: [
        { p: "Before", s: "A", v: 10 },
        { p: "After", s: "A", v: 20 },
        { p: "Before", s: "B", v: 15 },
      ],
    });
    expect(incompleteSlope.findings.some((f) => f.ruleId === "slope-incomplete-series")).toBe(true);

    const wf = lintChart({
      type: "waterfall",
      title: "Quarterly margin bridge",
      subtitle: "$M",
      source: "Finance",
      x: "step",
      y: "amount",
      stepType: "kind",
      data: [
        { step: "Start", amount: 100, kind: "start" },
        { step: "Growth", amount: 25, kind: "delta" },
        { step: "End", amount: 120, kind: "total" },
      ],
    });
    expect(wf.findings.some((f) => f.ruleId === "waterfall-balance-mismatch")).toBe(true);

    const sg = lintChart({
      type: "sparkgrid",
      title: "Traffic across service tiers",
      subtitle: "req/s",
      source: "APM",
      x: "t",
      y: "v",
      series: "s",
      sharedScale: true,
      data: [
        { t: "2026-01", s: "Core", v: 10000 },
        { t: "2026-01", s: "Edge", v: 100 },
      ],
    });
    expect(sg.findings.some((f) => f.ruleId === "sparkgrid-scale-crush")).toBe(true);
  });

  it("detects all v3 bespoke rules (sankey, sunburst, chord, marimekko, upset)", () => {
    const sankey = lintChart({
      type: "sankey",
      title: "Energy flow balance overview",
      subtitle: "TWh",
      source: "Grid",
      sourceField: "src",
      targetField: "tgt",
      valueField: "val",
      data: [
        { src: "Gen", tgt: "Mid", val: 100 },
        { src: "Mid", tgt: "End", val: 85 },
      ],
    });
    expect(sankey.findings.some((f) => f.ruleId === "sankey-flow-imbalance")).toBe(true);

    const sunburst = lintChart({
      type: "sunburst",
      title: "Budget hierarchy breakdown",
      subtitle: "USD",
      source: "Finance",
      pathField: "p",
      valueField: "v",
      data: [
        { p: "A/B/C/D", v: 1 },
        { p: "X/Y/Z/W", v: 99 },
      ],
    });
    expect(sunburst.findings.some((f) => f.ruleId === "sunburst-deep-nesting")).toBe(true);

    const chord = lintChart({
      type: "chord",
      title: "Cross-service dependency matrix",
      subtitle: "Calls",
      source: "Trace",
      sourceField: "src",
      targetField: "tgt",
      valueField: "v",
      data: Array.from({ length: 12 }, (_, i) => ({
        src: `Svc${i}`,
        tgt: `Svc${(i + 1) % 12}`,
        v: 10,
      })),
    });
    expect(chord.findings.some((f) => f.ruleId === "chord-hairball")).toBe(true);

    const mekko = lintChart({
      type: "marimekko",
      title: "Market share mosaic by region",
      subtitle: "%",
      source: "Research",
      x: "region",
      series: "vendor",
      y: "val",
      data: [
        { region: "Big", vendor: "A", val: 90 },
        { region: "Big", vendor: "B", val: 1 },
        { region: "Tiny", vendor: "A", val: 1 },
        { region: "Tiny", vendor: "B", val: 1 },
      ],
    });
    expect(mekko.findings.some((f) => f.ruleId === "marimekko-tiny-tiles")).toBe(true);

    const upset = lintChart({
      type: "upset",
      title: "Feature flag overlap across users",
      subtitle: "Users",
      source: "Flags",
      sets: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"],
      data: [{ S1: 1, S2: 0, S3: 1, S4: 0, S5: 0, S6: 1, S7: 0, S8: 1 }],
    });
    expect(upset.findings.some((f) => f.ruleId === "upset-excess-sets")).toBe(true);
  });
});
