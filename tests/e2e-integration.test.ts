import { describe, it, expect } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  pressPlotCore,
  renderChart,
  renderFromCsv,
  renderReport,
  listExamples,
  listThemes,
  getTheme,
  renderSlopBeforeExample,
  VERSION,
  CHART_TYPES,
  type ReportSpec,
} from "../src/index.js";
import { loadPressPlotExtension } from "../extensions/pressplot.js";
import type {
  PiCommandDefinition,
  PiExtensionAPI,
  PiToolDefinition,
} from "../src/pi/types.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI_BIN = path.join(REPO_ROOT, "dist", "cli", "index.js");

function runCli(args: string[], input?: string) {
  return spawnSync(process.execPath, [CLI_BIN, ...args], {
    input,
    encoding: "utf8",
    timeout: 15_000,
  });
}

describe("Wave-3 Full-Stack E2E Integration", () => {
  it("exports unified browser-safe pressPlotCore with all 17 charts and 9+1 themes", () => {
    expect(VERSION).toBe("0.2.1");
    expect(pressPlotCore.version).toBe("0.2.1");
    expect(listThemes()).toHaveLength(10); // 9 concrete + auto
    expect(getTheme("editorial").id).toBe("editorial");
    expect(getTheme("auto").id).toBe("editorial");

    const examples = listExamples();
    expect(examples.length).toBeGreaterThanOrEqual(17);

    const renderedTypes = new Set<string>();
    for (const ex of examples) {
      const svgRes = renderChart(ex.spec, { format: "svg" });
      expect(svgRes.format).toBe("svg");
      expect(svgRes.svg).toContain("<svg");
      expect(svgRes.svg).toContain("</svg>");
      expect(svgRes.bytes).toBeGreaterThan(200);
      expect(svgRes.idPrefix).toMatch(/^pp-[0-9a-f]{8}$/);
      expect(svgRes.lint.passed).toBe(true);

      // Byte-for-byte determinism check
      const svgRes2 = renderChart(ex.spec, { format: "svg" });
      expect(svgRes2.svg).toBe(svgRes.svg);

      renderedTypes.add(ex.chartType);
    }

    for (const ct of CHART_TYPES) {
      expect(renderedTypes.has(ct)).toBe(true);
    }

    // HTML format wrapping check on a bespoke chart
    const sankey = examples.find((e) => e.chartType === "sankey")!;
    const htmlRes = renderChart(sankey.spec, {
      format: "html",
      theme: "monocle",
      includeDataPayload: true,
    });
    expect(htmlRes.format).toBe("html");
    expect(htmlRes.html).toContain("<!DOCTYPE html>");
    expect(htmlRes.html).toContain("Content-Security-Policy");
    expect(htmlRes.html).toContain("<svg");

    // Hero before SVG
    const beforeSvg = renderSlopBeforeExample();
    expect(beforeSvg).toContain("<svg");
    expect(beforeSvg).toContain("</svg>");

    // renderFromCsv direct + auto
    const csv = "month,revenue\n2026-01-01,120\n2026-02-01,150\n2026-03-01,195\n";
    const csvRes = renderFromCsv(csv, {
      theme: "kyoto",
      spec: { title: "Revenue grew 62% in Q1", source: "Internal Ledger" },
    });
    expect(csvRes.svg).toContain("<svg");
    expect(csvRes.theme).toBe("kyoto");
  });

  it("runs real CLI binary end-to-end (version, themes, render SVG/HTML, from-csv, lint, gallery)", () => {
    expect(fs.existsSync(CLI_BIN)).toBe(true);

    const ver = runCli(["--version"]);
    expect(ver.status).toBe(0);
    expect(ver.stdout.trim()).toBe("0.2.1");

    const themes = runCli(["themes", "--json"]);
    expect(themes.status).toBe(0);
    const parsedThemes = JSON.parse(themes.stdout) as Array<{ id: string }>;
    expect(parsedThemes.map((t) => t.id)).toContain("blueprint");
    expect(parsedThemes.map((t) => t.id)).toContain("phosphor");

    const ex = listExamples().find((e) => e.chartType === "bar")!;
    const renderSvg = runCli(["render", "-", "--theme", "architect"], JSON.stringify(ex.spec));
    expect(renderSvg.status).toBe(0);
    expect(renderSvg.stdout).toContain("<svg");
    expect(renderSvg.stdout).toContain("</svg>");

    const renderHtml = runCli(
      ["render", "-", "--theme", "instrument", "--format", "html"],
      JSON.stringify(ex.spec),
    );
    expect(renderHtml.status).toBe(0);
    expect(renderHtml.stdout).toContain("<!DOCTYPE html>");

    const csv = "region,cost\nNorth,42\nSouth,68\nWest,55\n";
    const fromCsv = runCli([
      "from-csv",
      "-",
      "--type",
      "bar",
      "--x",
      "region",
      "--y",
      "cost",
      "--title",
      "South leads regional cost",
      "--theme",
      "editorial",
    ], csv);
    expect(fromCsv.status).toBe(0);
    expect(fromCsv.stdout).toContain("<svg");

    const lintOk = runCli(["lint", "-", "--json"], JSON.stringify(ex.spec));
    expect(lintOk.status).toBe(0);
    const report = JSON.parse(lintOk.stdout) as { passed: boolean; score: number };
    expect(report.passed).toBe(true);
    expect(report.score).toBeGreaterThanOrEqual(70);

    const badBar = { ...ex.spec, yAxis: { includeZero: false, min: 10 } };
    const lintFail = runCli(["lint", "-", "--json"], JSON.stringify(badBar));
    expect(lintFail.status).toBe(2);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pressplot-cli-e2e-"));
    try {
      const gal = runCli(["gallery", "--out", tmpDir, "--pairs"]);
      expect(gal.status).toBe(0);
      expect(fs.existsSync(path.join(tmpDir, "sankey-light.svg"))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, "sankey-dark.svg"))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("runs real MCP stdio child process in NDJSON mode across all tools and sandbox writes", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pressplot-mcp-e2e-"));
    try {
      const child = spawn(process.execPath, [CLI_BIN, "mcp", "--output-dir", outDir], {
        stdio: ["pipe", "pipe", "pipe"],
      });

      const responses = new Map<number, Record<string, unknown>>();
      let buf = "";
      const waiters: Array<() => void> = [];

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buf += chunk;
        let idx = buf.indexOf("\n");
        while (idx !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line.length > 0) {
            const msg = JSON.parse(line) as Record<string, unknown>;
            if (typeof msg.id === "number") {
              responses.set(msg.id, msg);
              while (waiters.length > 0) {
                waiters.shift()?.();
              }
            }
          }
          idx = buf.indexOf("\n");
        }
      });

      const request = async (id: number, method: string, params?: unknown) => {
        const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
        child.stdin.write(`${payload}\n`);
        while (!responses.has(id)) {
          await new Promise<void>((resolve) => waiters.push(resolve));
        }
        return responses.get(id)!;
      };

      const init = await request(1, "initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest-e2e", version: "1.0.0" },
      });
      expect((init.result as { serverInfo?: { name: string } }).serverInfo?.name).toBe("pressplot");

      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

      const toolsRes = await request(2, "tools/list");
      const tools = (toolsRes.result as { tools: Array<{ name: string }> }).tools;
      expect(tools.map((t) => t.name).sort()).toEqual([
        "pressplot_critique",
        "pressplot_examples",
        "pressplot_from_data",
        "pressplot_recommend",
        "pressplot_render",
        "pressplot_report",
        "pressplot_themes",
      ]);

      const chordEx = listExamples().find((e) => e.chartType === "chord")!;
      const renderRes = await request(3, "tools/call", {
        name: "pressplot_render",
        arguments: {
          spec: chordEx.spec,
          theme: "blueprint",
          outputPath: "chord.svg",
        },
      });
      const renderContent = JSON.parse(
        (renderRes.result as { content: Array<{ text: string }> }).content[0]!.text,
      ) as { outputPath: string; bytes: number; score: number };
      expect(renderContent.outputPath).toContain("chord.svg");
      expect(renderContent.bytes).toBeGreaterThan(200);
      expect(fs.existsSync(path.join(outDir, "chord.svg"))).toBe(true);

      const themesCall = await request(4, "tools/call", {
        name: "pressplot_themes",
        arguments: {},
      });
      expect((themesCall.result as { isError?: boolean }).isError).toBeFalsy();

      const examplesCall = await request(5, "tools/call", {
        name: "pressplot_examples",
        arguments: {},
      });
      expect((examplesCall.result as { isError?: boolean }).isError).toBeFalsy();

      child.stdin.end();
      await new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
      });
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("loads real Pi extension entrypoint via extensions/pressplot.ts and executes all 5 tools & 2 commands", async () => {
    const factory = await loadPressPlotExtension(REPO_ROOT);
    const tools = new Map<string, PiToolDefinition>();
    const commands = new Map<string, PiCommandDefinition>();

    const mockApi: PiExtensionAPI = {
      registerTool(def) {
        tools.set(def.name, def);
      },
      registerCommand(name, def) {
        commands.set(name, def);
      },
    };

    await factory(mockApi);
    expect([...tools.keys()].sort()).toEqual([
      "pressplot_critique",
      "pressplot_from_data",
      "pressplot_recommend",
      "pressplot_render",
      "pressplot_report",
    ]);
    expect([...commands.keys()].sort()).toEqual([
      "pressplot-lint",
      "pressplot-themes",
    ]);

    for (const tool of tools.values()) {
      expect(tool.promptSnippet).toBeTruthy();
      expect(tool.promptGuidelines?.length).toBeGreaterThan(0);
    }

    const sunEx = listExamples().find((e) => e.chartType === "sunburst")!;
    const renderOut = await tools.get("pressplot_render")!.execute("call-1", {
      spec: sunEx.spec,
      theme: "botanical",
    });
    expect(renderOut.isError).toBe(false);
    const payload = JSON.parse(renderOut.content[0]!.text) as { content: string; theme: string };
    expect(payload.theme).toBe("botanical");
    expect(payload.content).toContain("<svg");

    const fromDataOut = await tools.get("pressplot_from_data")!.execute("call-2", {
      csv: "team,score\nCore,88\nPlatform,76\nUI,92\n",
      type: "bar",
      spec: { x: "team", y: "score", title: "UI leads internal score" },
    });
    expect(fromDataOut.isError).toBe(false);

    const critiqueOut = await tools.get("pressplot_critique")!.execute("call-3", {
      spec: sunEx.spec,
    });
    expect(critiqueOut.isError).toBe(false);

    const recOut = await tools.get("pressplot_recommend")!.execute("call-4", {
      rows: [
        { source: "A", target: "B", value: 10 },
        { source: "B", target: "C", value: 8 },
      ],
    });
    expect(recOut.isError).toBe(false);

    const notifications: Array<{ msg: string; level?: string }> = [];
    const ctx = {
      ui: {
        notify(msg: string, level?: "info" | "warning" | "error") {
          notifications.push({ msg, level });
        },
      },
    };
    await commands.get("pressplot-themes")!.handler("", ctx);
    expect(notifications.length).toBe(1);
    expect(notifications[0]!.msg).toContain("editorial");
    expect(notifications[0]!.msg).toContain("phosphor");

    await commands.get("pressplot-lint")!.handler(JSON.stringify(sunEx.spec), ctx);
    expect(notifications.length).toBe(2);
    expect(notifications[1]!.msg).toContain("Score:");
  });

  it("runs real renderReport() end-to-end across core, CLI, MCP stdio sandbox, and Pi extension WriteSandbox", async () => {
    const lineEx = listExamples().find((e) => e.chartType === "line")!;
    const sankeyEx = listExamples().find((e) => e.chartType === "sankey")!;
    const marimekkoEx = listExamples().find((e) => e.chartType === "marimekko")!;

    const reportSpec: ReportSpec = {
      kicker: "SYNTHETIC BRIEF · 合成简报",
      title: "Platform Reliability & Flow Digest / 平台稳定性与流转摘要",
      subtitle: "4-plate publication report with duplicate ChartSpec regression check",
      theme: "editorial",
      themeSwitch: "pair",
      layout: "tabs",
      meta: [
        { label: "Period", value: "2026 Q1" },
        { label: "Source", value: "Synthetic fixture" },
      ],
      kpis: [
        { label: "Availability", value: "99.94%", delta: "+0.08%", trend: "positive" },
        { label: "P95 Latency", value: "24 ms", delta: "-11%", trend: "positive" },
      ],
      sections: [
        {
          id: "core-trend",
          title: "核心趋势 · Core Trend",
          charts: [lineEx.spec],
          callout: { title: "Key finding", body: "Latency dropped steadily across quarters." },
        },
        {
          id: "flow-mix",
          title: "流转与结构 · Flow & Mix",
          charts: [sankeyEx.spec, marimekkoEx.spec],
        },
        {
          id: "duplicate-check",
          title: "重复图版 · Duplicate ID Guard",
          charts: [lineEx.spec],
        },
      ],
      footer: { source: "PressPlot synthetic E2E dataset", note: "Zero internal data" },
    };

    // 1. Core API contract (required renderReport + determinism)
    expect(pressPlotCore.renderReport).toBe(renderReport);
    const coreRep1 = pressPlotCore.renderReport(reportSpec);
    const coreRep2 = pressPlotCore.renderReport(reportSpec);
    expect(coreRep1.html).toBe(coreRep2.html);
    expect(coreRep1.chartCount).toBe(4);
    expect(coreRep1.html).toContain("<!DOCTYPE html>");
    expect(coreRep1.html).toContain("Content-Security-Policy");
    expect(coreRep1.html).not.toMatch(/\.innerHTML\s*=/);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pressplot-report-e2e-"));
    try {
      // 2. Real CLI `pressplot report`
      const cliOutPath = path.join(tmpDir, "cli-report.html");
      const cliRes = runCli(
        [
          "report",
          "-",
          "--theme",
          "editorial",
          "--layout",
          "tabs",
          "--theme-switch",
          "pair",
          "--strict",
          "-o",
          cliOutPath,
        ],
        JSON.stringify(reportSpec),
      );
      expect(cliRes.status).toBe(0);
      expect(fs.existsSync(cliOutPath)).toBe(true);
      const cliHtml = fs.readFileSync(cliOutPath, "utf8");
      expect(cliHtml).toBe(coreRep1.html);
      expect(cliRes.stderr).toContain("Report written: 4 plate(s)");

      // 3. Real MCP stdio child process (`pressplot_report` + `--output-dir` sandbox)
      const mcpOutDir = path.join(tmpDir, "mcp-out");
      fs.mkdirSync(mcpOutDir, { recursive: true });
      const child = spawn(process.execPath, [CLI_BIN, "mcp", "--output-dir", mcpOutDir], {
        stdio: ["pipe", "pipe", "pipe"],
      });

      const responses = new Map<number, Record<string, unknown>>();
      let buf = "";
      const waiters: Array<() => void> = [];
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buf += chunk;
        let idx = buf.indexOf("\n");
        while (idx !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line.length > 0) {
            const msg = JSON.parse(line) as Record<string, unknown>;
            if (typeof msg.id === "number") {
              responses.set(msg.id, msg);
              while (waiters.length > 0) {
                waiters.shift()?.();
              }
            }
          }
          idx = buf.indexOf("\n");
        }
      });

      const request = async (id: number, method: string, params?: unknown) => {
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        while (!responses.has(id)) {
          await new Promise<void>((resolve) => waiters.push(resolve));
        }
        return responses.get(id)!;
      };

      await request(1, "initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest-report-e2e", version: "1.0.0" },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

      const mcpOk = await request(2, "tools/call", {
        name: "pressplot_report",
        arguments: {
          spec: reportSpec,
          outputPath: "nested/report.html",
        },
      });
      expect((mcpOk.result as { isError?: boolean }).isError).toBeFalsy();
      const mcpPayload = JSON.parse(
        (mcpOk.result as { content: Array<{ text: string }> }).content[0]!.text,
      ) as { outputPath: string; chartCount: number; bytes: number };
      expect(mcpPayload.chartCount).toBe(4);
      expect(mcpPayload.outputPath).toContain("report.html");
      expect(fs.readFileSync(path.join(mcpOutDir, "nested", "report.html"), "utf8")).toBe(coreRep1.html);

      const mcpBadExt = await request(3, "tools/call", {
        name: "pressplot_report",
        arguments: {
          spec: reportSpec,
          outputPath: "bad.svg",
        },
      });
      expect((mcpBadExt.result as { isError?: boolean }).isError).toBe(true);
      const badExtText = (mcpBadExt.result as { content: Array<{ text: string }> }).content[0]!.text;
      expect(badExtText).toContain("SANDBOX_VIOLATION");

      child.stdin.end();
      await new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
      });

      // 4. Real Pi extension (`pressplot_report` + fail-closed WRITE_DISABLED + WriteSandbox)
      const factory = await loadPressPlotExtension(REPO_ROOT);
      const tools = new Map<string, PiToolDefinition>();
      await factory({
        registerTool(def) {
          tools.set(def.name, def);
        },
        registerCommand() {},
      });
      const piReportTool = tools.get("pressplot_report")!;
      expect(piReportTool).toBeDefined();

      const prevEnv = process.env.PRESSPLOT_OUTPUT_DIR;
      try {
        delete process.env.PRESSPLOT_OUTPUT_DIR;
        // Fail-closed WRITE_DISABLED
        const piDisabled = await piReportTool.execute("pi-rep-1", {
          spec: reportSpec,
          outputPath: "blocked.html",
        });
        expect(piDisabled.isError).toBe(true);
        expect(piDisabled.content[0]!.text).toContain("WRITE_DISABLED");

        // Inline response still works when outputPath omitted
        const piInline = await piReportTool.execute("pi-rep-2", {
          spec: reportSpec,
        });
        expect(piInline.isError).toBe(false);
        const inlineData = JSON.parse(piInline.content[0]!.text) as {
          chartCount: number;
          html: string;
          sizeWarning?: string;
        };
        expect(inlineData.chartCount).toBe(4);
        expect(inlineData.html).toBe(coreRep1.html);
        expect(inlineData.sizeWarning).toBeTruthy();

        // WriteSandbox write when PRESSPLOT_OUTPUT_DIR is configured
        const piOutDir = path.join(tmpDir, "pi-out");
        process.env.PRESSPLOT_OUTPUT_DIR = piOutDir;
        const piWrite = await piReportTool.execute("pi-rep-3", {
          spec: reportSpec,
          outputPath: "pi-report.html",
        });
        expect(piWrite.isError).toBe(false);
        const piWritePayload = JSON.parse(piWrite.content[0]!.text) as {
          outputPath: string;
          chartCount: number;
          html?: string;
        };
        expect(piWritePayload.chartCount).toBe(4);
        expect(piWritePayload.html).toBeUndefined();
        expect(fs.readFileSync(path.join(piOutDir, "pi-report.html"), "utf8")).toBe(coreRep1.html);

        // Extension restriction in Pi WriteSandbox
        const piBadExt = await piReportTool.execute("pi-rep-4", {
          spec: reportSpec,
          outputPath: "pi-report.txt",
        });
        expect(piBadExt.isError).toBe(true);
        expect(piBadExt.content[0]!.text).toContain("SANDBOX_VIOLATION");
      } finally {
        if (prevEnv === undefined) {
          delete process.env.PRESSPLOT_OUTPUT_DIR;
        } else {
          process.env.PRESSPLOT_OUTPUT_DIR = prevEnv;
        }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
