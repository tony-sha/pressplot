import { describe, expect, it } from "vitest";
import { CONCRETE_THEME_IDS } from "../src/types/index.js";
import {
  buildAdaptiveDarkCss,
  contrastRatio,
  getTheme,
  listThemes,
  resolveTheme,
} from "../src/themes/index.js";

describe("themes", () => {
  it("defines all 9 distinct art-directed themes plus auto", () => {
    const metas = listThemes();
    expect(metas.length).toBe(10);
    expect(CONCRETE_THEME_IDS.length).toBe(9);

    const papers = new Set<string>();
    const styles = new Set<string>();
    for (const id of CONCRETE_THEME_IDS) {
      const t = getTheme(id);
      expect(t.id).toBe(id);
      papers.add(t.paper);
      styles.add(t.styleKind);
    }
    expect(papers.size).toBe(9);
    expect(styles.size).toBe(9);
  });

  it("meets WCAG AA contrast on all 9 themes (ink, secondary, accent, muted vs paper >= 4.5:1)", () => {
    for (const id of CONCRETE_THEME_IDS) {
      const t = getTheme(id);
      const inkRatio = contrastRatio(t.ink, t.paper);
      const secRatio = contrastRatio(t.secondary, t.paper);
      const accRatio = contrastRatio(t.accent, t.paper);
      const mutedRatio = contrastRatio(t.muted, t.paper);

      expect(inkRatio, `${id} ink contrast`).toBeGreaterThanOrEqual(4.5);
      expect(inkRatio, `${id} headline contrast`).toBeGreaterThanOrEqual(3.0);
      expect(secRatio, `${id} secondary contrast`).toBeGreaterThanOrEqual(4.5);
      expect(accRatio, `${id} accent contrast`).toBeGreaterThanOrEqual(4.5);
      expect(mutedRatio, `${id} muted contrast`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("resolves auto theme to editorial light + instrument dark scoped CSS", () => {
    const resolved = resolveTheme("auto");
    expect(resolved.theme.id).toBe("editorial");
    expect(resolved.adaptiveDark).toBe(true);
    expect(resolved.darkTheme?.id).toBe("instrument");

    const css = buildAdaptiveDarkCss("pp-deadbeef", resolved.darkTheme!);
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).toContain(".pp-deadbeef .pp-paper");
    expect(css).not.toContain("var(");
  });
});
