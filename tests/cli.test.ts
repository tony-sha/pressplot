import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCliApp,
  MAX_CLI_INPUT_BYTES,
  MAX_CLI_REPORT_INPUT_BYTES,
  parseCliArgs,
  type CliIO,
} from "../src/cli/index.js";
import {
  PressPlotError,
  type ChartSpec,
  type ExampleEntry,
  type LintReport,
  type PressPlotCore,
  type RenderResult,
  type ReportResult,
  type ReportSpec,
  type ThemeMeta,
  type ThemeTokens,
} from "../src/types/index.js";

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pressplot-cli-test-"));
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
  const defaultLint: LintReport = {
    score: 95,
    passed: true,
    errorCount: 0,
    warningCount: 0,
    infoCount: 0,
    findings: [],
  };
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
    palette: ["#C8102E", "#1B6B5A"],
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
    {
      id: "blueprint",
      name: "Blueprint",
      category: "dark",
      styleKind: "blueprint",
      summary: "Cyanotype drafting grid",
      isDark: true,
      paper: "#0D2D59",
      ink: "#F0F6FF",
      accent: "#FBBF24",
      palette: ["#FBBF24"],
      recommendedPair: "architect",
      supportsHatch: true,
      supportsGlow: false,
      supportsGrain: false,
    },
  ];
  const examples: ExampleEntry[] = [
    {
      id: "sankey-tokens",
      title: "Token flow across stages",
      chartType: "sankey",
      category: "bespoke",
      defaultTheme: "monocle",
      darkPairTheme: "instrument",
      description: "Multi-stage token flow conservation",
      spec: {
        type: "sankey",
        title: "Token flow across stages",
        sourceField: "from",
        targetField: "to",
        valueField: "v",
        data: [{ from: "Prompt", to: "Core", v: 100 }],
      },
    },
  ];

  const makeRenderResult = (
    spec: ChartSpec,
    format: "svg" | "html" = "svg",
    theme: ThemeTokens["id"] = "editorial",
  ): RenderResult => {
    const content =
      format === "html"
        ? `<!doctype html><html><title>${spec.title}</title><body><svg data-theme="${theme}"></svg></body></html>`
        : `<svg data-type="${spec.type}" data-theme="${theme}"><title>${spec.title}</title></svg>`;
    return {
      format,
      content,
      svg: `<svg data-type="${spec.type}" data-theme="${theme}"></svg>`,
      ...(format === "html" ? { html: content } : {}),
      width: 800,
      height: 500,
      theme,
      chartType: spec.type,
      adaptiveDark: false,
      lint: defaultLint,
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
      bytes: Buffer.byteLength(content, "utf8"),
      idPrefix: "pp-12345678",
    };
  };

  return {
    version: "0.1.0",
    renderChart: (spec, opts) =>
      makeRenderResult(
        spec,
        opts?.format ?? "svg",
        (opts?.theme && opts.theme !== "auto" ? opts.theme : "editorial") as ThemeTokens["id"],
      ),
    renderFromCsv: (_csv, opts) =>
      makeRenderResult(
        {
          type: opts?.spec?.type ?? "bar",
          title: opts?.spec?.title ?? "CSV chart",
          data: [{ a: 1 }],
        },
        opts?.format ?? "svg",
        (opts?.theme && opts.theme !== "auto" ? opts.theme : "editorial") as ThemeTokens["id"],
      ),
    parseCsv: () => ({
      headers: ["x", "y"],
      rows: [{ x: "A", y: 1 }],
      rowCount: 1,
      columnCount: 2,
      delimiter: ",",
      warnings: [],
    }),
    lintChart: () => defaultLint,
    recommendChart: () => ({ recommendations: [], columnRoles: {} }),
    listThemes: () => themes,
    getTheme: () => mockTheme,
    listExamples: () => examples,
    getExample: (id) => examples.find((e) => e.id === id),
    renderReport: (spec: ReportSpec): ReportResult => {
      const chartCount = spec.sections.reduce((acc, s) => acc + s.charts.length, 0);
      const html = `<!doctype html><html data-theme="${spec.theme ?? "editorial"}" data-layout="${spec.layout ?? "tabs"}" data-switch="${spec.themeSwitch ?? "pair"}"><title>${spec.title}</title><body>${chartCount} plates</body></html>`;
      return {
        html,
        bytes: Buffer.byteLength(html, "utf8"),
        theme: (spec.theme && spec.theme !== "auto" ? spec.theme : "editorial") as ThemeTokens["id"],
        chartCount,
        lintSummary: {
          averageScore: 96,
          minScore: 96,
          errors: 0,
          warnings: 0,
          charts: spec.sections.flatMap((s, si) =>
            s.charts.map((c, ci) => ({
              sectionIndex: si,
              chartIndex: ci,
              title: c.title,
              score: 96,
              findings: [],
            })),
          ),
        },
      };
    },
    ...overrides,
  };
}

function createBufferIO(stdinText = "") {
  let out = "";
  let err = "";
  const io: CliIO = {
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    readStdin: async () => Buffer.from(stdinText, "utf8"),
    stdinStream: new PassThrough(),
    stdoutStream: new PassThrough(),
    waitForMcpClose: false,
  };
  return {
    io,
    getStdout: () => out,
    getStderr: () => err,
  };
}

describe("CLI args parser", () => {
  it("parses command, positionals, short alias, equals flags, and boolean flags", () => {
    const parsed = parseCliArgs([
      "render",
      "spec.json",
      "-o",
      "out.svg",
      "--theme=blueprint",
      "--width",
      "960",
      "--adaptive",
      "--strict",
    ]);
    expect(parsed.command).toBe("render");
    expect(parsed.positionals).toEqual(["spec.json"]);
    expect(parsed.flags.get("output")).toBe("out.svg");
    expect(parsed.flags.get("theme")).toBe("blueprint");
    expect(parsed.flags.get("width")).toBe("960");
    expect(parsed.flags.get("adaptive")).toBe(true);
    expect(parsed.flags.get("strict")).toBe(true);
  });

  it("treats standalone '-' as stdin positional argument", () => {
    const parsed = parseCliArgs(["render", "-", "--format", "html"]);
    expect(parsed.command).toBe("render");
    expect(parsed.positionals).toEqual(["-"]);
    expect(parsed.flags.get("format")).toBe("html");
  });
});

describe("CLI commands", () => {
  it("prints version and help", async () => {
    const core = createFakeCore();
    const vBuf = createBufferIO();
    const vApp = createCliApp(core, vBuf.io);
    expect(await vApp.run(["--version"])).toBe(0);
    expect(vBuf.getStdout().trim()).toBe("0.1.0");

    const hBuf = createBufferIO();
    const hApp = createCliApp(core, hBuf.io);
    expect(await hApp.run(["--help"])).toBe(0);
    expect(hBuf.getStdout()).toContain("pressplot render");
    expect(hBuf.getStdout()).toContain("pressplot report");
    expect(hBuf.getStdout()).toContain("pressplot gallery --out <dir> [--pairs]");
  });

  it("renders spec from stdin and writes output file from -o", async () => {
    const dir = makeTmpDir();
    const outFile = path.join(dir, "nested", "chart.svg");
    const spec: ChartSpec = {
      type: "line",
      title: "Latency dropped 62%",
      x: "date",
      y: "ms",
      data: [{ date: "2026-01", ms: 42 }],
    };
    const core = createFakeCore();
    const buf = createBufferIO(JSON.stringify(spec));
    const app = createCliApp(core, buf.io);
    const code = await app.run([
      "render",
      "-",
      "-o",
      outFile,
      "--theme",
      "kyoto",
      "--format",
      "svg",
      "--width",
      "900",
      "--height",
      "520",
      "--adaptive",
    ]);
    expect(code).toBe(0);
    const svg = fs.readFileSync(outFile, "utf8");
    expect(svg).toContain('data-type="line"');
    expect(svg).toContain('data-theme="kyoto"');
  });

  it("exits with code 2 when --strict encounters linter errors", async () => {
    const failingCore = createFakeCore({
      renderChart: (spec) => ({
        format: "svg",
        content: "<svg></svg>",
        svg: "<svg></svg>",
        width: 800,
        height: 500,
        theme: "editorial",
        chartType: spec.type,
        adaptiveDark: false,
        lint: {
          score: 50,
          passed: false,
          errorCount: 1,
          warningCount: 0,
          infoCount: 0,
          findings: [
            {
              ruleId: "truncated-bar-baseline",
              severity: "error",
              message: "Bar baseline must start at zero",
            },
          ],
        },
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
        bytes: 11,
        idPrefix: "pp-00000000",
      }),
    });
    const buf = createBufferIO(
      JSON.stringify({ type: "bar", title: "Bad", data: [{ x: "A", y: 10 }] }),
    );
    const app = createCliApp(failingCore, buf.io);
    const code = await app.run(["render", "-", "--strict"]);
    expect(code).toBe(2);
    expect(buf.getStderr()).toContain("truncated-bar-baseline");
    expect(buf.getStdout()).toBe("");
  });

  it("rejects input payloads larger than 2 MiB with exit code 1", async () => {
    const dir = makeTmpDir();
    const bigFile = path.join(dir, "huge.json");
    fs.writeFileSync(bigFile, "x".repeat(MAX_CLI_INPUT_BYTES + 10), "utf8");
    const buf = createBufferIO();
    const app = createCliApp(createFakeCore(), buf.io);
    const code = await app.run(["render", bigFile]);
    expect(code).toBe(1);
    expect(buf.getStderr()).toContain("PAYLOAD_TOO_LARGE");
  });

  it("supports from-csv with tab delimiter and overrides", async () => {
    let capturedOpts: Parameters<PressPlotCore["renderFromCsv"]>[1];
    const core = createFakeCore({
      renderFromCsv: (csv, opts) => {
        capturedOpts = opts;
        expect(csv).toContain("a\tb");
        return {
          format: "svg",
          content: "<svg>ok</svg>",
          svg: "<svg>ok</svg>",
          width: 800,
          height: 500,
          theme: "blueprint",
          chartType: "dumbbell",
          adaptiveDark: false,
          lint: {
            score: 100,
            passed: true,
            errorCount: 0,
            warningCount: 0,
            infoCount: 0,
            findings: [],
          },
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
          bytes: 13,
          idPrefix: "pp-11111111",
        };
      },
    });
    const buf = createBufferIO("a\tb\tc\n1\t2\t3\n");
    const app = createCliApp(core, buf.io);
    const code = await app.run([
      "from-csv",
      "-",
      "--type",
      "dumbbell",
      "--delimiter",
      "tab",
      "--x",
      "a",
      "--y",
      "b",
      "--y-start",
      "c",
      "--series",
      "grp",
      "--title",
      "Gap narrowed 40%",
      "--subtitle",
      "Latency (ms)",
      "--source",
      "Bench",
      "--theme",
      "blueprint",
    ]);
    expect(code).toBe(0);
    expect(buf.getStdout()).toContain("<svg>ok</svg>");
    expect(capturedOpts?.csv?.delimiter).toBe("\t");
    expect(capturedOpts?.spec?.type).toBe("dumbbell");
    expect(capturedOpts?.spec?.yStart).toBe("c");
    expect(capturedOpts?.spec?.series).toBe("grp");
    expect(capturedOpts?.spec?.title).toBe("Gap narrowed 40%");
    expect(capturedOpts?.theme).toBe("blueprint");
  });

  it("runs lint in text and --json modes", async () => {
    const core = createFakeCore();
    const specText = JSON.stringify({ type: "bar", title: "Clean", data: [{ x: "A", y: 1 }] });

    const textBuf = createBufferIO(specText);
    expect(await createCliApp(core, textBuf.io).run(["lint", "-"])).toBe(0);
    expect(textBuf.getStdout()).toContain("Score: 95/100 (PASS");

    const jsonBuf = createBufferIO(specText);
    expect(await createCliApp(core, jsonBuf.io).run(["lint", "-", "--json"])).toBe(0);
    expect(JSON.parse(jsonBuf.getStdout()).score).toBe(95);
  });

  it("lists themes in text and --json modes", async () => {
    const core = createFakeCore();
    const textBuf = createBufferIO();
    expect(await createCliApp(core, textBuf.io).run(["themes"])).toBe(0);
    expect(textBuf.getStdout()).toContain("editorial");
    expect(textBuf.getStdout()).toContain("blueprint");

    const jsonBuf = createBufferIO();
    expect(await createCliApp(core, jsonBuf.io).run(["themes", "--json"])).toBe(0);
    const parsed = JSON.parse(jsonBuf.getStdout()) as ThemeMeta[];
    expect(parsed).toHaveLength(2);
  });

  it("generates gallery --pairs with -light/-dark SVGs and GitHub <picture> snippet", async () => {
    const outDir = makeTmpDir();
    const buf = createBufferIO();
    const app = createCliApp(createFakeCore(), buf.io);
    const code = await app.run(["gallery", "--out", outDir, "--pairs"]);
    expect(code).toBe(0);

    const lightSvg = fs.readFileSync(path.join(outDir, "sankey-tokens-light.svg"), "utf8");
    const darkSvg = fs.readFileSync(path.join(outDir, "sankey-tokens-dark.svg"), "utf8");
    expect(lightSvg).toContain('data-theme="monocle"');
    expect(darkSvg).toContain('data-theme="instrument"');

    const stdout = buf.getStdout();
    expect(stdout).toContain("<picture>");
    expect(stdout).toContain('prefers-color-scheme: dark');
    expect(stdout).toContain('srcset="sankey-tokens-dark.svg"');
    expect(stdout).toContain('srcset="sankey-tokens-light.svg"');
    expect(stdout).toContain('alt="Token flow across stages"');
  });

  it("returns exit code 1 for unknown command and surfaces PressPlotError details", async () => {
    const buf = createBufferIO();
    const app = createCliApp(
      createFakeCore({
        renderChart: () => {
          throw new PressPlotError("SANKEY_CYCLE", "Cycle detected", { rowIndex: 3 });
        },
      }),
      buf.io,
    );
    expect(await app.run(["nonexistent"])).toBe(1);
    expect(buf.getStderr()).toContain("Unknown command");

    const errBuf = createBufferIO(
      JSON.stringify({ type: "sankey", title: "Cycle", data: [] }),
    );
    expect(await createCliApp(
      createFakeCore({
        renderChart: () => {
          throw new PressPlotError("SANKEY_CYCLE", "Cycle detected", { rowIndex: 3 });
        },
      }),
      errBuf.io,
    ).run(["render", "-"])).toBe(1);
    expect(errBuf.getStderr()).toContain("[SANKEY_CYCLE] (row 3)");
  });

  it("starts and closes mcp subcommand cleanly", async () => {
    const buf = createBufferIO();
    const app = createCliApp(createFakeCore(), buf.io);
    const code = await app.run(["mcp"]);
    expect(code).toBe(0);
  });

  it("parses pressplot report flags, streams HTML to stdout, and writes summary to stderr with -o", async () => {
    const parsed = parseCliArgs([
      "report",
      "brief.json",
      "-o",
      "out/report.html",
      "--theme",
      "blueprint",
      "--layout",
      "scroll",
      "--theme-switch",
      "none",
      "--strict",
    ]);
    expect(parsed.command).toBe("report");
    expect(parsed.positionals).toEqual(["brief.json"]);
    expect(parsed.flags.get("output")).toBe("out/report.html");
    expect(parsed.flags.get("theme")).toBe("blueprint");
    expect(parsed.flags.get("layout")).toBe("scroll");
    expect(parsed.flags.get("theme-switch")).toBe("none");
    expect(parsed.flags.get("strict")).toBe(true);

    const spec: ReportSpec = {
      title: "Quarterly Brief",
      sections: [
        {
          title: "Overview",
          charts: [{ type: "line", title: "Latency", data: [{ x: "Q1", y: 20 }] }],
        },
      ],
    };

    // stdout mode (no -o)
    const stdoutBuf = createBufferIO(JSON.stringify(spec));
    const stdoutCode = await createCliApp(createFakeCore(), stdoutBuf.io).run([
      "report",
      "-",
      "--theme",
      "kyoto",
      "--layout",
      "scroll",
      "--theme-switch",
      "none",
    ]);
    expect(stdoutCode).toBe(0);
    expect(stdoutBuf.getStdout()).toContain('data-theme="kyoto"');
    expect(stdoutBuf.getStdout()).toContain('data-layout="scroll"');
    expect(stdoutBuf.getStdout()).toContain('data-switch="none"');
    expect(stdoutBuf.getStderr()).toBe("");

    // file output mode (-o) with concise stderr summary
    const dir = makeTmpDir();
    const outFile = path.join(dir, "reports", "brief.html");
    const fileBuf = createBufferIO(JSON.stringify(spec));
    const fileCode = await createCliApp(createFakeCore(), fileBuf.io).run([
      "report",
      "-",
      "-o",
      outFile,
    ]);
    expect(fileCode).toBe(0);
    expect(fileBuf.getStdout()).toBe("");
    expect(fs.readFileSync(outFile, "utf8")).toContain("Quarterly Brief");
    expect(fileBuf.getStderr()).toContain("1 plate(s)");
    expect(fileBuf.getStderr()).toContain("96/100");
    expect(fileBuf.getStderr()).toContain("bytes");
  });

  it("allows up to 4 MiB stdin for pressplot report while keeping render capped at 2 MiB", async () => {
    const padSize = MAX_CLI_INPUT_BYTES + 256 * 1024; // ~2.25 MiB (between 2 MiB and 4 MiB)
    expect(padSize).toBeLessThan(MAX_CLI_REPORT_INPUT_BYTES);
    const largeReportJson = JSON.stringify({
      title: "Large Report",
      subtitle: "a".repeat(padSize),
      sections: [
        {
          title: "S1",
          charts: [{ type: "bar", title: "C1", data: [{ x: "A", y: 1 }] }],
        },
      ],
    });

    const seenMaxBytes: Array<number | undefined> = [];
    const customReportIO: CliIO = {
      stdout: () => {},
      stderr: () => {},
      readStdin: async (maxBytes) => {
        seenMaxBytes.push(maxBytes);
        return Buffer.from(largeReportJson, "utf8");
      },
    };
    const reportCode = await createCliApp(createFakeCore(), customReportIO).run(["report", "-"]);
    expect(reportCode).toBe(0);
    expect(seenMaxBytes[0]).toBe(MAX_CLI_REPORT_INPUT_BYTES);

    // Same payload rejected for single-chart render (> 2 MiB)
    let renderErr = "";
    const customRenderIO: CliIO = {
      stdout: () => {},
      stderr: (t) => {
        renderErr += t;
      },
      readStdin: async (maxBytes) => {
        seenMaxBytes.push(maxBytes);
        return Buffer.from(largeReportJson, "utf8");
      },
    };
    const renderCode = await createCliApp(createFakeCore(), customRenderIO).run(["render", "-"]);
    expect(renderCode).toBe(1);
    expect(seenMaxBytes[1]).toBe(MAX_CLI_INPUT_BYTES);
    expect(renderErr).toContain("PAYLOAD_TOO_LARGE");

    // > 4 MiB rejected for report too
    const dir = makeTmpDir();
    const hugeReport = path.join(dir, "huge-report.json");
    fs.writeFileSync(hugeReport, "x".repeat(MAX_CLI_REPORT_INPUT_BYTES + 16), "utf8");
    const overBuf = createBufferIO();
    const overCode = await createCliApp(createFakeCore(), overBuf.io).run(["report", hugeReport]);
    expect(overCode).toBe(1);
    expect(overBuf.getStderr()).toContain("PAYLOAD_TOO_LARGE");
  });

  it("exits with code 2 when pressplot report --strict sees lintSummary.errors > 0 and rejects invalid flags", async () => {
    const failingCore = createFakeCore({
      renderReport: () => ({
        html: "<!doctype html><html></html>",
        bytes: 28,
        theme: "editorial",
        chartCount: 1,
        lintSummary: {
          averageScore: 60,
          minScore: 60,
          errors: 1,
          warnings: 0,
          charts: [
            {
              sectionIndex: 0,
              chartIndex: 0,
              title: "Truncated bar",
              score: 60,
              findings: [
                {
                  ruleId: "truncated-bar-baseline",
                  severity: "error",
                  message: "Bar baseline must start at zero",
                },
              ],
            },
          ],
        },
      }),
    });

    const specJson = JSON.stringify({
      title: "Bad Report",
      sections: [{ title: "S1", charts: [{ type: "bar", title: "B", data: [] }] }],
    });
    const strictBuf = createBufferIO(specJson);
    const strictCode = await createCliApp(failingCore, strictBuf.io).run(["report", "-", "--strict"]);
    expect(strictCode).toBe(2);
    expect(strictBuf.getStdout()).toBe("");
    expect(strictBuf.getStderr()).toContain("truncated-bar-baseline");

    const badLayoutBuf = createBufferIO(specJson);
    const badLayoutCode = await createCliApp(createFakeCore(), badLayoutBuf.io).run([
      "report",
      "-",
      "--layout",
      "grid",
    ]);
    expect(badLayoutCode).toBe(1);
    expect(badLayoutBuf.getStderr()).toContain("VALIDATION_ERROR");

    const badSwitchBuf = createBufferIO(specJson);
    const badSwitchCode = await createCliApp(createFakeCore(), badSwitchBuf.io).run([
      "report",
      "-",
      "--theme-switch",
      "rainbow",
    ]);
    expect(badSwitchCode).toBe(1);
    expect(badSwitchBuf.getStderr()).toContain("VALIDATION_ERROR");
  });
});
