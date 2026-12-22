import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pressPlotCore, {
  PressPlotError,
  renderChart,
  renderFromCsv,
  renderReport,
  type ChartSpec,
  type ReportSpec,
} from "../src/index.js";
import {
  detectLocaleFromTexts,
  formatNoteText,
  formatSourceText,
  getPressPlotLabels,
  normalizeLocaleOption,
  resolveChartLocale,
  resolveReportLocale,
} from "../src/utils/locale.js";
import { createCliApp } from "../src/cli/commands.js";
import { executeMcpTool } from "../src/mcp/tools.js";
import { WriteSandbox } from "../src/mcp/sandbox.js";
import { createPressPlotPiExtension } from "../src/pi/extension.js";
import type { PiExtensionAPI, PiToolDefinition } from "../src/pi/types.js";

function extractReportScript(html: string): string {
  const marker = '<script type="application/json" id="pp-report-data">';
  const idx = html.indexOf(marker);
  expect(idx).toBeGreaterThan(-1);
  const afterData = html.indexOf("<script>", idx + marker.length);
  expect(afterData).toBeGreaterThan(-1);
  const end = html.indexOf("</script>", afterData + "<script>".length);
  expect(end).toBeGreaterThan(-1);
  return html.slice(afterData + "<script>".length, end);
}

function sha256Base64(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("base64");
}

function makeBar(title: string, extra: Partial<ChartSpec> = {}): ChartSpec {
  return {
    type: "bar",
    title,
    subtitle: "Latency (ms)",
    source: "Synthetic data",
    x: "name",
    y: "value",
    data: [
      { name: "Alpha", value: 42 },
      { name: "Beta", value: 28 },
      { name: "Gamma", value: 19 },
    ],
    ...extra,
  };
}

describe("locale utilities (pure browser-safe contract)", () => {
  it("normalizes accepted locale tags case-insensitively and rejects invalid tags", () => {
    expect(normalizeLocaleOption("auto")).toBe("auto");
    expect(normalizeLocaleOption(" AUTO ")).toBe("auto");
    expect(normalizeLocaleOption("en")).toBe("en");
    expect(normalizeLocaleOption("en-US")).toBe("en");
    expect(normalizeLocaleOption("en-GB")).toBe("en");
    expect(normalizeLocaleOption("zh")).toBe("zh-CN");
    expect(normalizeLocaleOption("zh-CN")).toBe("zh-CN");
    expect(normalizeLocaleOption("zh-hans")).toBe("zh-CN");
    expect(normalizeLocaleOption("zh-TW")).toBe("zh-CN");
    expect(normalizeLocaleOption("zh-HK")).toBe("zh-CN");
    expect(normalizeLocaleOption("fr-FR")).toBeUndefined();
    expect(normalizeLocaleOption("")).toBeUndefined();
    expect(normalizeLocaleOption(123)).toBeUndefined();
  });

  it("detects mixed Chinese/technical titles like 'Q4 延迟分析' as zh-CN", () => {
    expect(detectLocaleFromTexts(["Q4 延迟分析"])).toBe("zh-CN");
  });

  it("prevents false positives on a 5,000-word English doc with one 12-char Chinese sentence", () => {
    const englishBody = "latency throughput cache reliability cluster benchmark ".repeat(835); // ~5,010 words
    const mixed = `${englishBody}\n示例说明：这是一个中文测试句子。`;
    expect(detectLocaleFromTexts([mixed])).toBe("en");
  });

  it("strips code fences, inline backticks, URLs, and YAML keys before counting", () => {
    const doc = [
      "```ts",
      "const foo = 'very long english identifier repeated many times here to skew ratio';",
      "const bar = 'another english identifier repeated many times inside code block';",
      "```",
      "See [文档](https://example.com/very/long/english/path/that/should/not/count)",
      "title: `some_english_token` 延迟分析报告",
    ].join("\n");
    expect(detectLocaleFromTexts([doc])).toBe("zh-CN");
  });

  it("supports the >=12 CJK chars & >=0.08 ratio tier", () => {
    const latin = "a".repeat(100);
    const cjk12 = "核心接口平均响应延迟显著下降"; // 13 chars -> 13/113 = 0.115 >= 0.08
    expect(detectLocaleFromTexts([`${latin} ${cjk12}`])).toBe("zh-CN");
  });

  it("prevents double Source: / Note: prefixes in both en and zh-CN", () => {
    expect(formatSourceText("Synthetic benchmark", "en")).toBe("Source: Synthetic benchmark");
    expect(formatSourceText("Source: Synthetic benchmark", "en")).toBe("Source: Synthetic benchmark");
    expect(formatSourceText("合成基准数据", "zh-CN")).toBe("来源：合成基准数据");
    expect(formatSourceText("来源：合成基准数据", "zh-CN")).toBe("来源：合成基准数据");
    expect(formatSourceText("来源: 合成基准数据", "zh-CN")).toBe("来源: 合成基准数据");
    expect(formatSourceText("Source: Synthetic benchmark", "zh-CN")).toBe("Source: Synthetic benchmark");

    expect(formatNoteText("Rounded values", "en")).toBe("Note: Rounded values");
    expect(formatNoteText("Note: Rounded values", "en")).toBe("Note: Rounded values");
    expect(formatNoteText("四舍五入取值", "zh-CN")).toBe("注：四舍五入取值");
    expect(formatNoteText("注：四舍五入取值", "zh-CN")).toBe("注：四舍五入取值");
    expect(formatNoteText("注: 四舍五入取值", "zh-CN")).toBe("注: 四舍五入取值");
    expect(formatNoteText("Note: Rounded values", "zh-CN")).toBe("Note: Rounded values");
  });

  it("inspects spec.meta, kpis, sections, footer, and child chart fields in resolveReportLocale", () => {
    const spec: ReportSpec = {
      title: "Q4 Report",
      meta: [
        { label: "周期", value: "第四季度" },
        { label: "状态", value: "合成验证" },
      ],
      sections: [
        {
          title: "核心指标",
          kicker: "章节一",
          summary: "所有数据均为合成测试样本，延迟显著下降。",
          charts: [makeBar("延迟趋势", { note: "单位毫秒", caption: "测试图版" })],
        },
      ],
      footer: { source: "内部合成数据集", note: "无真实业务信息" },
    };
    expect(resolveReportLocale(spec)).toBe("zh-CN");
    expect(resolveReportLocale({ ...spec, lang: "en" })).toBe("en");
    expect(resolveChartLocale(makeBar("Alpha"), "zh-CN")).toBe("zh-CN");
    expect(resolveChartLocale(makeBar("延迟分析", { lang: "zh-CN" }), "en")).toBe("en");
    expect(getPressPlotLabels("zh-CN").total).toBe("合计");
    expect(getPressPlotLabels("en").total).toBe("Total");
  });
});

describe("report & html-wrapper & chart chrome localization", () => {
  it("keeps REPORT_JS byte-identical to site/index.html pinned CSP hash", () => {
    const siteHtml = fs.readFileSync(path.resolve("site/index.html"), "utf8");
    const match = siteHtml.match(/script-src 'self' 'sha256-([^']+)'/);
    expect(match).not.toBeNull();
    const pinnedHash = match![1]!;

    const enRes = renderReport({ title: "English Report", sections: [{ title: "Overview", charts: [makeBar("A")] }] });
    const zhRes = renderReport({ title: "中文性能报告", sections: [{ title: "概览", charts: [makeBar("延迟")] }] });

    const enScript = extractReportScript(enRes.html);
    const zhScript = extractReportScript(zhRes.html);
    expect(zhScript).toBe(enScript);
    expect(sha256Base64(enScript)).toBe(pinnedHash);
  });

  it("localizes all report chrome in zh-CN and prevents double 来源： prefix", () => {
    const res = renderReport({
      theme: "kyoto",
      title: "季度稳定性与流转分析报告",
      subtitle: "纯合成数据基准验收",
      kpis: [{ label: "可用率", value: "99.95%", delta: "+0.05%", trend: "positive", note: "全年均值" }],
      sections: [
        {
          title: "核心指标",
          charts: [makeBar("响应延迟对比", { note: "单位：毫秒", source: "合成基准" })],
        },
      ],
      footer: {
        source: "来源：合成压测平台",
        note: "仅用于排版验收",
      },
    });

    expect(res.locale).toBe("zh-CN");
    expect(res.html).toContain('<html lang="zh-CN">');
    expect(res.html).toContain("図譜");
    expect(res.html).toContain("图版 01");
    expect(res.html).not.toContain("PLATE 01");
    expect(res.html).toContain('aria-label="核心指标"');
    expect(res.html).toContain("来源：合成压测平台");
    expect(res.html).not.toContain("来源：来源：");
    expect(res.html).toContain(`1 张图版 · 排版均分 ${res.lintSummary.averageScore}/100`);
    expect(res.html).toContain('data-download-filename="plate-01-chart.svg"');
    // Child chart inherited zh-CN locale
    expect(res.html).toContain("注：单位：毫秒");
    expect(res.html).toContain("来源：合成基准");
  });

  it("honors explicit lang='en' override on CJK report and lang='zh-CN' on EN report", () => {
    const enOverride = renderReport({
      lang: "en",
      title: "季度稳定性与流转分析报告",
      sections: [{ title: "核心指标", charts: [makeBar("响应延迟对比", { note: "单位毫秒", source: "合成基准" })] }],
      footer: { source: "合成基准" },
    });
    expect(enOverride.locale).toBe("en");
    expect(enOverride.html).toContain('<html lang="en">');
    expect(enOverride.html).toContain("PLATE 01");
    expect(enOverride.html).toContain("Source: 合成基准");
    expect(enOverride.html).toContain("Note: 单位毫秒");

    const zhOverride = renderReport({
      lang: "zh-CN",
      title: "Quarterly Stability Brief",
      sections: [{ title: "Overview", charts: [makeBar("Latency Overview", { note: "ms", source: "Synthetic" })] }],
      footer: { source: "Synthetic" },
    });
    expect(zhOverride.locale).toBe("zh-CN");
    expect(zhOverride.html).toContain('<html lang="zh-CN">');
    expect(zhOverride.html).toContain("图版 01");
    expect(zhOverride.html).toContain("来源：Synthetic");
    expect(zhOverride.html).toContain("注：ms");
  });

  it("lets child chart explicit non-auto lang override inherited report locale", () => {
    const res = renderReport({
      lang: "zh-CN",
      title: "中文总报告",
      sections: [
        {
          title: "混合图版",
          charts: [
            makeBar("Inherited Chart", { source: "Alpha", note: "One" }),
            makeBar("English Override", { lang: "en", source: "Beta", note: "Two" }),
          ],
        },
      ],
    });
    expect(res.html).toContain("来源：Alpha");
    expect(res.html).toContain("注：One");
    expect(res.html).toContain("Source: Beta");
    expect(res.html).toContain("Note: Two");
  });

  it("uses localized fallback plate title when chart title is blank at runtime", () => {
    const res = renderReport({
      lang: "zh-CN",
      title: "空标题回退验证",
      sections: [{ title: "概览", charts: [makeBar("   ")] }],
    });
    expect(res.html).toContain('<span class="pp-plate-title">图版 01</span>');
  });

  it("localizes single-chart html-wrapper chrome and embedded payload labels without double prefixes", () => {
    const res = renderChart(
      makeBar("Q4 延迟分析", {
        source: "来源：合成数据",
        note: "注：仅做演示",
      }),
      { format: "html", theme: "editorial" },
    );
    const html = res.html!;
    expect(html).toContain('<html lang="zh-CN">');
    expect(html).toContain("深色画布");
    expect(html).toContain("下载 SVG");
    expect(html).toContain("排版分：");
    expect(html).toContain("来源：合成数据");
    expect(html).not.toContain("来源：来源：");
    expect(html).toContain("注：仅做演示");
    expect(html).not.toContain("注：注：");
    expect(html).toContain('"lightCanvas":"浅色画布"');
    expect(html).toContain('"darkCanvas":"深色画布"');
    expect(html).toContain('"compare":"对照"');
    expect(html).toContain('"downloadSvg":"下载 SVG"');
  });

  it("localizes waterfall default Total label to 合计 in zh-CN while honoring explicit totalLabel", () => {
    const wfSpec: ChartSpec = {
      type: "waterfall",
      title: "延迟变更拆解分析",
      x: "step",
      y: "delta",
      stepType: "kind",
      data: [
        { step: "基线", delta: 100, kind: "start" },
        { step: "连接池", delta: -30, kind: "delta" },
        { step: "缓存", delta: -20, kind: "delta" },
      ],
    };
    const zh = renderChart(wfSpec);
    expect(zh.svg).toContain(">合计<");

    const explicitEn = renderChart({ ...wfSpec, totalLabel: "Net Total" });
    expect(explicitEn.svg).toContain(">Net Total<");
    expect(explicitEn.svg).not.toContain(">合计<");

    const forcedEn = renderChart(wfSpec, { lang: "en" });
    expect(forcedEn.svg).toContain(">Total<");
  });

  it("uses resolved locale for Marimekko tail bucket 其他 vs Other", () => {
    const rows = [
      { cat: "Core", mode: "A", val: 50 },
      { cat: "Core", mode: "B", val: 25 },
      { cat: "Std", mode: "A", val: 12 },
      { cat: "Tiny1", mode: "A", val: 3 },
      { cat: "Tiny2", mode: "A", val: 3 },
      { cat: "Tiny3", mode: "B", val: 3 },
    ];
    const zh = renderChart(
      {
        type: "marimekko",
        title: "Structure Breakdown",
        x: "cat",
        series: "mode",
        y: "val",
        otherThreshold: 0.05,
        data: rows,
      },
      { lang: "zh-CN" },
    );
    expect(zh.svg).toContain("其他");
    expect(zh.svg).toContain("已归并 &lt;5% 项");

    const en = renderChart(
      {
        type: "marimekko",
        title: "Structure Breakdown",
        x: "cat",
        series: "mode",
        y: "val",
        otherThreshold: 0.05,
        data: rows,
      },
      { lang: "en" },
    );
    expect(en.svg).toContain("Other");
    expect(en.svg).toContain("Grouped &lt;5%");
  });
});

describe("CLI, MCP, and Pi lang flag/arg plumbing & validation", () => {
  it("supports --lang on render, from-csv, and report and exits 1 on invalid --lang", async () => {
    const makeIo = (stdinText: string) => {
      let stdout = "";
      let stderr = "";
      return {
        io: {
          stdout: (t: string) => { stdout += t; },
          stderr: (t: string) => { stderr += t; },
          readStdin: async () => Buffer.from(stdinText, "utf8"),
        },
        getStdout: () => stdout,
        getStderr: () => stderr,
      };
    };

    const app = createCliApp(pressPlotCore, makeIo("").io);
    expect(app).toBeDefined();

    // render --lang zh-CN --format html
    const renderBuf = makeIo(JSON.stringify(makeBar("Latency Brief")));
    const renderCode = await createCliApp(pressPlotCore, renderBuf.io).run([
      "render",
      "-",
      "--format",
      "html",
      "--lang",
      "zh-CN",
    ]);
    expect(renderCode).toBe(0);
    expect(renderBuf.getStdout()).toContain('<html lang="zh-CN">');
    expect(renderBuf.getStdout()).toContain("下载 SVG");

    // from-csv --lang zh-TW -> maps to zh-CN
    const csvBuf = makeIo("name,value\nA,10\nB,20\n");
    const csvCode = await createCliApp(pressPlotCore, csvBuf.io).run([
      "from-csv",
      "-",
      "--type",
      "bar",
      "--title",
      "Latency",
      "--source",
      "Bench",
      "--format",
      "html",
      "--lang",
      "zh-TW",
    ]);
    expect(csvCode).toBe(0);
    expect(csvBuf.getStdout()).toContain('<html lang="zh-CN">');
    expect(csvBuf.getStdout()).toContain("来源：Bench");

    // report --lang zh-CN
    const reportBuf = makeIo(
      JSON.stringify({
        title: "English Brief",
        sections: [{ title: "Sec", charts: [makeBar("A")] }],
      }),
    );
    const reportCode = await createCliApp(pressPlotCore, reportBuf.io).run([
      "report",
      "-",
      "--lang",
      "zh-CN",
    ]);
    expect(reportCode).toBe(0);
    expect(reportBuf.getStdout()).toContain('<html lang="zh-CN">');
    expect(reportBuf.getStdout()).toContain("图版 01");

    // Invalid --lang exits 1
    const badBuf = makeIo(JSON.stringify(makeBar("A")));
    const badCode = await createCliApp(pressPlotCore, badBuf.io).run([
      "render",
      "-",
      "--lang",
      "fr-FR",
    ]);
    expect(badCode).toBe(1);
    expect(badBuf.getStderr()).toContain("VALIDATION_ERROR");

    // --help documents zh-TW/zh-HK fallback
    const helpBuf = makeIo("");
    await createCliApp(pressPlotCore, helpBuf.io).run(["--help"]);
    expect(helpBuf.getStdout()).toContain("--lang");
    expect(helpBuf.getStdout()).toContain("zh-TW");
  });

  it("supports top-level lang and rejects invalid lang in MCP tools without reading env", () => {
    const sandbox = new WriteSandbox(undefined);
    const r1 = executeMcpTool(
      "pressplot_render",
      { spec: makeBar("Latency"), format: "html", lang: "zh-CN" },
      pressPlotCore,
      sandbox,
    );
    expect(r1.isError).toBeUndefined();
    const p1 = JSON.parse(r1.content[0]!.text);
    expect(p1.content).toContain('<html lang="zh-CN">');

    const r2 = executeMcpTool(
      "pressplot_report",
      {
        spec: { title: "Latency", sections: [{ title: "S", charts: [makeBar("A")] }] },
        lang: "zh",
      },
      pressPlotCore,
      sandbox,
    );
    expect(r2.isError).toBeUndefined();
    const p2 = JSON.parse(r2.content[0]!.text);
    expect(p2.html).toContain('<html lang="zh-CN">');
    expect(p2.html).toContain("图版 01");

    const r3 = executeMcpTool(
      "pressplot_from_data",
      {
        csv: "name,value\nA,10\nB,20\n",
        type: "bar",
        format: "html",
        lang: "zh-CN",
      },
      pressPlotCore,
      sandbox,
    );
    expect(r3.isError).toBeUndefined();
    expect(JSON.parse(r3.content[0]!.text).content).toContain('<html lang="zh-CN">');

    const bad = executeMcpTool(
      "pressplot_report",
      {
        spec: { title: "Latency", sections: [{ title: "S", charts: [makeBar("A")] }] },
        lang: "de",
      },
      pressPlotCore,
      sandbox,
    );
    expect(bad.isError).toBe(true);
    expect(bad.content[0]!.text).toContain("VALIDATION_ERROR");

    // Verify invalid child chart lang is rejected rather than masked by report inheritance
    try {
      renderReport({
        lang: "zh-CN",
        title: "Test",
        sections: [{ title: "S", charts: [makeBar("A", { lang: "invalid" as "en" })] }],
      });
      throw new Error("Expected PressPlotError");
    } catch (err) {
      expect(err).toBeInstanceOf(PressPlotError);
      expect((err as PressPlotError).code).toBe("VALIDATION_ERROR");
    }
  });

  it("supports top-level lang and rejects invalid lang in Pi extension tools", async () => {
    const tools = new Map<string, PiToolDefinition>();
    const fakePi: PiExtensionAPI = {
      registerTool: (def) => { tools.set(def.name, def); },
      registerCommand: () => {},
    };
    createPressPlotPiExtension(pressPlotCore)(fakePi);

    const renderRes = await tools.get("pressplot_render")!.execute(
      "t1",
      { spec: makeBar("Latency"), format: "html", lang: "zh-CN" },
    );
    expect(renderRes.isError).toBe(false);
    expect(JSON.parse(renderRes.content[0]!.text).content).toContain('<html lang="zh-CN">');

    const fromDataRes = await tools.get("pressplot_from_data")!.execute(
      "t2",
      { csv: "name,value\nA,10\nB,20\n", type: "bar", format: "html", lang: "zh-CN" },
    );
    expect(fromDataRes.isError).toBe(false);
    expect(JSON.parse(fromDataRes.content[0]!.text).content).toContain('<html lang="zh-CN">');

    const reportRes = await tools.get("pressplot_report")!.execute(
      "t3",
      {
        spec: { title: "Latency", sections: [{ title: "S", charts: [makeBar("A")] }] },
        lang: "zh-CN",
      },
    );
    expect(reportRes.isError).toBe(false);
    expect(JSON.parse(reportRes.content[0]!.text).html).toContain("图版 01");

    const badRes = await tools.get("pressplot_report")!.execute(
      "t4",
      {
        spec: { title: "Latency", sections: [{ title: "S", charts: [makeBar("A")] }] },
        lang: "ja-JP",
      },
    );
    expect(badRes.isError).toBe(true);
    expect(badRes.content[0]!.text).toContain("VALIDATION_ERROR");

    // Ensure renderFromCsv also forwards lang properly
    const csvRes = renderFromCsv("name,value\nA,10\nB,20\n", {
      format: "html",
      lang: "zh-CN",
      spec: { type: "bar", title: "Latency", source: "Sample" },
    });
    expect(csvRes.html).toContain('<html lang="zh-CN">');
    expect(csvRes.html).toContain("来源：Sample");
  });
});
