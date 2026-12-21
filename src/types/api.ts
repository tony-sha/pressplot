import type { ChartSpec, DataRow, ThemeId } from "./spec.js";
import type { ThemeMeta, ThemeTokens } from "./theme.js";
import type {
  CsvParseOptions,
  CsvParseResult,
  ExampleEntry,
  LintReport,
  RecommendResult,
  RenderOptions,
  RenderResult,
  RenderTelemetry,
} from "./result.js";

export interface RenderFromCsvOptions extends RenderOptions {
  csv?: CsvParseOptions;
  spec?: Partial<Omit<ChartSpec, "data">>;
  intent?: string;
}

/**
 * Frozen dependency-injection interface separating browser-safe core logic
 * from Node-only surfaces (CLI, MCP server, Pi extension).
 */
export interface PressPlotCore {
  readonly version: string;
  renderChart(spec: ChartSpec, options?: RenderOptions): RenderResult;
  renderFromCsv(csvText: string, options?: RenderFromCsvOptions): RenderResult;
  parseCsv(csvText: string, options?: CsvParseOptions): CsvParseResult;
  lintChart(spec: ChartSpec, telemetry?: RenderTelemetry): LintReport;
  recommendChart(rows: DataRow[], intent?: string): RecommendResult;
  listThemes(): ThemeMeta[];
  getTheme(id: ThemeId): ThemeTokens;
  listExamples(): ExampleEntry[];
  getExample(id: string): ExampleEntry | undefined;
}
