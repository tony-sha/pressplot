import type {
  ChartSpec,
  ConcreteThemeId,
  LocaleOption,
  ReportLocale,
  ThemeId,
} from "./spec.js";
import type { LintFinding } from "./result.js";

/** Hard limits enforced at runtime for `renderReport()`. */
export const REPORT_MAX_SECTIONS = 12;
export const REPORT_MAX_CHARTS = 24;
export const REPORT_MAX_KPIS = 6;
export const REPORT_MAX_META_ITEMS = 8;
export const REPORT_MAX_SPEC_BYTES = 4 * 1024 * 1024; // 4 MiB

/**
 * Controls theme variant pre-rendering in the self-contained HTML report:
 * - `"pair"` (default): primary theme + its calibrated light/dark pair (~2x size, art-faithful).
 * - `"none"`: single-theme static output (~1x size).
 * - `"all"`: explicit opt-in rendering all 9 art-directed systems (larger payload).
 */
export type ReportThemeSwitchMode = "pair" | "none" | "all";

/**
 * Controls report reading layout:
 * - `"tabs"` (default): magazine underline tabs with ARIA keyboard navigation + expand-all toggle.
 * - `"scroll"`: continuous monograph scroll.
 */
export type ReportLayoutMode = "tabs" | "scroll";

/** Single KPI entry in the borderless hairline editorial KPI strip (max 6 per report). */
export interface ReportKpiItem {
  label: string;
  value: string;
  /** Optional delta text (e.g. `"+14.2%"`, `"−38 ms"`). */
  delta?: string;
  trend?: "positive" | "negative" | "neutral";
  note?: string;
}

/** Optional editorial callout box attached to a report section. */
export interface ReportCalloutSpec {
  title?: string;
  body: string;
  emphasis?: "accent" | "muted" | "alert";
}

/** Single key/value metadata entry in the masthead strip (max 8 per report). */
export interface ReportMetaItem {
  label: string;
  value: string;
}

/** Publication footer metadata. */
export interface ReportFooterSpec {
  source?: string;
  note?: string;
}

/** Single section containing 1..N charts (report supports 1..12 sections, 1..24 total charts). */
export interface ReportSectionSpec {
  /** Optional section identifier validated against `/^[a-zA-Z0-9_-]+$/` (fallback `"sec-0"`, `"sec-1"`, ...). */
  id?: string;
  title: string;
  kicker?: string;
  /** Plain-text editorial takeaway paragraph (strictly HTML-escaped). */
  summary?: string;
  /** Non-empty list of charts rendered inside this section (total <= 24 across the report). */
  charts: ChartSpec[];
  /** Grid columns for this section (default 1 for wide bespoke charts, 2 for paired plates). */
  columns?: 1 | 2;
  callout?: ReportCalloutSpec;
}

/**
 * Input specification for `renderReport(spec)` multi-chart publication container.
 *
 * Hard limits (enforced at runtime via pure-JS `utf8ByteLength`):
 * - `sections`: 1..12
 * - total `charts` across all sections: 1..24 (empty `charts: []` rejected)
 * - `kpis`: <= 6
 * - `meta`: <= 8
 * - serialized JSON payload: <= 4 MiB (`REPORT_MAX_SPEC_BYTES`)
 */
export interface ReportSpec {
  schemaVersion?: "1.0";
  /** Default `"editorial"`; all charts inherit unless overridden per chart. */
  theme?: ThemeId;
  /** Default `"pair"`; controls pre-rendered theme variants for client-side switching. */
  themeSwitch?: ReportThemeSwitchMode;
  /** Default `"tabs"`. */
  layout?: ReportLayoutMode;
  /** Output chrome locale (`"auto"` detects from report content; Traditional Chinese tags normalize to `"zh-CN"`). */
  lang?: LocaleOption;

  /** Publication masthead */
  kicker?: string;
  title: string;
  subtitle?: string;
  /** Masthead metadata entries (<= 8). */
  meta?: ReportMetaItem[];
  /** Hairline borderless editorial KPI strip (<= 6). */
  kpis?: ReportKpiItem[];

  /** Report sections (1..12 sections, 1..24 total charts). */
  sections: ReportSectionSpec[];
  footer?: ReportFooterSpec;
}

/** Per-chart lint entry inside `ReportLintSummary`. */
export interface ReportChartLintEntry {
  sectionIndex: number;
  chartIndex: number;
  title: string;
  score: number;
  findings: LintFinding[];
}

/** Aggregate lint summary across all rendered plates in a report. */
export interface ReportLintSummary {
  averageScore: number;
  minScore: number;
  errors: number;
  warnings: number;
  charts: ReportChartLintEntry[];
}

/** Result returned by `renderReport(spec)`. */
export interface ReportResult {
  html: string;
  bytes: number;
  theme: ConcreteThemeId;
  chartCount: number;
  lintSummary: ReportLintSummary;
  /** Resolved report chrome locale (always populated by `renderReport()`, optional for backward compatibility). */
  locale?: ReportLocale;
}
