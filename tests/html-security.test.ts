import { describe, expect, it } from "vitest";
import { renderCoreChart } from "../src/render/charts/core/index.js";
import {
  STRICT_HTML_CSP,
  safeJsonForScript,
  wrapInteractiveHtml,
} from "../src/render/html-wrapper.js";

const XSS_PAYLOADS = [
  "<script>alert(1)</script>",
  '"><img src=x onerror=alert(1)>',
  "</script><script>evil()</script>",
  "<!-- comment -->",
  "line\u2028sep\u2029par",
  "loneHigh\uD800loneLow\uDC00",
  "ctrl\x00\x07\x1bnonchar\uFFFE\uFFFF",
];

function assertNoEventHandlerAttrs(markup: string): void {
  const tags = markup.match(/<[a-zA-Z][^>]*>/g) ?? [];
  for (const tag of tags) {
    // Remove quoted attribute values so escaped text inside data-tip="..." doesn't false-positive
    const withoutValues = tag.replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''");
    expect(withoutValues).not.toMatch(/\son[a-z]+\s*=/i);
  }
}

describe("SVG & HTML XSS / CSP security hardening", () => {
  it("neutralizes all XSS payloads, comments, line separators, lone surrogates, and control chars", () => {
    const joined = XSS_PAYLOADS.join(" | ");
    const chart = renderCoreChart({
      type: "bar",
      theme: "editorial",
      kicker: XSS_PAYLOADS[0],
      title: joined,
      subtitle: XSS_PAYLOADS[1],
      source: XSS_PAYLOADS[2],
      note: XSS_PAYLOADS[3],
      x: "k",
      y: "v",
      series: "s",
      data: XSS_PAYLOADS.map((p, i) => ({
        k: p,
        s: `S-${p}`,
        v: (i + 1) * 10,
      })),
    });

    // No raw script/img tags, unescaped event-handler attributes, unpaired surrogates, or disallowed C0 controls in SVG
    expect(chart.svg).not.toMatch(/<script/i);
    expect(chart.svg).not.toMatch(/<img\b/i);
    assertNoEventHandlerAttrs(chart.svg);
    expect(chart.svg).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(chart.svg).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(chart.svg).not.toContain("<!--");
    expect(chart.svg).not.toContain("-->");
    expect(chart.svg).not.toMatch(/[\uD800-\uDFFF]/);
    expect(chart.svg).not.toContain("\x00");
    expect(chart.svg).not.toContain("\uFFFE");
    expect(chart.svg).not.toContain("\uFFFF");

    const html = wrapInteractiveHtml({
      svg: chart.svg,
      title: joined,
      subtitle: XSS_PAYLOADS[1],
      source: XSS_PAYLOADS[2],
      note: XSS_PAYLOADS[3],
      theme: chart.theme,
      chartType: "bar",
      width: chart.width,
      height: chart.height,
      idPrefix: chart.idPrefix,
      data: {
        payloads: XSS_PAYLOADS,
        nested: { evil: "</script><img src=x onerror=alert(1)>" },
      },
    });

    // Strict CSP header matches spec exactly (escaped inside attribute)
    expect(html).toContain(STRICT_HTML_CSP.replace(/'/g, "&apos;"));
    expect(html).toContain('http-equiv="Content-Security-Policy"');

    // Verify no executable XSS breakout anywhere in HTML
    expect(html).not.toMatch(/<script>alert\(1\)<\/script>/i);
    expect(html).not.toMatch(/<img\b/i);
    assertNoEventHandlerAttrs(html);
    expect(html).not.toContain("<!--");
    expect(html).not.toContain("-->");
    expect(html).not.toContain("\u2028");
    expect(html).not.toContain("\u2029");
    expect(html).not.toMatch(/[\uD800-\uDFFF]/);
    expect(html).not.toContain("\x00");

    // Extract embedded JSON script and confirm it parses back cleanly
    const jsonMatch = /<script type="application\/json" id="pp-data">([\s\S]*?)<\/script>/.exec(
      html,
    );
    expect(jsonMatch).not.toBeNull();
    const rawJson = jsonMatch![1]!;
    expect(rawJson).not.toContain("<");
    expect(rawJson).not.toContain(">");
    expect(rawJson).not.toContain("&");
    expect(rawJson).toContain("\\u003c");
    expect(rawJson).toContain("\\u003e");
    expect(rawJson).toContain("\\u2028");
    expect(rawJson).toContain("\\u2029");

    const parsed = JSON.parse(rawJson) as { data: { payloads: string[] } };
    expect(parsed.data.payloads[0]).toBe("<script>alert(1)</script>");
    expect(parsed.data.payloads[5]).toBe("loneHigh\uFFFDloneLow\uFFFD");
  });

  it("uses zero innerHTML, eval, or inline onclick handlers in viewer script", () => {
    const chart = renderCoreChart({
      type: "line",
      theme: "editorial",
      title: "Viewer safety test",
      x: "x",
      y: "y",
      data: [
        { x: "2026-01", y: 10 },
        { x: "2026-02", y: 20 },
      ],
    });
    const dark = renderCoreChart({
      type: "line",
      theme: "instrument",
      title: "Viewer safety test",
      x: "x",
      y: "y",
      data: [
        { x: "2026-01", y: 10 },
        { x: "2026-02", y: 20 },
      ],
    });

    const html = wrapInteractiveHtml({
      svg: chart.svg,
      title: "Viewer safety test",
      theme: "editorial",
      chartType: "line",
      width: chart.width,
      height: chart.height,
      idPrefix: chart.idPrefix,
      themeVariants: [
        { id: "editorial", label: "Editorial", isDark: false, svg: chart.svg },
        { id: "instrument", label: "Instrument", isDark: true, svg: dark.svg },
      ],
    });

    // Extract inline viewer JS block
    const jsMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(jsMatches.length).toBe(1);
    const js = jsMatches[0]![1]!;
    expect(js).not.toContain("innerHTML");
    expect(js).not.toContain("outerHTML");
    expect(js).not.toContain("document.write");
    expect(js).not.toMatch(/\beval\s*\(/);
    expect(js).not.toContain("new Function");
    expect(js).toContain("textContent");
    expect(js).toContain("createTextNode");

    // No inline event handlers in HTML tags
    expect(html).not.toMatch(/\son(?:click|load|error|mouseover|focus)\s*=/i);

    // Interactive controls present
    expect(html).toContain('id="pp-theme-select"');
    expect(html).toContain('id="pp-compare-btn"');
    expect(html).toContain('id="pp-download-btn"');
    expect(html).toContain('id="pp-tooltip"');
  });

  it("safeJsonForScript escapes special JSON-in-HTML sequences directly", () => {
    const out = safeJsonForScript("</script>&<!--\u2028\u2029\uD83D");
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
    expect(out).not.toContain("&");
    expect(out).not.toContain("\u2028");
    expect(out).not.toContain("\u2029");
    expect(out).toContain("\\u003c/script\\u003e");
    expect(JSON.parse(out)).toBe("</script>&<!--\u2028\u2029\uFFFD");
  });
});
