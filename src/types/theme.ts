import type { ConcreteThemeId, ThemeId } from "./spec.js";
import type { FontKind } from "./layout.js";

export type ThemeStyleKind =
  | "editorial"
  | "woodblock"
  | "monograph"
  | "risograph"
  | "drafting"
  | "copperplate"
  | "blueprint"
  | "instrument"
  | "phosphor";

export type ThemeCategory = "light" | "dark";

export interface ThemeTokens {
  id: ConcreteThemeId;
  name: string;
  category: ThemeCategory;
  styleKind: ThemeStyleKind;
  isDark: boolean;

  /** Surface & ink hierarchy (WCAG AA calibrated) */
  paper: string;
  paper2: string;
  ink: string;
  secondary: string;
  muted: string;
  rule: string;
  ruleStrong: string;
  grid: string;

  /** Semantic accents & categorical palette (strict hex) */
  accent: string;
  positive: string;
  negative: string;
  neutral: string;
  palette: readonly string[];

  /** Typography stacks & width-metric hints */
  fontDisplay: string;
  fontBody: string;
  fontMono: string;
  displayFontKind: FontKind;
  bodyFontKind: FontKind;

  /** Art-direction capability flags */
  supportsHatch: boolean;
  supportsGlow: boolean;
  supportsGrain: boolean;
  blendMode?: "normal" | "multiply";
  defaultPlatePrefix?: string;

  /** Pairing defaults for GitHub README `<picture>` & adaptiveDark */
  defaultDarkPair: ConcreteThemeId;
  defaultLightPair: ConcreteThemeId;
}

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  category: ThemeCategory | "adaptive";
  styleKind: ThemeStyleKind | "adaptive";
  summary: string;
  isDark: boolean;
  paper: string;
  ink: string;
  accent: string;
  palette: readonly string[];
  recommendedPair?: ConcreteThemeId;
  supportsHatch: boolean;
  supportsGlow: boolean;
  supportsGrain: boolean;
}
