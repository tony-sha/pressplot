import type {
  ChartSpec,
  ChartType,
  ConcreteThemeId,
  DataRow,
  LocaleOption,
  ThemeId,
} from "./spec.js";

export type LintSeverity = "error" | "warning" | "info";

export interface LintFinding {
  ruleId: string;
  severity: LintSeverity;
  message: string;
  suggestion?: string;
  field?: string;
  rowIndex?: number;
  meta?: Record<string, string | number | boolean>;
}

export interface LintReport {
  score: number; // 0..100
  passed: boolean; // errorCount === 0
  errorCount: number;
  warningCount: number;
  infoCount: number;
  findings: LintFinding[];
}

export interface RenderTelemetry {
  width: number;
  height: number;
  seriesCount: number;
  pointCount: number;
  rowCount: number;
  droppedLabels: number;
  demotedLegend: boolean;
  layoutPasses: number;
  truncatedTexts: number;
  usedFallbackFont?: boolean;
  renderTimeMs?: number;
  notes?: string[];
}

export type RenderFormat = "svg" | "html";

export interface RenderOptions {
  format?: RenderFormat;
  theme?: ThemeId;
  adaptiveDark?: boolean;
  lang?: LocaleOption;
  compact?: boolean;
  width?: number;
  height?: number;
  title?: string;
  subtitle?: string;
  source?: string;
  includeDataPayload?: boolean;
  hashSeed?: string;
}

export interface RenderResult {
  format: RenderFormat;
  content: string;
  svg: string;
  html?: string;
  width: number;
  height: number;
  theme: ConcreteThemeId;
  chartType: ChartType;
  adaptiveDark: boolean;
  lint: LintReport;
  telemetry: RenderTelemetry;
  bytes: number;
  idPrefix: string;
}

export type PressPlotErrorCode =
  | "VALIDATION_ERROR"
  | "EMPTY_DATA"
  | "SANKEY_CYCLE"
  | "WRITE_DISABLED"
  | "FILE_EXISTS"
  | "SANDBOX_VIOLATION"
  | "PAYLOAD_TOO_LARGE"
  | "CSV_PARSE_ERROR";

export interface PressPlotErrorOptions {
  field?: string;
  rowIndex?: number;
  line?: number;
  column?: number;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class PressPlotError extends Error {
  readonly code: PressPlotErrorCode;
  readonly field?: string;
  readonly rowIndex?: number;
  readonly line?: number;
  readonly column?: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: PressPlotErrorCode,
    message: string,
    options?: PressPlotErrorOptions,
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "PressPlotError";
    this.code = code;
    this.field = options?.field;
    this.rowIndex = options?.rowIndex;
    this.line = options?.line;
    this.column = options?.column;
    this.details = options?.details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export type ColumnRole =
  | "time"
  | "numeric"
  | "boolean"
  | "stepType"
  | "category"
  | "path"
  | "unknown";

export interface RecommendItem {
  type: ChartType;
  score: number;
  rationale: string;
  spec: ChartSpec;
}

export interface RecommendResult {
  recommendations: RecommendItem[];
  columnRoles: Record<string, ColumnRole>;
}

export interface ExampleEntry {
  id: string;
  title: string;
  chartType: ChartType;
  category: "core" | "bespoke";
  defaultTheme: ConcreteThemeId;
  darkPairTheme: ConcreteThemeId;
  description: string;
  spec: ChartSpec;
}

export interface CsvParseOptions {
  delimiter?: "," | "\t" | ";";
  maxInputBytes?: number;
  maxColumns?: number;
  maxCellLength?: number;
  maxRows?: number;
  hasHeader?: boolean;
  trimHeaders?: boolean;
}

export interface CsvParseResult {
  headers: string[];
  rows: DataRow[];
  rowCount: number;
  columnCount: number;
  delimiter: "," | "\t" | ";";
  warnings: string[];
}
