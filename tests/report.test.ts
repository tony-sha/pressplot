import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { pressPlotCore, renderReport as rootRenderReport } from "../src/index.js";
import {
  REPORT_MAX_CHARTS,
  REPORT_MAX_KPIS,
  REPORT_MAX_META_ITEMS,
  REPORT_MAX_SECTIONS,
  PressPlotError,
  type ChartSpec,
  type ConcreteThemeId,
  type ReportSpec,
} from "../src/types/index.js";
import { renderReport } from "../src/render/report.js";
import { renderReport as renderIndexReport } from "../src/render/index.js";

function makeBarChart(title = "Monthly Output", theme?: ConcreteThemeId): ChartSpec {
  return {
    type: "bar",
    title,
    theme,
    x: "month",
    y: "value",
    data: [
      { month: "Jan", value: 42 },
      { month: "Feb", value: 58 },
      { month: "Mar", value: 73 },
      { month: "Apr", value: 65 },
    ],
  };
}

function makeAreaChart(title = "Throughput Trend"): ChartSpec {
  return {
    type: "area",
    title,
    x: "period",
    y: "value",
    series: "region",
    data: [
      { period: "2026-01", region: "North", value: 24 },
      { period: "2026-02", region: "North", value: 36 },
      { period: "2026-03", region: "North", value: 48 },
      { period: "2026-01", region: "South", value: 18 },
      { period: "2026-02", region: "South", value: 27 },
      { period: "2026-03", region: "South", value: 35 },
    ],
  };
}

function makeSankeyChart(title = "Pipeline Flow"): ChartSpec {
  return {
    type: "sankey",
    title,
    sourceField: "src",
    targetField: "dst",
    valueField: "val",
    data: [
      { src: "Ingest", dst: "Clean", val: 120 },
      { src: "Clean", dst: "Index", val: 85 },
      { src: "Clean", dst: "Archive", val: 35 },
    ],
  };
}

function makeSunburstChart(title = "Storage Breakdown"): ChartSpec {
  return {
    type: "sunburst",
    title,
    pathField: "path",
    valueField: "size",
    data: [
      { path: "Root/Logs/App", size: 42 },
      { path: "Root/Logs/Edge", size: 28 },
      { path: "Root/Data/Cold", size: 55 },
      { path: "Root/Data/Hot", size: 30 },
    ],
  };
}

function makeRidgelineChart(title = "Latency Profile"): ChartSpec {
  return {
    type: "ridgeline",
    title,
    x: "bin",
    y: "density",
    series: "tier",
    data: [
      { tier: "Tier A", bin: 10, density: 0.2 },
      { tier: "Tier A", bin: 20, density: 0.8 },
      { tier: "Tier A", bin: 30, density: 0.3 },
      { tier: "Tier B", bin: 10, density: 0.1 },
      { tier: "Tier B", bin: 20, density: 0.5 },
      { tier: "Tier B", bin: 30, density: 0.7 },
    ],
  };
}

function extractAllIds(markup: string): string[] {
  const ids: string[] = [];
  const re = /(?<![a-zA-Z0-9_-])id="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markup)) !== null) {
    ids.push(m[1]!);
  }
  return ids;
}

function findDuplicateIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) dups.add(id);
    seen.add(id);
  }
  return [...dups];
}

function expectPressPlotError(fn: () => unknown, code: PressPlotError["code"]): void {
  try {
    fn();
    expect.unreachable(`Expected PressPlotError(${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(PressPlotError);
    expect((err as PressPlotError).code).toBe(code);
  }
}

describe("renderReport() multi-chart publication engine", () => {
  it("is exported consistently from report, render/index, root index, and pressPlotCore", () => {
    expect(rootRenderReport).toBe(renderReport);
    expect(renderIndexReport).toBe(renderReport);
    expect(pressPlotCore.renderReport).toBe(renderReport);
  });

  it("defaults to themeSwitch='pair' with calibrated light/dark pairs and zero duplicate XML IDs", () => {
    const pairs: Array<[ConcreteThemeId, ConcreteThemeId]> = [
      ["editorial", "instrument"],
      ["kyoto", "instrument"],
      ["architect", "blueprint"],
      ["risograph", "phosphor"],
      ["blueprint", "architect"],
    ];

    for (const [primary, partner] of pairs) {
      const res = renderReport({
        theme: primary,
        title: `Synthetic Pair Check (${primary})`,
        sections: [{ id: "sec", title: "Overview", charts: [makeBarChart()] }],
      });

      expect(res.theme).toBe(primary);
      expect(res.chartCount).toBe(1);
      expect(res.bytes).toBe(Buffer.byteLength(res.html, "utf8"));
      expect(res.html).toContain(`data-report-theme="${primary}"`);
      expect(res.html).toContain(`data-target-theme="${primary}"`);
      expect(res.html).toContain(`data-target-theme="${partner}"`);
      expect(res.html.match(/class="pp-plate-variant"/g)).toHaveLength(2);
      expect(findDuplicateIds(extractAllIds(res.html))).toEqual([]);
    }
  });

  it("supports themeSwitch='none' (single variant) and themeSwitch='all' (all 9 concrete systems)", () => {
    const baseSpec: ReportSpec = {
      theme: "editorial",
      title: "Theme Switch Modes",
      sections: [{ title: "Metrics", charts: [makeBarChart()] }],
    };

    const noneRes = renderReport({ ...baseSpec, themeSwitch: "none" });
    const pairRes = renderReport({ ...baseSpec, themeSwitch: "pair" });
    const allRes = renderReport({ ...baseSpec, themeSwitch: "all" });

    expect(noneRes.html.match(/class="pp-plate-variant"/g)).toHaveLength(1);
    expect(noneRes.html).not.toContain('class="pp-theme-switch"');
    expect(noneRes.bytes).toBeLessThan(pairRes.bytes);

    expect(pairRes.html.match(/class="pp-plate-variant"/g)).toHaveLength(2);
    expect(allRes.html.match(/class="pp-plate-variant"/g)).toHaveLength(9);
    expect(allRes.bytes).toBeGreaterThan(pairRes.bytes);

    const allThemeBtns = allRes.html.match(/class="pp-theme-btn"/g) ?? [];
    expect(allThemeBtns).toHaveLength(9);
    expect(findDuplicateIds(extractAllIds(allRes.html))).toEqual([]);
  });

  it("guarantees ZERO duplicate XML IDs when two identical ChartSpecs appear in one report", () => {
    const identicalSpecs: Array<{ label: string; spec: ChartSpec }> = [
      { label: "area-gradients", spec: makeAreaChart("Identical Area") },
      { label: "sankey-gradients", spec: makeSankeyChart("Identical Sankey") },
      { label: "sunburst-textpaths", spec: makeSunburstChart("Identical Sunburst") },
      { label: "ridgeline-gradients", spec: makeRidgelineChart("Identical Ridgeline") },
    ];

    const res = renderReport({
      theme: "architect", // enables 5 hatch patterns too!
      themeSwitch: "pair", // architect + blueprint grids
      layout: "scroll",
      title: "Duplicate Spec Collision Stress",
      sections: identicalSpecs.map((item) => ({
        id: item.label,
        title: item.label,
        columns: 2,
        // Embed two strictly identical ChartSpec objects side-by-side
        charts: [item.spec, structuredClone(item.spec)],
      })),
    });

    expect(res.chartCount).toBe(identicalSpecs.length * 2);
    const allIds = extractAllIds(res.html);
    const duplicates = findDuplicateIds(allIds);
    expect(duplicates).toEqual([]);

    // Confirm hatch, blueprint grid, sankey gradient, sunburst textPath, ridgeline gradient, and plot-clip IDs exist
    expect(res.html).toMatch(/id="pp-[0-9a-f]{8}-hatch-0"/);
    expect(res.html).toMatch(/id="pp-[0-9a-f]{8}-bp-grid"/);
    expect(res.html).toMatch(/id="pp-[0-9a-f]{8}-lg-0"/);
    expect(res.html).toMatch(/id="pp-[0-9a-f]{8}-tp-0"/);
    expect(res.html).toMatch(/id="pp-[0-9a-f]{8}-rg-0"/);
    expect(res.html).toMatch(/id="pp-[0-9a-f]{8}-plot-clip"/);

    // Also verify two identical single-series unhatched area charts emit 4 disjoint -area-g0 gradients (2 plates x 2 themes)
    const singleArea: ChartSpec = {
      type: "area",
      title: "Identical Single Area",
      x: "period",
      y: "value",
      data: [
        { period: "2026-01", value: 24 },
        { period: "2026-02", value: 36 },
        { period: "2026-03", value: 48 },
      ],
    };
    const areaRes = renderReport({
      theme: "editorial",
      themeSwitch: "pair",
      title: "Area Gradient Collision Stress",
      sections: [
        {
          id: "areas",
          title: "Areas",
          charts: [singleArea, structuredClone(singleArea)],
        },
      ],
    });
    expect(findDuplicateIds(extractAllIds(areaRes.html))).toEqual([]);
    expect(areaRes.html.match(/id="pp-[0-9a-f]{8}-area-g0"/g)).toHaveLength(4);
  });

  it("renders keyboard-accessible magazine underline tabs and scroll monograph mode", () => {
    const spec: ReportSpec = {
      theme: "editorial",
      layout: "tabs",
      kicker: "Quarterly Brief",
      title: "Synthetic Systems Review",
      subtitle: "Aggregate throughput and latency observations.",
      meta: [
        { label: "Period", value: "2026 Q1" },
        { label: "Dataset", value: "Synthetic Sample" },
      ],
      kpis: [
        { label: "Throughput", value: "14.2k/s", delta: "+12.4%", trend: "positive", note: "vs prior quarter" },
        { label: "P95 Latency", value: "28 ms", delta: "-4 ms", trend: "positive" },
        { label: "Error Rate", value: "0.14%", delta: "+0.02%", trend: "negative" },
      ],
      sections: [
        {
          id: "overview",
          title: "Overview",
          kicker: "Section I",
          summary: "Plain-text summary of primary output.",
          charts: [makeBarChart("Output by Month")],
          callout: { title: "Key Takeaway", body: "Steady upward slope.", emphasis: "accent" },
        },
        {
          id: "flow",
          title: "Distribution",
          charts: [makeSankeyChart("Stage Flow")],
          callout: { body: "Archive share remains bounded.", emphasis: "muted" },
        },
      ],
      footer: {
        source: "Synthetic benchmark suite",
        note: "Generated locally.",
      },
    };

    const tabsRes = renderReport(spec);
    expect(tabsRes.html).toContain('role="tablist"');
    expect(tabsRes.html).toContain('id="pp-tab-overview"');
    expect(tabsRes.html).toContain('aria-controls="pp-panel-overview"');
    expect(tabsRes.html).toContain('id="pp-panel-overview" role="tabpanel" aria-labelledby="pp-tab-overview"');
    expect(tabsRes.html).toContain('aria-selected="true" tabindex="0"');
    expect(tabsRes.html).toContain('aria-selected="false" tabindex="-1"');
    expect(tabsRes.html).toContain('id="pp-panel-flow" role="tabpanel" aria-labelledby="pp-tab-flow" hidden');
    expect(tabsRes.html).toContain('data-action="expand-all"');
    expect(tabsRes.html).toContain("ArrowRight");
    expect(tabsRes.html).toContain("ArrowLeft");
    expect(tabsRes.html).toContain("Home");
    expect(tabsRes.html).toContain("End");
    expect(tabsRes.html).toContain('data-download-filename="plate-01-output-by-month.svg"');
    expect(tabsRes.html).toContain('data-download-filename="plate-02-stage-flow.svg"');
    expect(tabsRes.html).toContain('class="pp-kpi-strip"');
    expect(tabsRes.html).toContain('data-trend="positive"');
    expect(tabsRes.html).toContain('data-trend="negative"');
    expect(tabsRes.lintSummary.charts).toHaveLength(2);
    expect(tabsRes.lintSummary.averageScore).toBeGreaterThanOrEqual(0);
    expect(tabsRes.lintSummary.minScore).toBeLessThanOrEqual(tabsRes.lintSummary.averageScore);

    const scrollRes = renderReport({ ...spec, layout: "scroll" });
    const scrollMarkupOnly = scrollRes.html.slice(0, scrollRes.html.indexOf("<script"));
    expect(scrollMarkupOnly).not.toContain('role="tablist"');
    expect(scrollMarkupOnly).not.toContain('role="tabpanel"');
    expect(scrollRes.html).toContain('id="pp-panel-overview">');
    expect(scrollRes.html).toContain('id="pp-panel-flow">');
  });

  it("includes @media print rules beating [hidden] with targeted break-inside: avoid", () => {
    const res = renderReport({
      theme: "monocle",
      layout: "tabs",
      title: "Print Verification",
      sections: [
        { id: "s1", title: "One", charts: [makeBarChart("A")] },
        { id: "s2", title: "Two", charts: [makeBarChart("B")] },
      ],
    });

    const printIdx = res.html.indexOf("@media print");
    expect(printIdx).toBeGreaterThan(-1);
    const printBlock = res.html.slice(printIdx, res.html.indexOf("</style>", printIdx));
    expect(printBlock).toContain(".pp-report-section[hidden], .pp-report-section");
    expect(printBlock).toContain("display: block !important;");
    expect(printBlock).toContain("print-color-adjust: exact;");
    expect(printBlock).toContain(".pp-report-tabs");
    expect(printBlock).toContain(".pp-theme-switch");
    expect(printBlock).toContain(".pp-plate-download");
    expect(printBlock).toContain("break-inside: avoid;");
    expect(printBlock).toContain(".pp-plate,");
    expect(printBlock).toContain(".pp-kpi-strip,");
    expect(printBlock).toContain(".pp-callout");
    // Must allow section-level pagination rather than locking whole 2-chart sections
    expect(printBlock).toContain("break-inside: auto;");
  });

  it("supports CJK report titles with zh-CN lang, bilingual chrome, and safe SVG download filenames", () => {
    const res = renderReport({
      theme: "kyoto",
      title: "合成系统性能季度报告",
      subtitle: "纯合成数据排版验收",
      sections: [{ title: "概览", charts: [makeBarChart("月度吞吐量")] }],
    });

    expect(res.html).toContain('<html lang="zh-CN">');
    expect(res.html).toContain("図譜");
    expect(res.html).toContain("下载 SVG");
    expect(res.html).toContain("打印 / PDF");
    expect(res.html).toContain('data-download-filename="plate-01-chart.svg"');
  });

  it("sanitizes invalid section.id values and deduplicates collisions", () => {
    const res = renderReport({
      theme: "editorial",
      title: "Section ID Hygiene",
      sections: [
        { id: "overview", title: "One", charts: [makeBarChart("A")] },
        { id: "overview", title: "Two", charts: [makeBarChart("B")] },
        { id: "bad id / ../evil", title: "Three", charts: [makeBarChart("C")] },
        { title: "Four", charts: [makeBarChart("D")] },
      ],
    });

    expect(res.html).toContain('id="pp-panel-overview"');
    expect(res.html).toContain('id="pp-panel-overview-2"');
    expect(res.html).toContain('id="pp-panel-sec-2"');
    expect(res.html).toContain('id="pp-panel-sec-3"');
    expect(findDuplicateIds(extractAllIds(res.html))).toEqual([]);
  });

  it("enforces all runtime hard limits with PressPlotError", () => {
    // Empty sections
    expectPressPlotError(
      () => renderReport({ title: "Empty", sections: [] }),
      "VALIDATION_ERROR",
    );

    // Too many sections
    expectPressPlotError(
      () =>
        renderReport({
          title: "Too many sections",
          sections: Array.from({ length: REPORT_MAX_SECTIONS + 1 }, (_, i) => ({
            title: `S${i}`,
            charts: [makeBarChart(`C${i}`)],
          })),
        }),
      "VALIDATION_ERROR",
    );

    // Empty charts array in section
    expectPressPlotError(
      () =>
        renderReport({
          title: "Empty charts",
          sections: [{ title: "Blank", charts: [] }],
        }),
      "VALIDATION_ERROR",
    );

    // Too many total charts (> 24)
    expectPressPlotError(
      () =>
        renderReport({
          title: "Too many charts",
          sections: [
            {
              title: "Huge",
              charts: Array.from({ length: REPORT_MAX_CHARTS + 1 }, (_, i) =>
                makeBarChart(`C${i}`),
              ),
            },
          ],
        }),
      "VALIDATION_ERROR",
    );

    // Too many KPIs
    expectPressPlotError(
      () =>
        renderReport({
          title: "Too many KPIs",
          kpis: Array.from({ length: REPORT_MAX_KPIS + 1 }, (_, i) => ({
            label: `K${i}`,
            value: `${i}`,
          })),
          sections: [{ title: "One", charts: [makeBarChart()] }],
        }),
      "VALIDATION_ERROR",
    );

    // Too many meta items
    expectPressPlotError(
      () =>
        renderReport({
          title: "Too many meta",
          meta: Array.from({ length: REPORT_MAX_META_ITEMS + 1 }, (_, i) => ({
            label: `M${i}`,
            value: `${i}`,
          })),
          sections: [{ title: "One", charts: [makeBarChart()] }],
        }),
      "VALIDATION_ERROR",
    );

    // Invalid themeSwitch / layout / blank title
    expectPressPlotError(
      () =>
        renderReport({
          title: "Bad switch",
          themeSwitch: "rainbow" as "pair",
          sections: [{ title: "One", charts: [makeBarChart()] }],
        }),
      "VALIDATION_ERROR",
    );
    expectPressPlotError(
      () =>
        renderReport({
          title: "Bad layout",
          layout: "grid" as "tabs",
          sections: [{ title: "One", charts: [makeBarChart()] }],
        }),
      "VALIDATION_ERROR",
    );
    expectPressPlotError(
      () =>
        renderReport({
          title: "   ",
          sections: [{ title: "One", charts: [makeBarChart()] }],
        }),
      "VALIDATION_ERROR",
    );

    // Payload too large (> 4 MiB)
    expectPressPlotError(
      () =>
        renderReport({
          title: "Oversized",
          subtitle: "x".repeat(4 * 1024 * 1024 + 64),
          sections: [{ title: "One", charts: [makeBarChart()] }],
        }),
      "PAYLOAD_TOO_LARGE",
    );
  });

  it("keeps src/render/report.ts strictly browser-safe and emits syntactically valid JS", () => {
    const src = readFileSync(
      resolve(process.cwd(), "src/render/report.ts"),
      "utf8",
    );

    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    expect(codeOnly).not.toMatch(/from\s+["']node:/);
    expect(codeOnly).not.toMatch(/require\(\s*["']node:/);
    expect(codeOnly).not.toMatch(/\bBuffer\b/);
    expect(codeOnly).not.toMatch(/\bprocess\b/);

    // Strip client-side JS template inside buildReportJs() and comments before checking DOM globals
    const startMarker = "function buildReportJs(): string";
    const endMarker = "const REPORT_JS = buildReportJs();";
    const sIdx = src.indexOf(startMarker);
    const eIdx = src.indexOf(endMarker);
    expect(sIdx).toBeGreaterThan(-1);
    expect(eIdx).toBeGreaterThan(sIdx);
    const runtimeSrc = (src.slice(0, sIdx) + src.slice(eIdx))
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");

    expect(runtimeSrc).not.toMatch(/\bdocument\b/);
    expect(runtimeSrc).not.toMatch(/\bwindow\b/);
    expect(runtimeSrc).not.toMatch(/\bXMLSerializer\b/);
    expect(runtimeSrc).not.toMatch(/\bnavigator\b/);
    expect(runtimeSrc).not.toMatch(/\bHTMLElement\b/);

    // Verify emitted inline script parses cleanly with Function constructor
    const res = renderReport({
      theme: "editorial",
      title: "JS Syntax Check",
      sections: [{ title: "One", charts: [makeBarChart()] }],
    });
    const jsMatches = [...res.html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(jsMatches).toHaveLength(1);
    expect(() => new Function(jsMatches[0]![1]!)).not.toThrow();
  });

  it("supports per-chart theme override on primary view while harmonizing alternate theme variants", () => {
    const res = renderReport({
      theme: "editorial",
      themeSwitch: "pair",
      title: "Override Test",
      sections: [
        {
          id: "mix",
          title: "Mixed",
          charts: [makeBarChart("Custom Kyoto Plate", "kyoto")],
        },
      ],
    });
    // Primary variant preserves kyoto woodblock seal inside SVG, secondary uses instrument
    expect(res.html).toContain('data-theme-id="editorial"');
    expect(res.html).toContain('data-theme-id="instrument"');
    expect(res.html).toContain("図譜");
    expect(res.html).toContain("inst-bg");
  });
});
