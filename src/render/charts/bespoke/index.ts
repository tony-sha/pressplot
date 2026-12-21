import type { BespokeChartType, ChartSpec, RenderResult } from "../../../types/index.js";
import { PressPlotError } from "../../../types/index.js";
import { renderFocalBubble } from "./focal-bubble.js";
import { renderRadialMatrix } from "./radial-matrix.js";
import { renderSankey } from "./sankey.js";
import { renderSunburst } from "./sunburst.js";
import { renderChord } from "./chord.js";
import { renderRidgeline } from "./ridgeline.js";
import { renderBump } from "./bump.js";
import { renderMarimekko } from "./marimekko.js";
import { renderUpset } from "./upset.js";
import type { BespokeRenderContext } from "./shared.js";

export type { BespokeRenderContext } from "./shared.js";
export {
  renderFocalBubble,
  renderRadialMatrix,
  renderSankey,
  renderSunburst,
  renderChord,
  renderRidgeline,
  renderBump,
  renderMarimekko,
  renderUpset,
};

export type BespokeChartRenderer = (
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
) => RenderResult;

export const BESPOKE_CHART_RENDERERS: ReadonlyMap<
  BespokeChartType,
  BespokeChartRenderer
> = new Map<BespokeChartType, BespokeChartRenderer>([
  ["focal-bubble", renderFocalBubble],
  ["radial-matrix", renderRadialMatrix],
  ["sankey", renderSankey],
  ["sunburst", renderSunburst],
  ["chord", renderChord],
  ["ridgeline", renderRidgeline],
  ["bump", renderBump],
  ["marimekko", renderMarimekko],
  ["upset", renderUpset],
]);

export function isBespokeChartType(type: string): type is BespokeChartType {
  return BESPOKE_CHART_RENDERERS.has(type as BespokeChartType);
}

/**
 * Unified dispatcher for all 9 bespoke PressPlot infographic chart types.
 */
export function renderBespokeChart(
  spec: ChartSpec,
  ctx?: BespokeRenderContext,
): RenderResult {
  const renderer = BESPOKE_CHART_RENDERERS.get(spec.type as BespokeChartType);
  if (!renderer) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Unsupported bespoke chart type "${spec.type}".`,
      { field: "type" },
    );
  }
  return renderer(spec, ctx);
}
