import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPressPlotPiExtension,
  type PiCommandOptions,
  type PiExtensionAPI,
  type PiToolDefinition,
} from "../src/pi/index.js";
import {
  loadPressPlotExtension,
  resolveExtensionEntry,
} from "../extensions/pressplot.js";
import {
  PressPlotError,
  type LintReport,
  type PressPlotCore,
  type ReportResult,
  type ReportSpec,
  type ThemeMeta,
  type ThemeTokens,
} from "../src/types/index.js";

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pressplot-pi-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createFakeCore(overrides: Partial<PressPlotCore> = {}): PressPlotCore {
  const lint: LintReport = {
    score: 94,
    passed: true,
    errorCount: 0,
    warningCount: 0,
    infoCount: 0,
    findings: [],
  };
  const themes: ThemeMeta[] = [
    {
      id: "editorial",
      name: "Editorial",
      category: "light",
      styleKind: "editorial",
      summary: "Newsroom ivory paper",
      isDark: false,
      paper: "#F8F4EC",
      ink: "#1C1A17",
      accent: "#C8102E",
      palette: ["#C8102E"],
      recommendedPair: "instrument",
      supportsHatch: false,
      supportsGlow: false,
      supportsGrain: true,
    },
  ];
  const mockTheme: ThemeTokens = {
    id: "editorial",
    name: "Editorial",
    category: "light",
    styleKind: "editorial",
    isDark: false,
    paper: "#F8F4EC",
    paper2: "#EFE9DC",
    ink: "#1C1A17",
    secondary: "#4A453E",
    muted: "#6E675D",
    rule: "#D5CEC2",
    ruleStrong: "#1C1A17",
    grid: "#E4DDD0",
    accent: "#C8102E",
    positive: "#1B6B5A",
    negative: "#B3261E",
    neutral: "#6E675D",
    palette: ["#C8102E"],
    fontDisplay: "Georgia, serif",
    fontBody: "system-ui, sans-serif",
    fontMono: "ui-monospace, monospace",
    displayFontKind: "serif",
    bodyFontKind: "sans",
    supportsHatch: false,
    supportsGlow: false,
    supportsGrain: true,
    defaultDarkPair: "instrument",
    defaultLightPair: "editorial",
  };

  return {
    version: "0.1.0",
    renderChart: (spec) => ({
      format: "svg",
      content: `<svg><title>${spec.title}</title></svg>`,
      svg: `<svg><title>${spec.title}</title></svg>`,
      width: 800,
      height: 500,
      theme: "editorial",
      chartType: spec.type,
      adaptiveDark: false,
      lint,
      telemetry: {
        width: 800,
        height: 500,
        seriesCount: 1,
        pointCount: spec.data.length,
        rowCount: spec.data.length,
        droppedLabels: 0,
        demotedLegend: false,
        layoutPasses: 1,
        truncatedTexts: 0,
      },
      bytes: 40,
      idPrefix: "pp-12345678",
    }),
    renderFromCsv: (_csv, opts) => ({
      format: opts?.format ?? "svg",
      content: "<svg>csv</svg>",
      svg: "<svg>csv</svg>",
      width: 800,
      height: 500,
      theme: "editorial",
      chartType: opts?.spec?.type ?? "bar",
      adaptiveDark: false,
      lint,
      telemetry: {
        width: 800,
        height: 500,
        seriesCount: 1,
        pointCount: 1,
        rowCount: 1,
        droppedLabels: 0,
        demotedLegend: false,
        layoutPasses: 1,
        truncatedTexts: 0,
      },
      bytes: 14,
      idPrefix: "pp-12345678",
    }),
    parseCsv: () => ({
      headers: ["x", "y"],
      rows: [{ x: "A", y: 1 }],
      rowCount: 1,
      columnCount: 2,
      delimiter: ",",
      warnings: [],
    }),
    lintChart: () => lint,
    recommendChart: () => ({
      recommendations: [
        {
          type: "sankey",
          score: 92,
          rationale: "Directed flow columns detected",
          spec: {
            type: "sankey",
            title: "Flow",
            sourceField: "from",
            targetField: "to",
            valueField: "v",
            data: [],
          },
        },
      ],
      columnRoles: { from: "category", to: "category", v: "numeric" },
    }),
    listThemes: () => themes,
    getTheme: () => mockTheme,
    listExamples: () => [],
    getExample: () => undefined,
    renderReport: (spec: ReportSpec): ReportResult => {
      const chartCount = spec.sections.reduce((acc, s) => acc + s.charts.length, 0);
      const html = `<!doctype html><html data-theme="${spec.theme ?? "editorial"}"><title>${spec.title}</title></html>`;
      return {
        html,
        bytes: Buffer.byteLength(html, "utf8"),
        theme: (spec.theme && spec.theme !== "auto" ? spec.theme : "editorial") as ThemeTokens["id"],
        chartCount,
        lintSummary: {
          averageScore: 94,
          minScore: 94,
          errors: 0,
          warnings: 0,
          charts: spec.sections.flatMap((s, si) =>
            s.charts.map((c, ci) => ({
              sectionIndex: si,
              chartIndex: ci,
              title: c.title,
              score: 94,
              findings: [],
            })),
          ),
        },
      };
    },
    ...overrides,
  };
}

function createFakePiApi() {
  const tools = new Map<string, PiToolDefinition>();
  const commands = new Map<string, PiCommandOptions>();
  const api: PiExtensionAPI = {
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
    registerCommand(name, options) {
      commands.set(name, options);
    },
  };
  return { api, tools, commands };
}

describe("Pi 1.10.0 native extension", () => {
  it("registers 5 curated tools with promptSnippet/promptGuidelines and 2 commands with zero startup side effects", () => {
    const core = createFakeCore();
    const renderSpy = vi.spyOn(core, "renderChart");
    const listThemesSpy = vi.spyOn(core, "listThemes");

    const factory = createPressPlotPiExtension(core);
    expect(renderSpy).not.toHaveBeenCalled();
    expect(listThemesSpy).not.toHaveBeenCalled();

    const { api, tools, commands } = createFakePiApi();
    factory(api);

    expect(renderSpy).not.toHaveBeenCalled();
    expect(listThemesSpy).not.toHaveBeenCalled();

    expect([...tools.keys()]).toEqual([
      "pressplot_render",
      "pressplot_from_data",
      "pressplot_critique",
      "pressplot_recommend",
      "pressplot_report",
    ]);
    for (const tool of tools.values()) {
      expect(typeof tool.promptSnippet).toBe("string");
      expect(tool.promptSnippet.length).toBeGreaterThan(10);
      expect(Array.isArray(tool.promptGuidelines)).toBe(true);
      expect(tool.promptGuidelines.length).toBeGreaterThan(0);
    }

    expect([...commands.keys()]).toEqual(["pressplot-themes", "pressplot-lint"]);
  });

  it("always returns { content, details, isError } across success, errors, and abort signals", async () => {
    const core = createFakeCore({
      lintChart: () => {
        throw new PressPlotError("VALIDATION_ERROR", "Bad spec");
      },
    });
    const { api, tools } = createFakePiApi();
    createPressPlotPiExtension(core)(api);

    const renderTool = tools.get("pressplot_render")!;
    const okRes = await renderTool.execute("call-1", {
      spec: { type: "bar", title: "Growth up 25%", data: [{ x: "Q1", y: 10 }] },
    });
    expect(okRes.isError).toBe(false);
    expect(okRes.content[0]?.type).toBe("text");
    expect(okRes.details.score).toBe(94);
    expect(okRes.details.chartType).toBe("bar");

    const controller = new AbortController();
    controller.abort();
    const aborted = await renderTool.execute("call-2", { spec: {} }, controller.signal);
    expect(aborted.isError).toBe(true);
    expect(aborted.details.code).toBe("CANCELLED");

    const critiqueTool = tools.get("pressplot_critique")!;
    const errRes = await critiqueTool.execute("call-3", { spec: { type: "bar" } });
    expect(errRes.isError).toBe(true);
    expect(errRes.details.code).toBe("VALIDATION_ERROR");

    const fromDataTool = tools.get("pressplot_from_data")!;
    const missingData = await fromDataTool.execute("call-4", {});
    expect(missingData.isError).toBe(true);
    expect(missingData.details.code).toBe("VALIDATION_ERROR");

    const recTool = tools.get("pressplot_recommend")!;
    const recRes = await recTool.execute("call-5", {
      rows: [{ from: "A", to: "B", v: 5 }],
    });
    expect(recRes.isError).toBe(false);
    expect(recRes.details.topType).toBe("sankey");
  });

  it("handles /pressplot-themes and /pressplot-lint slash commands cleanly", async () => {
    const core = createFakeCore();
    const { api, commands } = createFakePiApi();
    createPressPlotPiExtension(core)(api);

    const notices: { msg: string; type?: string }[] = [];
    const ctx = {
      ui: {
        notify: (msg: string, type?: "info" | "warning" | "error") => {
          notices.push({ msg, type });
        },
      },
    };

    await commands.get("pressplot-themes")!.handler("", ctx);
    expect(notices[0]?.type).toBe("info");
    expect(notices[0]?.msg).toContain("editorial");

    await commands.get("pressplot-lint")!.handler("", ctx);
    expect(notices[1]?.type).toBe("warning");
    expect(notices[1]?.msg).toContain("Usage:");

    await commands.get("pressplot-lint")!.handler('{"type":"bar","title":"OK","data":[]}', ctx);
    expect(notices[2]?.type).toBe("info");
    expect(notices[2]?.msg).toContain("Score: 94/100");
  });

  it("enforces fail-closed WRITE_DISABLED when outputDir is unconfigured and routes writes via WriteSandbox when configured", async () => {
    const savedEnv = process.env.PRESSPLOT_OUTPUT_DIR;
    delete process.env.PRESSPLOT_OUTPUT_DIR;
    try {
      const sampleSpec: ReportSpec = {
        title: "Pi Report",
        sections: [{ title: "S1", charts: [{ type: "line", title: "L", data: [{ x: "1", y: 2 }] }] }],
      };

      // Unconfigured: must NEVER write to process.cwd(); fails closed with WRITE_DISABLED
      const core = createFakeCore();
      const unconfigured = createFakePiApi();
      createPressPlotPiExtension(core)(unconfigured.api);
      const unconfTool = unconfigured.tools.get("pressplot_report")!;
      expect(unconfTool.annotations?.readOnlyHint).toBe(false);

      const denied = await unconfTool.execute("call-1", {
        spec: sampleSpec,
        outputPath: "should-not-exist.html",
      });
      expect(denied.isError).toBe(true);
      expect(denied.details.code).toBe("WRITE_DISABLED");
      expect(fs.existsSync(path.resolve("should-not-exist.html"))).toBe(false);

      // Configured via options.outputDir: blocks traversal & non-.html, writes valid .html, enforces overwrite:false
      const outDir = makeTmpDir();
      const configured = createFakePiApi();
      createPressPlotPiExtension(core, { outputDir: outDir })(configured.api);
      const confTool = configured.tools.get("pressplot_report")!;

      const trav = await confTool.execute("call-2", {
        spec: sampleSpec,
        outputPath: "../escape.html",
      });
      expect(trav.isError).toBe(true);
      expect(trav.details.code).toBe("SANDBOX_VIOLATION");

      const badExt = await confTool.execute("call-3", {
        spec: sampleSpec,
        outputPath: "report.svg",
      });
      expect(badExt.isError).toBe(true);
      expect(badExt.details.code).toBe("SANDBOX_VIOLATION");

      const okWrite = await confTool.execute("call-4", {
        spec: sampleSpec,
        outputPath: "reports/pi.html",
      });
      expect(okWrite.isError).toBe(false);
      expect(okWrite.details.outputPath).toBe("reports/pi.html");
      expect(fs.existsSync(path.join(outDir, "reports/pi.html"))).toBe(true);
      const okPayload = JSON.parse(okWrite.content[0]!.text) as Record<string, unknown>;
      expect(okPayload.html).toBeUndefined();

      const dupWrite = await confTool.execute("call-5", {
        spec: sampleSpec,
        outputPath: "reports/pi.html",
      });
      expect(dupWrite.isError).toBe(true);
      expect(dupWrite.details.code).toBe("FILE_EXISTS");

      // Configured via PRESSPLOT_OUTPUT_DIR env var
      const envDir = makeTmpDir();
      process.env.PRESSPLOT_OUTPUT_DIR = envDir;
      const envRes = await unconfTool.execute("call-6", {
        spec: sampleSpec,
        outputPath: "env-report.html",
      });
      expect(envRes.isError).toBe(false);
      expect(fs.existsSync(path.join(envDir, "env-report.html"))).toBe(true);

      // Large inline HTML attaches sizeWarning
      const bigInline = createFakePiApi();
      createPressPlotPiExtension(
        createFakeCore({
          renderReport: () => {
            const html = `<!doctype html><html>${"z".repeat(20 * 1024)}</html>`;
            return {
              html,
              bytes: Buffer.byteLength(html, "utf8"),
              theme: "editorial",
              chartCount: 1,
              lintSummary: {
                averageScore: 95,
                minScore: 95,
                errors: 0,
                warnings: 0,
                charts: [],
              },
            };
          },
        }),
      )(bigInline.api);
      const inlineRes = await bigInline.tools.get("pressplot_report")!.execute("call-7", {
        spec: sampleSpec,
      });
      expect(inlineRes.isError).toBe(false);
      const inlinePayload = JSON.parse(inlineRes.content[0]!.text) as Record<string, unknown>;
      expect(typeof inlinePayload.sizeWarning).toBe("string");
      expect(String(inlinePayload.sizeWarning)).toContain("18 KiB");
    } finally {
      if (savedEnv === undefined) {
        delete process.env.PRESSPLOT_OUTPUT_DIR;
      } else {
        process.env.PRESSPLOT_OUTPUT_DIR = savedEnv;
      }
    }
  });
});

describe("extensions/pressplot.ts dual-path loader", () => {
  it("selects dist/pi/extension.js when present, otherwise src/pi/extension.ts", () => {
    const root = makeTmpDir();
    const srcSel = resolveExtensionEntry(root);
    expect(srcSel.target).toBe("src");
    expect(srcSel.entryPath).toBe(path.join(root, "src", "pi", "extension.ts"));

    const distFile = path.join(root, "dist", "pi", "extension.js");
    fs.mkdirSync(path.dirname(distFile), { recursive: true });
    fs.writeFileSync(distFile, "export default function ok() {}\n", "utf8");
    const distSel = resolveExtensionEntry(root);
    expect(distSel.target).toBe("dist");
    expect(distSel.entryPath).toBe(distFile);
  });

  it("loads dist/ extension and NEVER swallows real dist/ errors by falling back to src/", async () => {
    const badRoot = makeTmpDir();
    const badDistFile = path.join(badRoot, "dist", "pi", "extension.js");
    const badSrcFile = path.join(badRoot, "src", "pi", "extension.ts");
    fs.mkdirSync(path.dirname(badDistFile), { recursive: true });
    fs.mkdirSync(path.dirname(badSrcFile), { recursive: true });

    // Valid src/ fallback must NOT be loaded if dist/ throws!
    fs.writeFileSync(badSrcFile, "export default function srcFallback() {}\n", "utf8");
    fs.writeFileSync(badDistFile, "throw new Error('BOOM_FROM_DIST');\n", "utf8");

    await expect(loadPressPlotExtension(badRoot)).rejects.toThrow("BOOM_FROM_DIST");

    // Separate dir avoids Node ESM module-cache hit on identical URL.
    const goodRoot = makeTmpDir();
    const goodDistFile = path.join(goodRoot, "dist", "pi", "extension.js");
    fs.mkdirSync(path.dirname(goodDistFile), { recursive: true });
    fs.writeFileSync(goodDistFile, "export default function distOk(pi) { pi.ok = true; }\n", "utf8");
    const loaded = await loadPressPlotExtension(goodRoot);
    const bag: Record<string, unknown> = {};
    await loaded(bag);
    expect(bag.ok).toBe(true);
  });
});
