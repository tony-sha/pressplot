import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderChart } from "../src/index.js";
import { computeEditorialFrame } from "../src/layout/frame.js";
import { getTheme } from "../src/themes/index.js";
import { CONCRETE_THEME_IDS } from "../src/types/spec.js";
import { computeNiceScale, resolvePercentClampBounds } from "../src/utils/nice-scale.js";
import { measureText, wrapText } from "../src/utils/text-metrics.js";

function extractTextNodes(svg: string): Array<{ text: string; x: number; y: number; anchor: string; fontSize: number }> {
  const out: Array<{ text: string; x: number; y: number; anchor: string; fontSize: number }> = [];
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg)) !== null) {
    const attrs = m[1]!;
    const raw = m[2]!.replace(/<[^>]+>/g, "").trim();
    const x = Number(/x="([^"]+)"/.exec(attrs)?.[1]);
    const y = Number(/y="([^"]+)"/.exec(attrs)?.[1]);
    const anchor = /text-anchor="([^"]+)"/.exec(attrs)?.[1] ?? "start";
    const fontSize = Number(/font-size="([^"]+)"/.exec(attrs)?.[1] ?? "11");
    if (Number.isFinite(x) && Number.isFinite(y)) {
      out.push({ text: raw, x, y, anchor, fontSize });
    }
  }
  return out;
}

describe("v0.1.2 polish — A.2 computeNiceScale & explicit/percent bounds", () => {
  it("produces clean [0, 20, 40, 60, 80, 100] or [0, 25, 50, 75, 100] ticks for percent [0,100]", () => {
    const s5 = computeNiceScale(0, 100, {
      tickCount: 5,
      padFactor: 0.05,
      clampBounds: { min: 0, max: 100 },
    });
    expect(s5.min).toBe(0);
    expect(s5.max).toBe(100);
    expect([
      [0, 20, 40, 60, 80, 100],
      [0, 25, 50, 75, 100],
    ]).toContainEqual(s5.ticks);

    const s6 = computeNiceScale(0, 100, {
      tickCount: 6,
      padFactor: 0.05,
      clampBounds: { min: 0, max: 100 },
    });
    expect(s6.min).toBe(0);
    expect(s6.max).toBe(100);
    expect(s6.ticks).toEqual([0, 20, 40, 60, 80, 100]);
  });

  it("pins tight explicit min/max strictly inside bounds with non-empty ticks", () => {
    const s1 = computeNiceScale(12, 88, {
      hasExplicitMin: true,
      hasExplicitMax: true,
      padFactor: 0.08,
      tickCount: 5,
    });
    expect(s1.min).toBe(12);
    expect(s1.max).toBe(88);
    expect(s1.ticks.length).toBeGreaterThan(0);
    for (const t of s1.ticks) {
      expect(t).toBeGreaterThanOrEqual(12);
      expect(t).toBeLessThanOrEqual(88);
    }

    const s2 = computeNiceScale(10, 90, {
      hasExplicitMin: true,
      hasExplicitMax: true,
      tickCount: 5,
    });
    expect(s2.min).toBe(10);
    expect(s2.max).toBe(90);
    expect(s2.ticks.length).toBeGreaterThan(0);
    for (const t of s2.ticks) {
      expect(t).toBeGreaterThanOrEqual(10);
      expect(t).toBeLessThanOrEqual(90);
    }
  });

  it("handles negative percentages and fractional percentage points cleanly", () => {
    expect(resolvePercentClampBounds({ format: "percent" }, -5, 12)).toBeUndefined();
    expect(resolvePercentClampBounds({ format: "percent" }, 0.3, 0.8)).toEqual({ min: 0, max: 1 });
    expect(resolvePercentClampBounds({ suffix: "%" }, 10, 95)).toEqual({ min: 0, max: 100 });
    expect(resolvePercentClampBounds({ format: "percent", min: -10 }, 0, 80)).toBeUndefined();
    expect(resolvePercentClampBounds({ format: "percent", max: 120 }, 0, 80)).toBeUndefined();
  });

  it("skips constant-domain expansion when explicit min < max", () => {
    const s = computeNiceScale(10, 50, {
      hasExplicitMin: true,
      hasExplicitMax: true,
      includeZero: true,
    });
    expect(s.min).toBe(10);
    expect(s.max).toBe(50);
  });

  it("pins bar explicit yAxis.min while keeping truncated-bar-baseline warning", () => {
    const res = renderChart({
      type: "bar",
      title: "Explicit min bar test",
      source: "Synthetic benchmark",
      x: "k",
      y: "v",
      yAxis: { min: 20, max: 100 },
      data: [
        { k: "A", v: 40 },
        { k: "B", v: 70 },
        { k: "C", v: 90 },
      ],
    });
    expect(res.svg).not.toContain(">0<");
    expect(res.lint.findings.some((f) => f.ruleId === "truncated-bar-baseline")).toBe(true);
  });

  it("rejects inverted yAxis min >= max on dumbbell, waterfall, and bar", () => {
    expect(() =>
      renderChart({
        type: "dumbbell",
        title: "Inverted bounds",
        x: "k",
        yStart: "a",
        y: "b",
        yAxis: { min: 80, max: 20 },
        data: [{ k: "A", a: 30, b: 60 }],
      }),
    ).toThrow(/must be strictly less than/);

    expect(() =>
      renderChart({
        type: "waterfall",
        title: "Inverted bounds",
        x: "k",
        y: "v",
        yAxis: { min: 50, max: 50 },
        data: [{ k: "Start", v: 40 }],
      }),
    ).toThrow(/must be strictly less than/);

    expect(() =>
      renderChart({
        type: "bar",
        title: "Inverted bounds",
        x: "k",
        y: "v",
        yAxis: { min: 60, max: 40 },
        data: [{ k: "A", v: 50 }],
      }),
    ).toThrow(/must be strictly less than/);
  });

  it("renders percent line values strictly in [0, 100] without negative or >100 ticks", () => {
    const res = renderChart({
      type: "line",
      title: "Series A conversion improved cleanly across quarters",
      source: "Synthetic telemetry",
      x: "q",
      y: "pct",
      yAxis: { format: "percent" },
      data: [
        { q: "Q1", pct: 0 },
        { q: "Q2", pct: 45 },
        { q: "Q3", pct: 100 },
      ],
    });
    expect(res.svg).not.toContain("−50%");
    expect(res.svg).not.toContain("150%");
    expect(res.svg).toContain("0%");
    expect(res.svg).toContain("100%");
  });
});

describe("v0.1.2 polish — A.3 theme badge reservation, CJK orphan balance & serif stack", () => {
  it("gives full contentWidth to editorial/monocle/instrument/blueprint headers and reserves badge space accurately on others", () => {
    const longTitle = "Comprehensive Benchmark Evaluation Across Nine Distinct Art-Directed Systems";
    for (const id of CONCRETE_THEME_IDS) {
      const theme = getTheme(id);
      const frame = computeEditorialFrame({
        width: 800,
        theme,
        title: longTitle,
        kicker: "QUARTERLY BENCHMARK",
      });
      expect(frame.titleLines.length).toBeGreaterThanOrEqual(1);
      expect(frame.boxes.plotBox.y).toBeGreaterThan(frame.boxes.headerBox.y);
    }

    const ed = computeEditorialFrame({
      width: 800,
      theme: getTheme("editorial"),
      title: "Short Single Line Editorial Headline Check",
    });
    const bp = computeEditorialFrame({
      width: 800,
      theme: getTheme("blueprint"),
      title: "Short Single Line Blueprint Headline Check",
    });
    expect(ed.titleLines.length).toBe(1);
    expect(bp.titleLines.length).toBe(1);

    // Risograph without kicker must reserve space for its PLATE badge on line 0
    const riso = computeEditorialFrame({
      width: 520,
      theme: getTheme("risograph"),
      title: "A Long Risograph Title That Should Wrap Cleanly Before Badge",
      plate: "PLATE 099",
    });
    const maxLineW = Math.max(...riso.titleLines.map((l) => measureText(l, 19, { fontKind: "sans", fontWeight: 700 })));
    const badgeW = Math.max(66, "PLATE 099".length * 7.5 + 16) + 14;
    const outerPad = Math.round(Math.max(22, Math.min(36, 520 * 0.036)));
    expect(maxLineW).toBeLessThanOrEqual(520 - outerPad * 2 - badgeW + 1);
  });

  it("prevents CJK 1-2 char orphan lines while respecting hardMaxWidth and kinsoku", () => {
    const text = "系统连接池重构后核心接口平均响应延迟显著下降";
    const wrapped = wrapText(text, 240, 22, {
      fontKind: "serif",
      fontWeight: 700,
      balanceOrphan: true,
      hardMaxWidth: 265,
    });
    if (wrapped.lines.length >= 2) {
      const last = wrapped.lines[wrapped.lines.length - 1]!;
      expect(last.length).toBeGreaterThanOrEqual(3);
      expect(/^[，。、！？：；）》」』】]/.test(last)).toBe(false);
    }
    for (const line of wrapped.lines) {
      expect(measureText(line, 22, { fontKind: "serif", fontWeight: 700 })).toBeLessThanOrEqual(265 + 1e-6);
    }
  });

  it("includes Source Han Serif SC and STSong in all serif theme stacks", () => {
    for (const id of ["editorial", "kyoto", "monocle"] as const) {
      const t = getTheme(id);
      expect(t.fontDisplay).toContain("Source Han Serif SC");
      expect(t.fontDisplay).toContain("STSong");
    }
  });
});

describe("v0.1.2 polish — A.4 horizontal bar/dumbbell bottom axis label clearance", () => {
  it("clears monocle bottom gold rule for horizontal bar and dumbbell yAxis.label", () => {
    for (const chartType of ["bar", "dumbbell"] as const) {
      const res = renderChart(
        chartType === "bar"
          ? {
              type: "bar",
              theme: "monocle",
              title: "横向柱状图底部轴标题留白校验",
              source: "Synthetic data",
              x: "cat",
              y: "val",
              orientation: "horizontal",
              yAxis: { label: "响应延迟 (ms)" },
              data: [
                { cat: "Category Alpha", val: 48 },
                { cat: "Category Beta", val: 31 },
                { cat: "Category Gamma", val: 19 },
              ],
            }
          : {
              type: "dumbbell",
              theme: "monocle",
              title: "横向哑铃图底部轴标题留白校验",
              source: "Synthetic data",
              x: "cat",
              yStart: "before",
              y: "after",
              orientation: "horizontal",
              yAxis: { label: "响应延迟 (ms)" },
              data: [
                { cat: "Category Alpha", before: 84, after: 48 },
                { cat: "Category Beta", before: 62, after: 31 },
              ],
            },
      );
      const nodes = extractTextNodes(res.svg);
      const axisNode = nodes.find((n) => n.text === "响应延迟 (ms)");
      expect(axisNode).toBeDefined();
      const goldRules = [...res.svg.matchAll(/<line\b([^>]*stroke="#A88647"[^>]*)\/>/g)].map((m) =>
        Number(/y1="([^"]+)"/.exec(m[1]!)?.[1]),
      );
      const bottomGoldY = Math.max(...goldRules);
      expect(goldRules.length).toBeGreaterThanOrEqual(2);
      expect(axisNode!.y + 3).toBeLessThanOrEqual(bottomGoldY - 4);
    }
  });

  it("renders xAxis.label in vertical dumbbell mode instead of leaving dead whitespace", () => {
    const res = renderChart({
      type: "dumbbell",
      title: "Vertical dumbbell renders X axis label",
      source: "Synthetic data",
      x: "tier",
      yStart: "before",
      y: "after",
      orientation: "vertical",
      xAxis: { label: "Service Tier" },
      data: [
        { tier: "Tier A", before: 50, after: 28 },
        { tier: "Tier B", before: 40, after: 22 },
      ],
    });
    expect(res.svg).toContain(">Service Tier<");
  });
});

describe("v0.1.2 polish — A.5 kickerTransform", () => {
  it("auto-uppercases pure editorial ASCII while preserving CJK and technical tokens", () => {
    const base = {
      type: "bar" as const,
      title: "Kicker transform check",
      source: "Synthetic data",
      x: "k",
      y: "v",
      data: [{ k: "A", v: 10 }, { k: "B", v: 20 }],
    };

    const ascii = renderChart({ ...base, kicker: "quarterly benchmark" });
    expect(ascii.svg).toContain(">QUARTERLY BENCHMARK<");

    const cjk = renderChart({ ...base, kicker: "基准测试 · latency" });
    expect(cjk.svg).toContain(">基准测试 · latency<");

    const tech1 = renderChart({ ...base, kicker: "metric_group=14" });
    expect(tech1.svg).toContain(">metric_group=14<");

    const tech2 = renderChart({ ...base, kicker: "24ms · p99" });
    expect(tech2.svg).toContain(">24ms · p99<");

    const noneMode = renderChart({ ...base, kicker: "Quarterly Benchmark", kickerTransform: "none" });
    expect(noneMode.svg).toContain(">Quarterly Benchmark<");

    const upperMode = renderChart({ ...base, kicker: "metric_group=14", kickerTransform: "uppercase" });
    expect(upperMode.svg).toContain(">METRIC_GROUP=14<");
  });
});

describe("v0.1.2 polish — A.6 skewed Marimekko grouping & staggered labels", () => {
  const skewedRows = [
    { cat: "核心流量", mode: "模式甲", val: 50 },
    { cat: "核心流量", mode: "模式乙", val: 25 },
    { cat: "常规通道", mode: "模式甲", val: 8 },
    { cat: "常规通道", mode: "模式乙", val: 4 },
    { cat: "实验分组", mode: "模式甲", val: 4 },
    { cat: "实验分组", mode: "模式乙", val: 2 },
    { cat: "灰测节点", mode: "模式甲", val: 2 },
    { cat: "灰测节点", mode: "模式乙", val: 2 },
    { cat: "备用链路", mode: "模式甲", val: 2 },
    { cat: "备用链路", mode: "模式乙", val: 1 },
  ];

  it("groups non-highlighted <5% tail columns before buildFrame and writes auto-note into SVG footer", () => {
    const res = renderChart({
      type: "marimekko",
      title: "核心流量占总规模 75%，长尾项已自动合并",
      source: "Synthetic data",
      x: "cat",
      series: "mode",
      y: "val",
      otherThreshold: 0.05,
      data: skewedRows,
    });
    expect(res.svg).toContain("其他");
    expect(res.svg).toContain("已归并 &lt;5% 项");
    expect(res.svg).toContain("灰测节点");
    expect(res.svg).toContain("备用链路");
  });

  it("protects highlighted columns from being merged into Other", () => {
    const res = renderChart({
      type: "marimekko",
      title: "Highlighted tail column stays visible",
      source: "Synthetic data",
      x: "cat",
      series: "mode",
      y: "val",
      otherThreshold: 0.08,
      highlight: "灰测节点",
      data: skewedRows,
    });
    // Only 2 eligible columns (<8% excluding 灰测节点: 实验分组 6%, 备用链路 3%)
    expect(res.svg).toContain(">灰测节点<");
  });

  it("disambiguates when raw data already contains Other", () => {
    const enRows = [
      { cat: "Category Alpha", mode: "Mode A", val: 70 },
      { cat: "Category Alpha", mode: "Mode B", val: 5 },
      { cat: "Other", mode: "Mode A", val: 12 },
      { cat: "Other", mode: "Mode B", val: 3 },
      { cat: "Tiny One", mode: "Mode A", val: 3 },
      { cat: "Tiny One", mode: "Mode B", val: 2 },
      { cat: "Tiny Two", mode: "Mode A", val: 3 },
      { cat: "Tiny Two", mode: "Mode B", val: 2 },
    ];
    const res = renderChart({
      type: "marimekko",
      title: "Existing Other column is disambiguated cleanly",
      source: "Synthetic data",
      x: "cat",
      series: "mode",
      y: "val",
      otherThreshold: 0.08,
      data: enRows,
    });
    expect(res.svg).toContain("Other (grouped)");
    expect(res.svg).toContain("Grouped &lt;8%");
  });

  it("renders staggered bottom labels for narrow skewed columns without crashing or clipping", () => {
    const res = renderChart({
      type: "marimekko",
      title: "偏态分布下窄列标签底部交错排布",
      source: "Synthetic data",
      x: "cat",
      series: "mode",
      y: "val",
      data: skewedRows,
    });
    const nodes = extractTextNodes(res.svg);
    expect(nodes.some((n) => n.text === "灰测节点")).toBe(true);
    expect(nodes.some((n) => n.text === "备用链路")).toBe(true);
    for (const n of nodes) {
      expect(n.y).toBeLessThanOrEqual(res.height);
    }
  });

  it("rejects out-of-range otherThreshold values", () => {
    for (const bad of [0, -0.1, 0.5, 0.8]) {
      expect(() =>
        renderChart({
          type: "marimekko",
          title: "Invalid threshold",
          x: "cat",
          series: "mode",
          y: "val",
          otherThreshold: bad,
          data: skewedRows,
        }),
      ).toThrow(/otherThreshold/);
    }
  });
});

describe("v0.1.2 polish — A.7 Claude plugin manifests & 17 chart recipes", () => {
  it("validates .claude-plugin/plugin.json and marketplace.json", () => {
    const plugin = JSON.parse(fs.readFileSync(path.resolve(".claude-plugin/plugin.json"), "utf8"));
    const market = JSON.parse(fs.readFileSync(path.resolve(".claude-plugin/marketplace.json"), "utf8"));
    expect(plugin.name).toBe("pressplot");
    expect(plugin.license).toBe("MIT");
    expect(plugin.skills).toEqual(["./skills/pressplot"]);
    expect(plugin.mcpServers?.pressplot?.command).toBe("npx");
    expect(market.plugins?.[0]?.name).toBe("pressplot");
    expect(market.plugins?.[0]?.skills).toEqual(["./skills/pressplot"]);
    expect(market.plugins?.[0]?.mcpServers?.pressplot?.args).toContain("mcp");
  });

  it("parses and renders all 17 copy-paste JSON recipes in chart-recipes.md with zero linter errors", () => {
    const md = fs.readFileSync(path.resolve("skills/pressplot/references/chart-recipes.md"), "utf8");
    const blocks = [...md.matchAll(/```json\s*\n([\s\S]*?)\n```/g)].map((m) => m[1]!);
    expect(blocks.length).toBe(17);
    const seenTypes = new Set<string>();
    for (const raw of blocks) {
      const spec = JSON.parse(raw);
      seenTypes.add(spec.type);
      const res = renderChart(spec);
      expect(res.svg).toContain("<svg");
      expect(res.lint.errorCount).toBe(0);
    }
    expect(seenTypes.size).toBe(17);
  });
});
