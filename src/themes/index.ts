import { CONCRETE_THEME_IDS } from "../types/index.js";
import type {
  ConcreteThemeId,
  ThemeId,
  ThemeMeta,
  ThemeTokens,
} from "../types/index.js";
import { contrastRatio, relativeLuminance } from "./contrast.js";
import { THEME_MAP, THEME_SUMMARIES } from "./palettes.js";

export { contrastRatio, relativeLuminance };

export interface ResolvedTheme {
  theme: ThemeTokens;
  adaptiveDark: boolean;
  darkTheme?: ThemeTokens;
  requestedId: ThemeId;
}

/**
 * Returns the concrete ThemeTokens for a theme ID (`"auto"` resolves to `"editorial"`).
 */
export function getTheme(id: ThemeId = "editorial"): ThemeTokens {
  if (id === "auto") {
    return THEME_MAP.get("editorial")!;
  }
  const found = THEME_MAP.get(id);
  if (found) return found;
  return THEME_MAP.get("editorial")!;
}

/**
 * Resolves a theme ID plus optional `adaptiveDark` flag into concrete light/dark tokens.
 * `"auto"` defaults to `editorial` (light) with `instrument` as the dark override.
 */
export function resolveTheme(
  id: ThemeId = "editorial",
  adaptiveDark?: boolean,
): ResolvedTheme {
  if (id === "auto") {
    const light = THEME_MAP.get("editorial")!;
    const dark = THEME_MAP.get("instrument")!;
    return {
      theme: light,
      adaptiveDark: true,
      darkTheme: dark,
      requestedId: "auto",
    };
  }

  const base = getTheme(id);
  const enableAdaptive = adaptiveDark === true && !base.isDark;
  if (enableAdaptive) {
    const darkPair = THEME_MAP.get(base.defaultDarkPair) ?? THEME_MAP.get("instrument")!;
    return {
      theme: base,
      adaptiveDark: true,
      darkTheme: darkPair,
      requestedId: id,
    };
  }

  return {
    theme: base,
    adaptiveDark: false,
    requestedId: id,
  };
}

/**
 * Lists metadata for all 9 concrete art-directed themes plus `"auto"`.
 */
export function listThemes(): ThemeMeta[] {
  const result: ThemeMeta[] = [];
  for (let i = 0; i < CONCRETE_THEME_IDS.length; i++) {
    const id: ConcreteThemeId = CONCRETE_THEME_IDS[i]!;
    const t = THEME_MAP.get(id)!;
    result.push({
      id: t.id,
      name: t.name,
      category: t.category,
      styleKind: t.styleKind,
      summary: THEME_SUMMARIES.get(id) ?? "",
      isDark: t.isDark,
      paper: t.paper,
      ink: t.ink,
      accent: t.accent,
      palette: t.palette,
      recommendedPair: t.isDark ? t.defaultLightPair : t.defaultDarkPair,
      supportsHatch: t.supportsHatch,
      supportsGlow: t.supportsGlow,
      supportsGrain: t.supportsGrain,
    });
  }

  const autoBase = THEME_MAP.get("editorial")!;
  result.push({
    id: "auto",
    name: "Auto (Editorial / Instrument)",
    category: "adaptive",
    styleKind: "adaptive",
    summary:
      "Defaults to Editorial light with scoped @media (prefers-color-scheme: dark) Instrument override.",
    isDark: false,
    paper: autoBase.paper,
    ink: autoBase.ink,
    accent: autoBase.accent,
    palette: autoBase.palette,
    recommendedPair: "instrument",
    supportsHatch: false,
    supportsGlow: true,
    supportsGrain: true,
  });

  return result;
}

/**
 * Builds scoped `@media (prefers-color-scheme: dark)` CSS overrides for standalone
 * web embeds. Never uses `var()` in XML presentation attributes; only overrides
 * semantic classes under the root `.${rootClass}` namespace.
 */
export function buildAdaptiveDarkCss(
  rootClass: string,
  darkTheme: ThemeTokens,
): string {
  // Strictly allow only safe PressPlot class identifiers
  if (!/^pp-[a-zA-Z0-9_-]+$/.test(rootClass)) {
    throw new Error(`Invalid root class for adaptive dark CSS: ${rootClass}`);
  }
  const r = `.${rootClass}`;
  const lines: string[] = [
    `@media (prefers-color-scheme: dark) {`,
    `  ${r} .pp-paper { fill: ${darkTheme.paper}; }`,
    `  ${r} .pp-paper2 { fill: ${darkTheme.paper2}; }`,
    `  ${r} .pp-ink { fill: ${darkTheme.ink}; }`,
    `  ${r} .pp-ink-stroke { stroke: ${darkTheme.ink}; }`,
    `  ${r} .pp-secondary { fill: ${darkTheme.secondary}; }`,
    `  ${r} .pp-muted { fill: ${darkTheme.muted}; }`,
    `  ${r} .pp-rule { stroke: ${darkTheme.rule}; }`,
    `  ${r} .pp-rule-strong { stroke: ${darkTheme.ruleStrong}; }`,
    `  ${r} .pp-grid { stroke: ${darkTheme.grid}; }`,
    `  ${r} .pp-accent { fill: ${darkTheme.accent}; }`,
    `  ${r} .pp-accent-stroke { stroke: ${darkTheme.accent}; }`,
    `  ${r} .pp-halo { stroke: ${darkTheme.paper}; }`,
    `  ${r} .pp-grain-overlay { opacity: 0; }`,
  ];

  for (let i = 0; i < darkTheme.palette.length; i++) {
    const color = darkTheme.palette[i]!;
    lines.push(`  ${r} .pp-s${i} { fill: ${color}; }`);
    lines.push(`  ${r} .pp-s${i}-stroke { stroke: ${color}; }`);
  }

  lines.push(`}`);
  return lines.join("\n");
}
