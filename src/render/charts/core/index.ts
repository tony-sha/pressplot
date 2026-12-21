import {
  PressPlotError,
  type ChartSpec,
  type CoreChartType,
} from "../../../types/index.js";
import { renderBar } from "./bar.js";
import { renderLine } from "./line.js";
import { renderArea } from "./area.js";
import { renderScatter } from "./scatter.js";
import { renderDumbbell } from "./dumbbell.js";
import { renderWaterfall } from "./waterfall.js";
import { renderSlope } from "./slope.js";
import { renderSparkgrid } from "./sparkgrid.js";
import type {
  CoreChartRenderer,
  CoreChartRendererContext,
  CoreChartRenderOutput,
} from "./shared.js";

export type {
  CoreChartRenderer,
  CoreChartRendererContext,
  CoreChartRenderOutput,
};

export {
  renderBar,
  renderLine,
  renderArea,
  renderScatter,
  renderDumbbell,
  renderWaterfall,
  renderSlope,
  renderSparkgrid,
};

export const CORE_CHART_RENDERERS: ReadonlyMap<CoreChartType, CoreChartRenderer> =
  new Map<CoreChartType, CoreChartRenderer>([
    ["bar", renderBar],
    ["line", renderLine],
    ["area", renderArea],
    ["scatter", renderScatter],
    ["dumbbell", renderDumbbell],
    ["waterfall", renderWaterfall],
    ["slope", renderSlope],
    ["sparkgrid", renderSparkgrid],
  ]);

/**
 * Dispatches any of the 8 core chart types to its deterministic SVG renderer.
 */
export function renderCoreChart(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): CoreChartRenderOutput {
  const renderer = CORE_CHART_RENDERERS.get(spec.type as CoreChartType);
  if (!renderer) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Unsupported core chart type "${String(spec.type)}".`,
      { field: "type" },
    );
  }
  return renderer(spec, ctx);
}
