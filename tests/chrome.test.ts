import { describe, expect, it } from "vitest";
import { CONCRETE_THEME_IDS } from "../src/types/index.js";
import { getTheme, resolveTheme } from "../src/themes/index.js";
import {
  architectHatchIds,
  buildThemeFrame,
  haloAttrs,
  risographContainerAttrs,
  risographOverprintAttrs,
  seriesFill,
} from "../src/render/chrome.js";
import { el, text, textPath } from "../src/render/svg-builder.js";

describe("svg-builder security", () => {
  it("escapes text/attributes and blocks CSS var() and external href", () => {
    expect(text('<script>"x"&\'y\'</script>', { x: -0, y: 10 })).toBe(
      '<text x="0" y="10">&lt;script&gt;&quot;x&quot;&amp;&apos;y&apos;&lt;/script&gt;</text>',
    );
    expect(() => el("rect", { fill: "var(--evil)" })).toThrow(/var\(\)/);
    expect(() => textPath("hi", "https://evil.example/#x")).toThrow(/Unsafe/);
    expect(textPath("hi", "#pp-deadbeef-arc-0")).toContain('href="#pp-deadbeef-arc-0"');
  });
});

describe("chrome (9 art-directed systems)", () => {
  it("generates deterministic prefixed IDs with zero var() and userSpaceOnUse filters/patterns", () => {
    for (const id of CONCRETE_THEME_IDS) {
      const theme = getTheme(id);
      const frame1 = buildThemeFrame({
        width: 800,
        height: 480,
        theme,
        kicker: "Benchmark",
        title: `Art system verification for ${id}`,
        subtitle: "Deterministic SVG chrome check",
        source: "PressPlot test suite",
      });
      const frame2 = buildThemeFrame({
        width: 800,
        height: 480,
        theme,
        kicker: "Benchmark",
        title: `Art system verification for ${id}`,
        subtitle: "Deterministic SVG chrome check",
        source: "PressPlot test suite",
      });

      // Determinism
      expect(frame1.idPrefix).toMatch(/^pp-[0-9a-f]{8}$/);
      expect(frame1.defsSvg).toBe(frame2.defsSvg);
      expect(frame1.backdropSvg).toBe(frame2.backdropSvg);
      expect(frame1.chromeFrontSvg).toBe(frame2.chromeFrontSvg);

      // Zero var() in XML presentation markup
      const combined = `${frame1.svgPrefix}${frame1.defsSvg}${frame1.backdropSvg}${frame1.chromeFrontSvg}${frame1.headerSvg}${frame1.footerSvg}`;
      expect(combined).not.toContain("var(");

      // All filter/pattern units use userSpaceOnUse
      const filterMatches = frame1.defsSvg.match(/<filter\b[^>]*>/g) ?? [];
      for (const f of filterMatches) {
        expect(f).toContain('filterUnits="userSpaceOnUse"');
      }
      const patternMatches = frame1.defsSvg.match(/<pattern\b[^>]*>/g) ?? [];
      for (const p of patternMatches) {
        expect(p).toContain('patternUnits="userSpaceOnUse"');
      }

      // Grain filter only sits on backdrop overlay rect, never on header/footer text
      if (theme.supportsGrain) {
        expect(frame1.backdropSvg).toContain("pp-grain-overlay");
        expect(frame1.defsSvg).toContain('seed="42"');
        expect(frame1.defsSvg).toContain('numOctaves="2"');
        expect(frame1.defsSvg).toContain('color-interpolation-filters="sRGB"');
        expect(frame1.headerSvg).not.toContain("filter=");
        expect(frame1.footerSvg).not.toContain("filter=");
      }
    }
  });

  it("isolates IDs across different titles/themes and provides architect/risograph helpers", () => {
    const arch = buildThemeFrame({
      width: 800,
      theme: getTheme("architect"),
      title: "Drawing A",
    });
    const bp = buildThemeFrame({
      width: 800,
      theme: getTheme("blueprint"),
      title: "Drawing B",
    });
    expect(arch.idPrefix).not.toBe(bp.idPrefix);

    const hatchIds = architectHatchIds(arch.idPrefix);
    expect(hatchIds.length).toBe(5);
    for (const hid of hatchIds) {
      expect(arch.defsSvg).toContain(`id="${hid}"`);
    }
    expect(seriesFill(arch.theme, 1, arch.idPrefix)).toBe(
      `url(#${arch.idPrefix}-hatch-1)`,
    );
    expect(haloAttrs(arch.theme)["paint-order"]).toBe("stroke");

    expect(risographContainerAttrs().style).toBe("isolation: isolate;");
    expect(risographOverprintAttrs()["fill-opacity"]).toBe(0.85);
  });

  it("emits scoped @media dark CSS only for adaptiveDark / auto", () => {
    const resolved = resolveTheme("auto");
    const frame = buildThemeFrame({
      width: 800,
      theme: resolved.theme,
      adaptiveDark: resolved.adaptiveDark,
      darkTheme: resolved.darkTheme,
      title: "Auto mode test",
    });
    expect(frame.styleCss).toContain(`.${frame.rootClass} .pp-paper`);
    expect(frame.styleCss).not.toContain("var(");
  });
});
