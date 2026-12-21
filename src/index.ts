import {
  PressPlotError,
  type ChartSpec,
  type PressPlotCore,
  type RenderFromCsvOptions,
  type RenderResult,
} from "./types/index.js";
import { parseCsv } from "./csv/index.js";
import { lintChart } from "./linter/index.js";
import { getTheme, listThemes } from "./themes/index.js";
import { recommendChart } from "./recommend/index.js";
import {
  getExample,
  listExamples,
  renderSlopBeforeExample,
} from "./examples/index.js";
import { renderChart, renderReport } from "./render/index.js";

export const VERSION = "0.1.2";

/**
 * Parses CSV/TSV/semicolon text and renders a PressPlot chart directly,
 * auto-selecting the best chart type when `options.spec.type` is omitted.
 */
export function renderFromCsv(
  csvText: string,
  options?: RenderFromCsvOptions,
): RenderResult {
  const parsed = parseCsv(csvText, options?.csv);
  if (parsed.rows.length === 0) {
    throw new PressPlotError(
      "EMPTY_DATA",
      "CSV input contains no data rows.",
      { field: "csv" },
    );
  }

  const partialSpec = options?.spec ?? {};
  let fullSpec: ChartSpec;

  if (partialSpec.type) {
    const title =
      partialSpec.title ??
      `${partialSpec.type} of ${partialSpec.y ?? partialSpec.valueField ?? "values"}`;
    fullSpec = {
      schemaVersion: "1.0",
      ...partialSpec,
      type: partialSpec.type,
      title,
      x: partialSpec.x ?? parsed.headers[0] ?? "",
      y: partialSpec.y ?? partialSpec.valueField ?? parsed.headers[1] ?? "",
      data: parsed.rows,
    };
  } else {
    const rec = recommendChart(parsed.rows, options?.intent);
    const top = rec.recommendations[0];
    if (!top) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        "Unable to infer a chart type from the supplied CSV data.",
        { field: "csv" },
      );
    }
    fullSpec = {
      ...top.spec,
      ...partialSpec,
      data: parsed.rows,
    };
  }

  return renderChart(fullSpec, options);
}

/**
 * Default browser-safe PressPlotCore implementation shared across
 * CLI, MCP server, Pi extension, and the browser Playground.
 */
export const pressPlotCore: PressPlotCore = {
  version: VERSION,
  renderChart,
  renderFromCsv,
  renderReport,
  parseCsv,
  lintChart,
  recommendChart,
  listThemes,
  getTheme,
  listExamples,
  getExample,
};

export {
  renderChart,
  renderReport,
  parseCsv,
  lintChart,
  recommendChart,
  listThemes,
  getTheme,
  listExamples,
  getExample,
  renderSlopBeforeExample,
};

export * from "./types/index.js";
export default pressPlotCore;
