import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  STRICT_HTML_CSP,
  buildSafeFilename,
  buildSharedSvgInteractionScript,
  escapeHtml,
  replaceLoneSurrogates,
  safeJsonForScript,
  sanitizeSvgForEmbed,
  utf8ByteLength,
} from "../src/render/html-shared.js";
import {
  REPORT_MAX_CHARTS,
  REPORT_MAX_KPIS,
  REPORT_MAX_META_ITEMS,
  REPORT_MAX_SECTIONS,
  REPORT_MAX_SPEC_BYTES,
  type PressPlotCore,
  type ReportSpec,
} from "../src/types/index.js";

describe("html-shared browser-safe infrastructure", () => {
  it("exports the exact strict CSP directive", () => {
    expect(STRICT_HTML_CSP).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src blob: data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none';",
    );
  });

  it("escapeHtml escapes XML chars, strips controls/non-chars, replaces lone surrogates, and escapes line separators", () => {
    const raw = `<div a="1" b='2'>&ok\x00\x07\x1b\t\n\r\uFFFE\uFFFF\uD800x\uDC00\u2028\u2029😀</div>`;
    const escaped = escapeHtml(raw);
    expect(escaped).toBe(
      "&lt;div a=&quot;1&quot; b=&apos;2&apos;&gt;&amp;ok\t\n\r\uFFFDx\uFFFD&#x2028;&#x2029;😀&lt;/div&gt;",
    );
    expect(escaped).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(escaped).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(escaped).not.toContain("\u2028");
    expect(escaped).not.toContain("\u2029");
    expect(escaped).not.toContain("\x00");
  });

  it("replaceLoneSurrogates preserves valid pairs and replaces unpaired halves", () => {
    expect(replaceLoneSurrogates("a\uD83D\uDE00b")).toBe("a😀b");
    expect(replaceLoneSurrogates("\uD83Dx")).toBe("\uFFFDx");
    expect(replaceLoneSurrogates("x\uDE00")).toBe("x\uFFFD");
    expect(replaceLoneSurrogates("\uD83D\uD83D")).toBe("\uFFFD\uFFFD");
  });

  it("safeJsonForScript escapes </script>, <!--, -->, &, U+2028, U+2029, lone surrogates, and non-finite numbers", () => {
    const payload = {
      xss: "</script><script>alert(1)</script>",
      comment: "<!-- comment -->",
      amp: "a & b",
      sep: "x\u2028y\u2029z",
      surrogates: "hi\uD800mid\uDC00ok😀",
      nan: Number.NaN,
      inf: Number.POSITIVE_INFINITY,
      ninf: Number.NEGATIVE_INFINITY,
    };

    const out = safeJsonForScript(payload);
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
    expect(out).not.toContain("&");
    expect(out).not.toContain("\u2028");
    expect(out).not.toContain("\u2029");
    expect(out).toContain("\\u003c/script\\u003e");
    expect(out).toContain("\\u003c!-- comment --\\u003e");
    expect(out).toContain("\\u0026");
    expect(out).toContain("\\u2028");
    expect(out).toContain("\\u2029");

    const parsed = JSON.parse(out) as typeof payload;
    expect(parsed.xss).toBe(payload.xss);
    expect(parsed.comment).toBe(payload.comment);
    expect(parsed.amp).toBe(payload.amp);
    expect(parsed.sep).toBe(payload.sep);
    expect(parsed.surrogates).toBe("hi\uFFFDmid\uFFFDok😀");
    expect(parsed.nan).toBeNull();
    expect(parsed.inf).toBeNull();
    expect(parsed.ninf).toBeNull();

    expect(safeJsonForScript(undefined)).toBe("null");
  });

  it("sanitizeSvgForEmbed neutralizes lone surrogates, C0 controls, non-characters, line separators, and </script", () => {
    const raw =
      '<svg xmlns="http://www.w3.org/2000/svg">\x00\x0b\x1f\t\n\r\uFFFE\uFFFF\uD800x\uDC00\u2028\u2029😀</script><text>ok</text></svg>';
    const clean = sanitizeSvgForEmbed(raw);
    expect(clean).toContain('<svg xmlns="http://www.w3.org/2000/svg">');
    expect(clean).toContain("\t\n\r");
    expect(clean).toContain("😀");
    expect(clean).toContain("\uFFFDx\uFFFD");
    expect(clean).toContain("&#x2028;&#x2029;");
    expect(clean).toContain("<\\/script>");
    expect(clean).not.toContain("\x00");
    expect(clean).not.toContain("\x0b");
    expect(clean).not.toContain("\x1f");
    expect(clean).not.toContain("\uFFFE");
    expect(clean).not.toContain("\uFFFF");
    expect(clean).not.toContain("\u2028");
    expect(clean).not.toContain("\u2029");
    expect(clean).not.toMatch(/<\/script/i);
  });

  it("buildSafeFilename normalizes ASCII titles, truncates long names, and honors fallbacks", () => {
    expect(buildSafeFilename("Q1 Latency Overview!")).toBe("q1-latency-overview.svg");
    expect(buildSafeFilename("  ---Hello__World---  ")).toBe("hello-world.svg");
    expect(buildSafeFilename("a".repeat(80))).toBe(`${"a".repeat(48)}.svg`);
    expect(buildSafeFilename("中文标题")).toBe("pressplot-chart.svg");
    expect(buildSafeFilename("中文标题", "plate-01.svg")).toBe("plate-01.svg");
    expect(buildSafeFilename("\uD800\uDC00", "fallback.svg")).toBe("fallback.svg");
    expect(buildSafeFilename("\uD800", "fallback.svg")).toBe("fallback.svg");
  });

  it("utf8ByteLength matches Buffer.byteLength across ASCII, Latin, CJK, emoji, and lone surrogates", () => {
    const samples = [
      "",
      "pressplot",
      "café naïve Ω",
      "中文图表标题 2026",
      "📊🚀😀",
      "mixed: 性能 P99 🚀 — 12.4ms",
      "loneHigh\uD800end",
      "loneLow\uDC00end",
      "reversed\uDC00\uD800pair",
    ];
    for (const s of samples) {
      expect(utf8ByteLength(s)).toBe(Buffer.byteLength(s, "utf8"));
    }
  });

  it("buildSharedSvgInteractionScript emits valid, safe, zero-innerHTML interaction JS", () => {
    const js = buildSharedSvgInteractionScript();
    // Parse syntax without executing
    expect(() => new Function(js)).not.toThrow();

    // Security invariants
    expect(js).not.toContain("innerHTML");
    expect(js).not.toContain("outerHTML");
    expect(js).not.toContain("document.write");
    expect(js).not.toMatch(/\beval\s*\(/);
    expect(js).not.toContain("new Function");
    expect(js).not.toMatch(/\son(?:click|load|error|mouseover|focus)\s*=/i);

    // Functional contract hooks
    expect(js).toContain('[data-interactive]:not([data-interactive=""])');
    expect(js).toContain("data-series-idx");
    expect(js).toContain("data-group");
    expect(js).toContain("data-node");
    expect(js).toContain("data-nodes");
    expect(js).toContain("createTextNode");
    expect(js).toContain("textContent");
    expect(js).toContain("XMLSerializer");
    expect(js).toContain("ppDownloadSvg");
    expect(js).toContain("ppBindSvgCard");
  });

  it("keeps html-shared.ts and report.ts free of node:*, Buffer, process, and module-level DOM globals", () => {
    const root = resolve(process.cwd());
    const htmlSharedSrc = readFileSync(resolve(root, "src/render/html-shared.ts"), "utf8");
    const reportTypesSrc = readFileSync(resolve(root, "src/types/report.ts"), "utf8");

    for (const src of [htmlSharedSrc, reportTypesSrc]) {
      expect(src).not.toMatch(/from\s+["']node:/);
      expect(src).not.toMatch(/require\(\s*["']node:/);
      expect(src).not.toMatch(/\bBuffer\b/);
      expect(src).not.toMatch(/\bprocess\b/);
    }

    // Strip the client-side JS string emitted by buildSharedSvgInteractionScript()
    // and comments, then verify the runtime TypeScript code touches zero DOM globals.
    const marker = "export function buildSharedSvgInteractionScript(): string";
    const runtimePart = htmlSharedSrc
      .slice(0, htmlSharedSrc.indexOf(marker))
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    expect(runtimePart.length).toBeGreaterThan(0);

    for (const src of [runtimePart, reportTypesSrc]) {
      expect(src).not.toMatch(/\bdocument\b/);
      expect(src).not.toMatch(/\bwindow\b/);
      expect(src).not.toMatch(/\bXMLSerializer\b/);
      expect(src).not.toMatch(/\bnavigator\b/);
      expect(src).not.toMatch(/\bHTMLElement\b/);
    }
  });

  it("freezes report constants and PressPlotCore optional renderReport contract", () => {
    expect(REPORT_MAX_SECTIONS).toBe(12);
    expect(REPORT_MAX_CHARTS).toBe(24);
    expect(REPORT_MAX_KPIS).toBe(6);
    expect(REPORT_MAX_META_ITEMS).toBe(8);
    expect(REPORT_MAX_SPEC_BYTES).toBe(4 * 1024 * 1024);

    const spec: ReportSpec = {
      title: "Synthetic Quarterly Report",
      themeSwitch: "pair",
      layout: "tabs",
      kpis: [{ label: "P95", value: "24 ms", delta: "-12%", trend: "positive" }],
      meta: [{ label: "Period", value: "2026 Q1" }],
      sections: [
        {
          id: "overview",
          title: "Overview",
          charts: [
            {
              type: "bar",
              title: "Throughput",
              x: "k",
              y: "v",
              data: [{ k: "A", v: 10 }],
            },
          ],
          callout: { title: "Takeaway", body: "Steady growth.", emphasis: "accent" },
        },
      ],
      footer: { source: "Synthetic dataset" },
    };

    const mockRenderReport: PressPlotCore["renderReport"] = () => ({
      html: "<!DOCTYPE html>",
      bytes: 15,
      theme: "editorial",
      chartCount: 1,
      lintSummary: {
        averageScore: 100,
        minScore: 100,
        errors: 0,
        warnings: 0,
        charts: [],
      },
    });

    expect(spec.sections).toHaveLength(1);
    expect(mockRenderReport(spec).chartCount).toBe(1);
  });
});
