export const CORE_CHART_TYPES = [
  "bar",
  "line",
  "area",
  "scatter",
  "dumbbell",
  "waterfall",
  "slope",
  "sparkgrid",
] as const;

export const BESPOKE_CHART_TYPES = [
  "focal-bubble",
  "radial-matrix",
  "sankey",
  "sunburst",
  "chord",
  "ridgeline",
  "bump",
  "marimekko",
  "upset",
] as const;

export const CHART_TYPES = [
  ...CORE_CHART_TYPES,
  ...BESPOKE_CHART_TYPES,
] as const;

export type CoreChartType = (typeof CORE_CHART_TYPES)[number];
export type BespokeChartType = (typeof BESPOKE_CHART_TYPES)[number];
export type ChartType = (typeof CHART_TYPES)[number];

export const CONCRETE_THEME_IDS = [
  // 6 Light Art-Directed Editorial & Print Systems
  "editorial",
  "kyoto",
  "monocle",
  "risograph",
  "architect",
  "botanical",
  // 3 Dark Engineering & Scientific Systems
  "blueprint",
  "instrument",
  "phosphor",
] as const;

export const THEME_IDS = [...CONCRETE_THEME_IDS, "auto"] as const;

export type ConcreteThemeId = (typeof CONCRETE_THEME_IDS)[number];
export type ThemeId = (typeof THEME_IDS)[number];

export type ReportLocale = "en" | "zh-CN";
export type LocaleOption = "auto" | "en" | "zh-CN" | "zh";

/**
 * Cell value permitted in tabular `data` rows.
 * Includes `boolean` for `upset` set-membership columns; runtime
 * `parseStrictNumber` strictly rejects booleans when parsing numeric fields.
 */
export type DatumValue = string | number | boolean | null | undefined;
export type DataRow = Record<string, DatumValue>;

export type WaterfallStepType = "start" | "delta" | "subtotal" | "total";

export type AxisType = "auto" | "category" | "number" | "time";

export type AxisFormat =
  | "auto"
  | "number"
  | "compact"
  | "percent"
  | "currency-usd"
  | "currency-eur"
  | "currency-cny"
  | "ms"
  | "seconds"
  | "bytes"
  | "integer";

export interface AnnotationSpec {
  id?: string;
  x: string | number;
  y?: number;
  series?: string;
  text: string;
  subtext?: string;
  kind?: "callout" | "reference-line" | "highlight-band";
  xEnd?: string | number;
  yEnd?: number;
  emphasis?: "accent" | "muted" | "alert";
}

export interface AxisSpec {
  type?: AxisType;
  label?: string;
  format?: AxisFormat;
  prefix?: string;
  suffix?: string;
  min?: number;
  max?: number;
  includeZero?: boolean;
  tickCount?: number;
  order?: string[];
}

export interface SidebarMetric {
  label: string;
  value: number;
}

export interface ChartSpec {
  schemaVersion?: "1.0";
  type: ChartType;
  theme?: ThemeId;
  adaptiveDark?: boolean;
  /** Output chrome locale (`"auto"` detects from input text; Traditional Chinese tags normalize to `"zh-CN"`). */
  lang?: LocaleOption;

  /** Editorial chrome */
  kicker?: string;
  /**
   * Controls kicker text casing:
   * - `"auto"` (default): uppercases only pure-ASCII editorial kickers without CJK/fullwidth chars or technical tokens (e.g. `p99`, `24ms`, `metric_group=14`, `v0.1`).
   * - `"uppercase"`: always uppercase.
   * - `"none"`: preserve original casing.
   */
  kickerTransform?: "auto" | "uppercase" | "none";
  title: string;
  subtitle?: string;
  source?: string;
  note?: string;
  caption?: string;
  /** Optional editorial plate / drawing badge (e.g., "PLATE 01", "DWG 04") */
  plate?: string;

  /** Logical SVG dimensions */
  width?: number; // default 800, strictly [320, 2400]
  height?: number; // optional ergonomic auto-height, strictly [220, 2400]

  /** Tabular data (max 10,000 rows; rows indexed via Map/Set, never plain {}) */
  data: DataRow[];

  /**
   * Primary encoding fields.
   * Optional at the type level because `sankey`, `chord`, `sunburst`, `upset`,
   * and raw `ridgeline` may omit `x` or `y`; each chart validates its required
   * encodings strictly at runtime.
   */
  x?: string;
  y?: string;
  yStart?: string; // Required for dumbbell; optional lower bound for band area (mutually exclusive with stack="stacked"|"percent")
  yLow?: string; // Optional lower confidence band (line)
  yHigh?: string; // Optional upper confidence band (line)
  series?: string; // Required for sparkgrid & slope; optional for bar/line/area/scatter/focal-bubble/radial-matrix/ridgeline/bump/marimekko
  size?: string; // Optional area-proportional (sqrt) bubble size (scatter)
  label?: string; // Optional explicit point/bar label (scatter/bar)
  stepType?: string; // Optional waterfall step role column ("start"|"delta"|"subtotal"|"total")

  /** Friendly display names */
  yStartLabel?: string; // Dumbbell start legend label (falls back to humanized yStart)
  yEndLabel?: string; // Dumbbell end legend label (falls back to humanized y)
  seriesLabels?: Record<string, string>; // Optional display overrides for raw series keys

  /** Data & duplicate handling */
  aggregate?: "none" | "sum" | "mean"; // Default "none"

  /** Core chart-specific options */
  orientation?: "vertical" | "horizontal"; // bar (default auto) & dumbbell (default "horizontal")
  stack?: "none" | "stacked" | "percent"; // bar / area (default "none")
  sort?: "none" | "asc" | "desc"; // bar / dumbbell / marimekko
  dumbbellSortBy?: "end" | "start" | "gap" | "delta"; // default "end"
  panelChartType?: "line" | "area" | "bar"; // sparkgrid panel style (default "line")
  showValues?: boolean;
  showTrendline?: boolean; // scatter OLS trendline + R^2
  showDelta?: boolean; // slope / dumbbell / bump delta badge (default true)
  deltaMode?: "auto" | "absolute" | "percent" | "pp"; // default "auto"
  showTotal?: boolean; // waterfall: auto-append computed net total bar if absent (default true)
  totalLabel?: string; // waterfall auto-total label (default "Total")
  directLabels?: boolean; // line / slope / bump direct endpoint labels (default true)
  legend?: "auto" | "top" | "none"; // default "auto"
  columns?: number; // sparkgrid columns (clamped [1, 6])
  sharedScale?: boolean; // sparkgrid shared Y scale (default true)
  sharedXScale?: boolean; // sparkgrid shared X domain across panels (default true)
  highlight?: string | string[];
  palette?: string[]; // Strict /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/ only

  /** Bespoke encoding fields (flat tabular friendly) */
  sourceField?: string; // sankey / chord: flow source node column
  targetField?: string; // sankey / chord: flow target node column
  stageField?: string; // sankey: optional explicit stage/column order field (or inferred topologically)
  valueField?: string; // alias fallback to `y` for flow/area/bubble weight (sankey, chord, sunburst, focal-bubble, marimekko)
  pathField?: string; // sunburst: slash-delimited hierarchy path column (e.g. "Engine/Bespoke/Sankey") OR use `levels`
  levels?: string[]; // sunburst: ordered hierarchy columns (e.g. ["category", "group", "leaf"])
  ringField?: string; // radial-matrix: concentric ring category column
  sectorField?: string; // radial-matrix: angular sector category column (aliases `x`)
  sets?: string[]; // upset: explicit binary/truthy set membership columns (max 10 sets)
  focalId?: string; // focal-bubble: explicit center focal item (defaults to largest value)
  sidebarMetrics?: SidebarMetric[]; // focal-bubble: optional right-sidebar sub-cluster breakdown
  stageOrder?: string[]; // sankey: explicit column ordering
  bandwidth?: number; // ridgeline: optional KDE Gaussian bandwidth (default Silverman's rule)
  ridgeOverlap?: number; // ridgeline: vertical ridge overlap ratio (default 1.55, clamped [1.0, 2.4])
  /**
   * Bump chart ranking direction:
   * - `"desc"` (default): larger numeric values rank higher (Rank #1 is the largest value).
   * - `"asc"`: smaller numeric values rank higher (Rank #1 is the smallest value, e.g., latency).
   * Ignored when `valuesAreRanks: true` (where `1` is always treated as the top rank).
   */
  rankOrder?: "desc" | "asc";
  valuesAreRanks?: boolean; // bump: true if `y` is already rank 1..N (1 = top rank; ignores `rankOrder`)
  maxIntersections?: number; // upset: top-K intersection columns to render (default 12, clamped [2, 20])
  highlightSectors?: string[]; // radial-matrix: optional angular highlight wedge (e.g. ["OCT", "NOV", "DEC"])
  /**
   * Marimekko tail-column grouping threshold as a share of the grand total in `(0, 0.5)`.
   * When 2 or more non-highlighted columns each fall below this share, they are grouped
   * into a single trailing column and recorded in the SVG footer note.
   */
  otherThreshold?: number;
  /** Custom label for the grouped Marimekko tail column (auto-defaults to `"其他"` for CJK or `"Other"`). */
  otherLabel?: string;

  xAxis?: AxisSpec;
  yAxis?: AxisSpec;
  annotations?: AnnotationSpec[];
}
