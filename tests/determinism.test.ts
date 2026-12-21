import { describe, expect, it } from "vitest";
import { CONCRETE_THEME_IDS, type ChartSpec } from "../src/types/index.js";
import { renderCoreChart } from "../src/render/charts/core/index.js";

const DETERMINISM_SPECS: ChartSpec[] = [
  {
    type: "bar",
    title: "中文与 English 混合延迟基准",
    subtitle: "毫秒（p99）",
    source: "内部测试",
    x: "engine",
    y: "ms",
    data: [
      { engine: "PressPlot", ms: 18.5 },
      { engine: "Matplotlib", ms: 420 },
      { engine: "Playwright", ms: 1450 },
    ],
  },
  {
    type: "line",
    title: "Quarterly revenue trajectory",
    x: "q",
    y: "rev",
    series: "region",
    data: [
      { q: "2025-Q1", region: "APAC", rev: 40 },
      { q: "2025-Q2", region: "APAC", rev: 55 },
      { q: "2025-Q1", region: "EMEA", rev: 60 },
      { q: "2025-Q2", region: "EMEA", rev: 52 },
    ],
  },
  {
    type: "area",
    title: "Traffic mix over time",
    x: "m",
    y: "v",
    series: "src",
    stack: "stacked",
    data: [
      { m: "2026-01", src: "Organic", v: 30 },
      { m: "2026-02", src: "Organic", v: 42 },
      { m: "2026-01", src: "Direct", v: 20 },
      { m: "2026-02", src: "Direct", v: 25 },
    ],
  },
  {
    type: "scatter",
    title: "Throughput vs latency",
    x: "rps",
    y: "lat",
    size: "nodes",
    showTrendline: true,
    data: [
      { rps: 100, lat: 12, nodes: 2 },
      { rps: 300, lat: 24, nodes: 6 },
      { rps: 500, lat: 41, nodes: 12 },
    ],
  },
  {
    type: "dumbbell",
    title: "Cold start improvements",
    x: "svc",
    yStart: "old",
    y: "now",
    data: [
      { svc: "Gateway", old: 400, now: 120 },
      { svc: "Auth", old: 280, now: 95 },
    ],
  },
  {
    type: "waterfall",
    title: "Budget bridge",
    x: "step",
    y: "val",
    stepType: "role",
    data: [
      { step: "Start", val: 100, role: "start" },
      { step: "Savings", val: 25, role: "delta" },
      { step: "Infra", val: -15, role: "delta" },
    ],
  },
  {
    type: "slope",
    title: "Conversion shift",
    x: "period",
    y: "pct",
    series: "channel",
    yAxis: { format: "percent" },
    data: [
      { period: "Before", channel: "Web", pct: 4.2 },
      { period: "After", channel: "Web", pct: 6.1 },
      { period: "Before", channel: "Mobile", pct: 3.1 },
      { period: "After", channel: "Mobile", pct: 5.4 },
    ],
  },
  {
    type: "sparkgrid",
    title: "Service telemetry grid",
    x: "t",
    y: "v",
    series: "svc",
    data: [
      { t: "2026-01", svc: "API", v: 10 },
      { t: "2026-02", svc: "API", v: 14 },
      { t: "2026-01", svc: "DB", v: 40 },
      { t: "2026-02", svc: "DB", v: 36 },
    ],
  },
];

describe("determinism and multi-SVG ID isolation", () => {
  it("produces byte-for-byte identical SVG across repeated renders and zero -0 artifacts", () => {
    for (const base of DETERMINISM_SPECS) {
      for (const theme of CONCRETE_THEME_IDS) {
        const spec: ChartSpec = { ...base, theme };
        const a = renderCoreChart(spec);
        const b = renderCoreChart(spec);
        expect(a.svg).toBe(b.svg);
        expect(a.idPrefix).toBe(b.idPrefix);
        expect(a.width).toBe(b.width);
        expect(a.height).toBe(b.height);
        expect(a.svg).not.toMatch(/\b(?:x|y|x1|x2|y1|y2|cx|cy|r|dx|dy)="-0"/);
      }
    }
  });

  it("ensures zero SVG id collisions when embedding multiple charts in the same document", () => {
    const allIds = new Set<string>();
    const svgs: string[] = [];

    for (let i = 0; i < DETERMINISM_SPECS.length; i++) {
      const theme = CONCRETE_THEME_IDS[i % CONCRETE_THEME_IDS.length]!;
      const res = renderCoreChart({ ...DETERMINISM_SPECS[i]!, theme });
      svgs.push(res.svg);

      const idMatches = [...res.svg.matchAll(/\bid="([^"]+)"/g)];
      expect(idMatches.length).toBeGreaterThan(0);
      for (const m of idMatches) {
        const id = m[1]!;
        expect(id.startsWith("pp-")).toBe(true);
        expect(allIds.has(id)).toBe(false);
        allIds.add(id);
      }
    }

    // Same spec with different themes also produces distinct ID prefixes
    const light = renderCoreChart({ ...DETERMINISM_SPECS[0]!, theme: "editorial" });
    const dark = renderCoreChart({ ...DETERMINISM_SPECS[0]!, theme: "instrument" });
    expect(light.idPrefix).not.toBe(dark.idPrefix);
  });
});
