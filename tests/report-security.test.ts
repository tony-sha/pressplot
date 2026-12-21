import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { STRICT_HTML_CSP } from "../src/render/html-shared.js";
import { renderReport } from "../src/render/report.js";
import type { ReportSpec } from "../src/types/index.js";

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
    const withoutValues = tag
      .replace(/"[^"]*"/g, '""')
      .replace(/'[^']*'/g, "''");
    expect(withoutValues).not.toMatch(/\son[a-z]+\s*=/i);
  }
}

describe("renderReport() XSS, CSP & external-resource security hardening", () => {
  it("neutralizes all XSS payloads, comments, line separators, lone surrogates, and control chars across every report field", () => {
    const joined = XSS_PAYLOADS.join(" | ");
    const spec: ReportSpec = {
      theme: "editorial",
      themeSwitch: "pair",
      layout: "tabs",
      kicker: XSS_PAYLOADS[0],
      title: joined,
      subtitle: XSS_PAYLOADS[1],
      meta: [
        { label: XSS_PAYLOADS[0]!, value: XSS_PAYLOADS[2]! },
        { label: XSS_PAYLOADS[3]!, value: XSS_PAYLOADS[4]! },
      ],
      kpis: [
        {
          label: XSS_PAYLOADS[0]!,
          value: XSS_PAYLOADS[1]!,
          delta: XSS_PAYLOADS[2]!,
          trend: "positive",
          note: XSS_PAYLOADS[5]!,
        },
      ],
      sections: [
        {
          id: '"><script>alert(1)</script>',
          kicker: XSS_PAYLOADS[2],
          title: XSS_PAYLOADS[1]!,
          summary: joined,
          charts: [
            {
              type: "bar",
              title: XSS_PAYLOADS[2]!,
              subtitle: XSS_PAYLOADS[0],
              source: XSS_PAYLOADS[3],
              note: XSS_PAYLOADS[4],
              x: "k",
              y: "v",
              series: "s",
              data: XSS_PAYLOADS.map((p, i) => ({
                k: p,
                s: `S-${p}`,
                v: (i + 1) * 10,
              })),
            },
          ],
          callout: {
            title: XSS_PAYLOADS[0],
            body: joined,
            emphasis: "alert",
          },
        },
        {
          id: "evil' onclick='alert(1)",
          title: XSS_PAYLOADS[3]!,
          charts: [
            {
              type: "line",
              title: XSS_PAYLOADS[6]!,
              x: "x",
              y: "y",
              data: [
                { x: "2026-01", y: 12 },
                { x: "2026-02", y: 19 },
              ],
            },
          ],
        },
      ],
      footer: {
        source: XSS_PAYLOADS[2],
        note: joined,
      },
    };

    const res = renderReport(spec);
    const { html } = res;

    // Exact strict CSP header
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain(STRICT_HTML_CSP.replace(/'/g, "&apos;"));

    // Zero executable injections or structural hazards
    expect(html).not.toMatch(/<script>alert\(1\)<\/script>/i);
    expect(html).not.toMatch(/<script>evil\(\)<\/script>/i);
    expect(html).not.toMatch(/<img\b/i);
    assertNoEventHandlerAttrs(html);
    expect(html).not.toContain("<!--");
    expect(html).not.toContain("-->");
    expect(html).not.toContain("\u2028");
    expect(html).not.toContain("\u2029");
    expect(html).not.toMatch(/[\uD800-\uDFFF]/);
    expect(html).not.toContain("\x00");
    expect(html).not.toContain("\x07");
    expect(html).not.toContain("\x1b");
    expect(html).not.toContain("\uFFFE");
    expect(html).not.toContain("\uFFFF");

    // Malicious section IDs fell back cleanly to safe identifiers
    expect(html).toContain('id="pp-panel-sec-0"');
    expect(html).toContain('id="pp-panel-sec-1"');
    expect(html).toContain('id="pp-tab-sec-0"');
    expect(html).toContain('id="pp-tab-sec-1"');

    // Escaped payloads appear safely as text
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");

    // Zero external resources or font imports
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/@import\b/i);
    expect(html).not.toMatch(/url\(\s*["']?https?:/i);

    // Embedded JSON block parses safely and contains zero raw <, >, &, U+2028, U+2029
    const jsonMatch =
      /<script type="application\/json" id="pp-report-data">([\s\S]*?)<\/script>/.exec(
        html,
      );
    expect(jsonMatch).not.toBeNull();
    const rawJson = jsonMatch![1]!;
    expect(rawJson).not.toContain("<");
    expect(rawJson).not.toContain(">");
    expect(rawJson).not.toContain("&");
    expect(rawJson).not.toContain("\u2028");
    expect(rawJson).not.toContain("\u2029");
    expect(() => JSON.parse(rawJson)).not.toThrow();

    // Inline script uses zero innerHTML, outerHTML, document.write, eval, new Function
    const jsMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(jsMatches).toHaveLength(1);
    const js = jsMatches[0]![1]!;
    expect(js).not.toContain("innerHTML");
    expect(js).not.toContain("outerHTML");
    expect(js).not.toContain("document.write");
    expect(js).not.toMatch(/\beval\s*\(/);
    expect(js).not.toContain("new Function");
    expect(js).toContain("textContent");
    expect(js).toContain("createTextNode");
    expect(js).toContain("ppBindSvgCard");
    expect(js).toContain("ppDownloadSvg");
  });

  it("handles SVG script-closer breakout attempts via sanitizeSvgForEmbed without producing raw </script", () => {
    const res = renderReport({
      theme: "instrument",
      themeSwitch: "none",
      title: "</script><script>alert(1)</script>",
      sections: [
        {
          id: "probe",
          title: "Probe",
          charts: [
            {
              type: "bar",
              title: "</script><script>alert(2)</script>",
              x: "k",
              y: "v",
              data: [{ k: "</script>", v: 10 }],
            },
          ],
        },
      ],
    });

    // Only the 2 legitimate </script> closing tags exist (JSON block + inline controller)
    const scriptCloseCount = (res.html.match(/<\/script>/gi) ?? []).length;
    expect(scriptCloseCount).toBe(2);
  });

  it("keeps site/index.html CSP script-src SHA-256 hash pinned to renderReport()'s exact inline script", () => {
    const res = renderReport({
      theme: "editorial",
      themeSwitch: "pair",
      layout: "tabs",
      title: "CSP Hash Pin Check",
      sections: [
        {
          id: "s1",
          title: "Section 1",
          charts: [
            {
              type: "bar",
              title: "Bar",
              x: "k",
              y: "v",
              data: [{ k: "A", v: 10 }],
            },
          ],
        },
      ],
    });
    const jsMatches = [...res.html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
    expect(jsMatches).toHaveLength(1);
    const hash = crypto
      .createHash("sha256")
      .update(jsMatches[0]![1]!, "utf8")
      .digest("base64");
    const siteHtml = fs.readFileSync(path.resolve("site/index.html"), "utf8");
    const cspMatch = siteHtml.match(/http-equiv="Content-Security-Policy"[\s\S]*?content="([^"]+)"/i);
    expect(cspMatch).not.toBeNull();
    expect(cspMatch![1]).toContain(`'sha256-${hash}'`);
    expect(cspMatch![1]).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });
});
