import { describe, expect, it } from "vitest";
import {
  BESPOKE_CHART_TYPES,
  CHART_TYPES,
  CONCRETE_THEME_IDS,
  PressPlotError,
  THEME_IDS,
} from "../src/types/index.js";
import {
  BESPOKE_CHART_RENDERERS,
  renderBespokeChart,
} from "../src/render/charts/bespoke/index.js";
import {
  getExample,
  listExamples,
  renderSlopBeforeExample,
} from "../src/examples/index.js";

function assertSafeSvg(svg: string, idPrefix: string, isAuto = false): void {
  expect(svg.startsWith("<svg ")).toBe(true);
  expect(svg.endsWith("</svg>")).toBe(true);
  expect(svg).not.toContain("NaN");
  expect(svg).not.toContain("Infinity");
  expect(svg).not.toContain("undefined");
  expect(svg).not.toContain("<script");
  expect(svg).not.toContain("javascript:");
  expect(idPrefix).toMatch(/^pp-[0-9a-f]{8}$/);

  // Zero var() in XML attributes (strip optional <style> block first)
  const xmlNoStyle = svg.replace(/<style>[\s\S]*?<\/style>/g, "");
  expect(xmlNoStyle).not.toContain("var(");
  if (isAuto) {
    expect(svg).toContain("@media (prefers-color-scheme: dark)");
  }

  // Every <textPath href="#..."> target must exist in SVG <defs>
  const hrefs = [...svg.matchAll(/<textPath[^>]*href="#([^"]+)"/g)].map((m) => m[1]!);
  for (const h of hrefs) {
    expect(h.startsWith(`${idPrefix}-`)).toBe(true);
    expect(svg).toContain(`id="${h}"`);
  }

  // Every interactive element uses scoped attributes
  expect(svg).toContain("data-interactive=");
  expect(svg).toContain("data-tip=");
}

describe("9 bespoke charts × all 9 art themes + auto", () => {
  it("registers all 9 bespoke renderers in BESPOKE_CHART_RENDERERS Map", () => {
    expect(BESPOKE_CHART_RENDERERS.size).toBe(9);
    for (const type of BESPOKE_CHART_TYPES) {
      expect(BESPOKE_CHART_RENDERERS.has(type)).toBe(true);
    }
  });

  for (const type of BESPOKE_CHART_TYPES) {
    it(`renders ${type} cleanly across all 10 theme modes (9 concrete + auto) and is deterministic`, () => {
      const ex = getExample(type);
      expect(ex).toBeDefined();

      for (const theme of THEME_IDS) {
        const res1 = renderBespokeChart(ex!.spec, { theme });
        const res2 = renderBespokeChart(ex!.spec, { theme });
        expect(res1.svg).toBe(res2.svg);
        expect(res1.chartType).toBe(type);
        expect(res1.bytes).toBeGreaterThan(500);
        assertSafeSvg(res1.svg, res1.idPrefix, theme === "auto");

        if (theme !== "auto") {
          expect(res1.theme).toBe(theme);
        }
        if (theme === "architect") {
          expect(res1.svg).toContain(`${res1.idPrefix}-hatch-`);
        }
        if (theme === "blueprint") {
          expect(res1.svg).toContain(`${res1.idPrefix}-bp-grid`);
        }
        if (theme === "phosphor") {
          expect(res1.svg).toContain(`${res1.idPrefix}-scanlines`);
        }
      }
      expect(CONCRETE_THEME_IDS.length).toBe(9);
    });
  }
});

describe("curated examples catalog & Hero slop before", () => {
  it("covers all 17 chart types plus bilingual CJK benchmark", () => {
    const all = listExamples();
    expect(all.length).toBeGreaterThanOrEqual(18);
    for (const ct of CHART_TYPES) {
      const found = getExample(ct);
      expect(found, `missing example for ${ct}`).toBeDefined();
      expect(found!.spec.type).toBe(ct);
    }
    const cjk = getExample("cjk-benchmark");
    expect(cjk).toBeDefined();
    const cjkRes = renderBespokeChart(cjk!.spec);
    assertSafeSvg(cjkRes.svg, cjkRes.idPrefix);
    expect(cjkRes.svg).toContain("静态 SVG");
  });

  it("renders valid slop-before hero comparison SVG", () => {
    const slop = renderSlopBeforeExample();
    expect(slop.startsWith("<svg ")).toBe(true);
    expect(slop.endsWith("</svg>")).toBe(true);
    expect(slop).toContain("BEFORE");
    expect(slop).not.toContain("NaN");
  });
});

describe("bespoke Step 0 P1 validation & edge-case guards", () => {
  it("focal-bubble: rejects <= 0 values, invalid sidebarMetrics, and supports single bubble", () => {
    expect(() =>
      renderBespokeChart({
        type: "focal-bubble",
        title: "Zero bubble test",
        x: "k",
        y: "v",
        data: [{ k: "A", v: 0 }],
      }),
    ).toThrow(PressPlotError);

    expect(() =>
      renderBespokeChart({
        type: "focal-bubble",
        title: "Too many sidebar metrics",
        x: "k",
        y: "v",
        sidebarMetrics: Array.from({ length: 9 }, (_, i) => ({
          label: `M${i}`,
          value: i + 1,
        })),
        data: [{ k: "A", v: 10 }],
      }),
    ).toThrow(PressPlotError);

    expect(() =>
      renderBespokeChart({
        type: "focal-bubble",
        title: "NaN sidebar metric",
        x: "k",
        y: "v",
        sidebarMetrics: [{ label: "Bad", value: Number.NaN }],
        data: [{ k: "A", v: 10 }],
      }),
    ).toThrow(PressPlotError);

    const single = renderBespokeChart({
      type: "focal-bubble",
      title: "Single focal cluster",
      x: "k",
      y: "v",
      data: [{ k: "Only One", v: 42 }],
    });
    assertSafeSvg(single.svg, single.idPrefix);
    expect(single.svg).toContain("FOCAL CORE");
  });

  it("radial-matrix: handles all-zero data with info note and highlightSectors", () => {
    const res = renderBespokeChart({
      type: "radial-matrix",
      title: "All zero radial matrix",
      sectorField: "s",
      ringField: "r",
      y: "v",
      highlightSectors: ["Q4"],
      data: [
        { s: "Q1", r: "R1", v: 0 },
        { s: "Q2", r: "R1", v: 0 },
        { s: "Q4", r: "R2", v: 0 },
      ],
    });
    assertSafeSvg(res.svg, res.idPrefix);
    expect(res.telemetry.notes?.some((n) => n.toLowerCase().includes("zero"))).toBe(true);
  });

  it("sankey: rejects self-loops, cycles, and stageOrder backward edges", () => {
    expect(() =>
      renderBespokeChart({
        type: "sankey",
        title: "Self loop",
        sourceField: "s",
        targetField: "t",
        valueField: "v",
        data: [{ s: "A", t: "A", v: 10 }],
      }),
    ).toThrow(/Self-loop/);

    try {
      renderBespokeChart({
        type: "sankey",
        title: "Cycle",
        sourceField: "s",
        targetField: "t",
        valueField: "v",
        data: [
          { s: "A", t: "B", v: 10 },
          { s: "B", t: "C", v: 10 },
          { s: "C", t: "A", v: 10 },
        ],
      });
      expect.unreachable("Should throw SANKEY_CYCLE");
    } catch (err) {
      expect(err).toBeInstanceOf(PressPlotError);
      expect((err as PressPlotError).code).toBe("SANKEY_CYCLE");
    }

    // Backward edge against explicit stageOrder
    try {
      renderBespokeChart({
        type: "sankey",
        title: "Backward stageOrder edge",
        sourceField: "s",
        targetField: "t",
        valueField: "v",
        stageField: "stage",
        stageOrder: ["Input", "Process", "Output"],
        data: [
          { s: "A", t: "B", v: 10, stage: "Input" },
          { s: "B", t: "C", v: 10, stage: "Output" },
          { s: "C", t: "D", v: 5, stage: "Process" },
        ],
      });
      expect.unreachable("Should reject backward edge");
    } catch (err) {
      expect(err).toBeInstanceOf(PressPlotError);
      expect((err as PressPlotError).code).toBe("SANKEY_CYCLE");
    }

    // Also backward edge when node names match stageOrder
    try {
      renderBespokeChart({
        type: "sankey",
        title: "Backward direct stageOrder",
        sourceField: "s",
        targetField: "t",
        valueField: "v",
        stageOrder: ["Stage1", "Stage2", "Stage3"],
        data: [
          { s: "Stage1", t: "Stage3", v: 10 },
          { s: "Stage3", t: "Stage2", v: 5 },
        ],
      });
      expect.unreachable("Should reject backward edge");
    } catch (err) {
      expect(err).toBeInstanceOf(PressPlotError);
      expect((err as PressPlotError).code).toBe("SANKEY_CYCLE");
    }
  });

  it("sunburst: rejects __proto__/constructor/prototype segments, depth > 4, and blank segments", () => {
    for (const bad of ["__proto__", "constructor", "prototype"]) {
      expect(() =>
        renderBespokeChart({
          type: "sunburst",
          title: "Prototype pollution guard",
          pathField: "path",
          valueField: "v",
          data: [{ path: `Safe/${bad}/Leaf`, v: 10 }],
        }),
      ).toThrow(/Forbidden hierarchy path segment/);
    }

    expect(() =>
      renderBespokeChart({
        type: "sunburst",
        title: "Too deep",
        pathField: "path",
        valueField: "v",
        data: [{ path: "A/B/C/D/E", v: 10 }],
      }),
    ).toThrow(PressPlotError);

    expect(() =>
      renderBespokeChart({
        type: "sunburst",
        title: "Empty segment",
        pathField: "path",
        valueField: "v",
        data: [{ path: "A//B", v: 10 }],
      }),
    ).toThrow(PressPlotError);

    // Multi-column levels mode
    const res = renderBespokeChart({
      type: "sunburst",
      title: "Levels mode sunburst",
      levels: ["l1", "l2", "l3"],
      y: "v",
      data: [
        { l1: "Core", l2: "Layout", l3: "PAV", v: 20 },
        { l1: "Core", l2: "Layout", l3: "Pack", v: 15 },
        { l1: "Surfaces", l2: "MCP", l3: "Tools", v: 30 },
      ],
    });
    assertSafeSvg(res.svg, res.idPrefix);
    expect(res.svg).toContain("<textPath");
  });

  it("chord: supports self-flow inner loop and sums duplicates", () => {
    const res = renderBespokeChart({
      type: "chord",
      title: "Self flow chord",
      sourceField: "s",
      targetField: "t",
      valueField: "v",
      data: [
        { s: "Alpha", t: "Alpha", v: 8 },
        { s: "Alpha", t: "Beta", v: 14 },
        { s: "Alpha", t: "Beta", v: 6 },
        { s: "Beta", t: "Gamma", v: 12 },
        { s: "Gamma", t: "Alpha", v: 10 },
      ],
    });
    assertSafeSvg(res.svg, res.idPrefix);
    expect(res.svg).toContain("self-flow");
    expect(res.telemetry.notes?.some((n) => n.includes("duplicate"))).toBe(true);
  });

  it("ridgeline: supports pre-binned (x,y), single-value n=1 impulse, and zero-span x", () => {
    const binned = renderBespokeChart({
      type: "ridgeline",
      title: "Pre-binned density",
      series: "g",
      x: "x",
      y: "density",
      data: [
        { g: "A", x: 0, density: 0.1 },
        { g: "A", x: 5, density: 0.9 },
        { g: "A", x: 10, density: 0.1 },
        { g: "B", x: 2, density: 0.2 },
        { g: "B", x: 7, density: 0.8 },
        { g: "B", x: 10, density: 0.2 },
      ],
    });
    assertSafeSvg(binned.svg, binned.idPrefix);

    const degenerate = renderBespokeChart({
      type: "ridgeline",
      title: "Zero span + n=1",
      series: "g",
      x: "x",
      data: [
        { g: "One", x: 42 },
        { g: "Two", x: 42 },
      ],
    });
    assertSafeSvg(degenerate.svg, degenerate.idPrefix);
    expect(degenerate.telemetry.notes?.some((n) => n.includes("n=1"))).toBe(true);
  });

  it("bump: handles rankOrder asc/desc, valuesAreRanks override, and missing periods", () => {
    const ascRes = renderBespokeChart({
      type: "bump",
      title: "Latency rank (lower = #1)",
      x: "p",
      series: "s",
      y: "ms",
      rankOrder: "asc",
      data: [
        { p: "T1", s: "Fast", ms: 10 },
        { p: "T1", s: "Slow", ms: 50 },
        { p: "T2", s: "Fast", ms: 12 },
        { p: "T2", s: "Slow", ms: 40 },
      ],
    });
    assertSafeSvg(ascRes.svg, ascRes.idPrefix);
    expect(ascRes.svg).toContain("Fast: #1 → #1");

    const explicitRanks = renderBespokeChart({
      type: "bump",
      title: "Explicit ranks ignore rankOrder",
      x: "p",
      series: "s",
      y: "r",
      valuesAreRanks: true,
      rankOrder: "desc",
      data: [
        { p: "T1", s: "Alpha", r: 1 },
        { p: "T1", s: "Beta", r: 2 },
        { p: "T2", s: "Alpha", r: 2 },
        { p: "T2", s: "Beta", r: 1 },
      ],
    });
    assertSafeSvg(explicitRanks.svg, explicitRanks.idPrefix);
    expect(explicitRanks.svg).toContain("Alpha: #1 → #2");
  });

  it("marimekko: rejects negative values and grandTotal === 0, skips zero columns", () => {
    expect(() =>
      renderBespokeChart({
        type: "marimekko",
        title: "Negative rejected",
        x: "c",
        series: "s",
        y: "v",
        data: [
          { c: "A", s: "X", v: -5 },
          { c: "A", s: "Y", v: 10 },
          { c: "B", s: "X", v: 10 },
          { c: "B", s: "Y", v: 10 },
        ],
      }),
    ).toThrow(PressPlotError);

    expect(() =>
      renderBespokeChart({
        type: "marimekko",
        title: "All zero rejected",
        x: "c",
        series: "s",
        y: "v",
        data: [
          { c: "A", s: "X", v: 0 },
          { c: "A", s: "Y", v: 0 },
          { c: "B", s: "X", v: 0 },
          { c: "B", s: "Y", v: 0 },
        ],
      }),
    ).toThrow(PressPlotError);

    const skipZero = renderBespokeChart({
      type: "marimekko",
      title: "Skips empty col",
      x: "c",
      series: "s",
      y: "v",
      data: [
        { c: "A", s: "X", v: 20 },
        { c: "A", s: "Y", v: 30 },
        { c: "B", s: "X", v: 10 },
        { c: "B", s: "Y", v: 40 },
        { c: "Empty", s: "X", v: 0 },
        { c: "Empty", s: "Y", v: 0 },
      ],
    });
    assertSafeSvg(skipZero.svg, skipZero.idPrefix);
    expect(skipZero.telemetry.notes?.some((n) => n.includes("Skipped"))).toBe(true);
  });

  it("upset: parses strict boolean flags and rejects invalid boolean strings", () => {
    const ok = renderBespokeChart({
      type: "upset",
      title: "Binary sets mode",
      sets: ["SVG", "MCP", "Dark"],
      data: [
        { SVG: true, MCP: 1, Dark: "true" },
        { SVG: 1, MCP: "1", Dark: false },
        { SVG: "true", MCP: 0, Dark: "0" },
        { SVG: false, MCP: "false", Dark: 1 },
      ],
    });
    assertSafeSvg(ok.svg, ok.idPrefix);

    expect(() =>
      renderBespokeChart({
        type: "upset",
        title: "Invalid bool",
        sets: ["SVG", "MCP"],
        data: [{ SVG: "yes", MCP: 1 }],
      }),
    ).toThrow(/Invalid boolean flag/);

    expect(() =>
      renderBespokeChart({
        type: "upset",
        title: "Too few sets",
        sets: ["OnlyOne"],
        data: [{ OnlyOne: true }],
      }),
    ).toThrow(PressPlotError);
  });

  it("escapes XSS payloads and strips C0/surrogate characters cleanly", () => {
    const xss = '<script>alert(1)</script>" onmouseover="x"&\'y\'\u0000\uD800';
    const res = renderBespokeChart({
      type: "focal-bubble",
      title: xss,
      subtitle: xss,
      x: "k",
      y: "v",
      data: [
        { k: xss, v: 40 },
        { k: "Safe", v: 15 },
      ],
    });
    expect(res.svg).not.toContain("<script>");
    expect(res.svg).not.toContain('onmouseover="');
    expect(res.svg).toContain("&lt;script&gt;");
    expect(res.svg).toContain("\uFFFD");
    expect(res.svg).not.toContain("\u0000");
  });
});
