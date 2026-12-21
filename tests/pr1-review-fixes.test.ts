import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  renderChart,
  wrapInteractiveHtml,
  formatAttrs,
} from "../src/render/index.js";
import { PressPlotError } from "../src/types/index.js";
import { WriteSandbox } from "../src/mcp/sandbox.js";
import { executeMcpTool, INLINE_SIZE_WARNING_BYTES } from "../src/mcp/tools.js";
import { listExamples, pressPlotCore } from "../src/index.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("PR #1 review fixes regression suite", () => {
  it("P1: html-wrapper matches generic [data-interactive] and supports data-group / data-node / data-nodes", () => {
    const html = wrapInteractiveHtml({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g data-interactive="arc-0" data-group="ent-0" data-node="ent-0" data-tip="Alpha"><circle cx="20" cy="20" r="10"/></g><path data-interactive="rb-0" data-group="ent-0" data-nodes="ent-0 ent-1" data-tip="Alpha-Beta" d="M0 0L10 10"/></svg>',
      title: "Interactive test",
      theme: "editorial",
      chartType: "chord",
      width: 100,
      height: 100,
      idPrefix: "pp-deadbeef",
    });

    expect(html).not.toContain('[data-interactive="true"]');
    expect(html).toContain('[data-interactive]:not([data-interactive=""])');
    expect(html).toContain('getAttribute("data-group")');
    expect(html).toContain('getAttribute("data-node")');
    expect(html).toContain('getAttribute("data-nodes")');
    expect(html).toContain('getAttribute("data-series-idx")');

    // Chord renderer emits bidirectional data-node / data-nodes attributes
    const chordEx = listExamples().find((e) => e.chartType === "chord")!;
    const chordRes = renderChart(chordEx.spec, { format: "html" });
    expect(chordRes.html).toContain('data-node="ent-0"');
    expect(chordRes.html).toMatch(/data-nodes="ent-\d+(?:\s+ent-\d+)?"/);
  });

  it("P2: svg-builder rejects CSS var() case-insensitively and with optional whitespace", () => {
    expect(() => formatAttrs({ fill: "var(--bg)" })).toThrow(/CSS var\(\)/);
    expect(() => formatAttrs({ fill: "VAR(--bg)" })).toThrow(/CSS var\(\)/);
    expect(() => formatAttrs({ stroke: "Var ( --ink )" })).toThrow(/CSS var\(\)/);
    expect(formatAttrs({ fill: "#112233" })).toBe(' fill="#112233"');
  });

  it("P2: mcp/tools warns based on serialized JSON UTF-8 byte length (not raw markup alone)", () => {
    // Raw SVG is ~17.5 KiB (< 18 KiB), but JSON-escaped quotes/envelope push total serialized payload > 18 KiB.
    const filler = '"'.repeat(600);
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg">${"a".repeat(17_000)}${filler}</svg>`;
    const rawBytes = Buffer.byteLength(rawSvg, "utf8");
    expect(rawBytes).toBeLessThan(INLINE_SIZE_WARNING_BYTES);

    const mockCore = {
      ...pressPlotCore,
      renderChart: () => ({
        format: "svg" as const,
        content: rawSvg,
        svg: rawSvg,
        width: 800,
        height: 500,
        theme: "editorial" as const,
        chartType: "bar" as const,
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
          pointCount: 2,
          rowCount: 2,
          droppedLabels: 0,
          demotedLegend: false,
          layoutPasses: 1,
          truncatedTexts: 0,
        },
        bytes: rawBytes,
        idPrefix: "pp-12345678",
      }),
    };

    const res = executeMcpTool(
      "pressplot_render",
      {
        spec: {
          type: "bar",
          title: "Test",
          x: "a",
          y: "b",
          data: [{ a: "x", b: 1 }],
        },
      },
      mockCore,
      new WriteSandbox(undefined),
    );
    expect(res.isError).toBeFalsy();
    const text = res.content[0]!.text;
    expect(Buffer.byteLength(text, "utf8")).toBeGreaterThan(INLINE_SIZE_WARNING_BYTES);
    const parsed = JSON.parse(text) as { sizeWarning?: string };
    expect(parsed.sizeWarning).toMatch(/18 KiB/);
  });

  it("P2: mcp/sandbox rejects Windows drive-relative paths like C:foo.svg", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pressplot-sb-drive-"));
    try {
      const sb = new WriteSandbox(tmpDir);
      for (const bad of ["C:foo.svg", "c:sub/chart.svg", "D:out.html"]) {
        expect(() => sb.writeFile(bad, "<svg/>")).toThrow(PressPlotError);
        try {
          sb.writeFile(bad, "<svg/>");
        } catch (err) {
          expect((err as PressPlotError).code).toBe("SANDBOX_VIOLATION");
        }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("P2: upset rejects duplicate set names in spec.sets with VALIDATION_ERROR", () => {
    expect(() =>
      renderChart({
        type: "upset",
        title: "Duplicate sets test",
        sets: ["A", "B", "A"],
        data: [{ A: true, B: false }],
      }),
    ).toThrow(PressPlotError);

    try {
      renderChart({
        type: "upset",
        title: "Duplicate sets test",
        sets: ["A", "B", "A"],
        data: [{ A: true, B: false }],
      });
    } catch (err) {
      expect((err as PressPlotError).code).toBe("VALIDATION_ERROR");
      expect((err as PressPlotError).message).toMatch(/duplicate/i);
    }
  });

  it("P2: sunburst leafCount counts deduplicated prefix-tree leaves instead of raw input rows", () => {
    const res = renderChart({
      type: "sunburst",
      title: "Deduplicated hierarchy leaves",
      pathField: "path",
      y: "value",
      data: [
        { path: "Engine/Core/Bar", value: 10 },
        { path: "Engine/Core/Bar", value: 15 },
        { path: "Engine/Core/Line", value: 20 },
        { path: "Engine/Bespoke/Sankey", value: 30 },
        { path: "Engine/Bespoke/Sankey", value: 5 },
      ],
    });

    // 5 raw input rows collapse into 3 unique leaves
    expect(res.telemetry.pointCount).toBe(3);
    expect(res.svg).toContain("3R · 3L");
    expect(res.svg).not.toContain("3R · 5L");
  });

  it("P2: package.json defines prepublishOnly build script", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"),
    ) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.prepublishOnly).toBe("npm run build");
  });
});
