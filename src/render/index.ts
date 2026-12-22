import {
  PressPlotError,
  type ChartSpec,
  type LintFinding,
  type LintReport,
  type RenderOptions,
  type RenderResult,
} from "../types/index.js";
import { resolveChartLocale } from "../utils/locale.js";
import { utf8ByteLength } from "./charts/bespoke/shared.js";
import { isBespokeChartType, renderBespokeChart } from "./charts/bespoke/index.js";
import { renderCoreChart } from "./charts/core/index.js";
import { wrapInteractiveHtml } from "./html-wrapper.js";

export { wrapInteractiveHtml, STRICT_HTML_CSP, escapeHtml, safeJsonForScript } from "./html-wrapper.js";
export { renderReport } from "./report.js";
export { buildThemeFrame, seriesFill, haloAttrs, architectHatchIds } from "./chrome.js";
export { SvgBuilder, el, text, tspan, textPath, formatAttrs } from "./svg-builder.js";
export { CORE_CHART_RENDERERS, renderCoreChart } from "./charts/core/index.js";
export { BESPOKE_CHART_RENDERERS, isBespokeChartType, renderBespokeChart } from "./charts/bespoke/index.js";

function buildLintReport(findings: readonly LintFinding[]): LintReport {
  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  for (let i = 0; i < findings.length; i++) {
    const f = findings[i]!;
    if (f.severity === "error") errorCount++;
    else if (f.severity === "warning") warningCount++;
    else infoCount++;
  }
  const rawScore = 100 - 25 * errorCount - 10 * warningCount - 3 * infoCount;
  const score = Math.max(0, Math.min(100, rawScore));
  return {
    score,
    passed: errorCount === 0,
    errorCount,
    warningCount,
    infoCount,
    findings: [...findings],
  };
}

/**
 * Unified renderer dispatching all 17 PressPlot chart types (8 core + 9 bespoke),
 * applying the deterministic anti-slop linter, and optionally wrapping the SVG
 * into a CSP-hardened self-contained interactive HTML document.
 */
export function renderChart(
  spec: ChartSpec,
  options?: RenderOptions,
): RenderResult {
  if (!spec || typeof spec !== "object") {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "ChartSpec must be a non-null object.",
      { field: "spec" },
    );
  }
  if (typeof spec.type !== "string" || spec.type.trim().length === 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "ChartSpec requires a valid chart type.",
      { field: "type" },
    );
  }

  const effectiveSpec: ChartSpec = {
    ...spec,
    ...(options?.theme !== undefined ? { theme: options.theme } : {}),
    ...(options?.adaptiveDark !== undefined
      ? { adaptiveDark: options.adaptiveDark }
      : {}),
    ...(options?.width !== undefined ? { width: options.width } : {}),
    ...(options?.height !== undefined ? { height: options.height } : {}),
    ...(options?.title !== undefined ? { title: options.title } : {}),
    ...(options?.subtitle !== undefined ? { subtitle: options.subtitle } : {}),
    ...(options?.source !== undefined ? { source: options.source } : {}),
    ...(options?.lang !== undefined ? { lang: options.lang } : {}),
  };

  const locale = resolveChartLocale(effectiveSpec, options?.lang);

  let baseResult: RenderResult;
  if (isBespokeChartType(effectiveSpec.type)) {
    baseResult = renderBespokeChart(effectiveSpec, {
      theme: options?.theme,
      adaptiveDark: options?.adaptiveDark,
      width: options?.width,
      height: options?.height,
      compact: options?.compact,
      title: options?.title,
      subtitle: options?.subtitle,
      source: options?.source,
      hashSeed: options?.hashSeed,
      locale,
    });
  } else {
    const out = renderCoreChart(effectiveSpec, {
      theme: options?.theme,
      adaptiveDark: options?.adaptiveDark,
      width: options?.width,
      height: options?.height,
      compact: options?.compact,
      hashSeed: options?.hashSeed,
      locale,
    });
    const lint = buildLintReport(out.findings);
    baseResult = {
      format: "svg",
      content: out.svg,
      svg: out.svg,
      width: out.width,
      height: out.height,
      theme: out.theme,
      chartType: effectiveSpec.type,
      adaptiveDark: out.adaptiveDark,
      lint,
      telemetry: out.telemetry,
      bytes: utf8ByteLength(out.svg),
      idPrefix: out.idPrefix,
    };
  }

  if (options?.format === "html") {
    const html = wrapInteractiveHtml({
      svg: baseResult.svg,
      title: effectiveSpec.title,
      subtitle: effectiveSpec.subtitle,
      source: effectiveSpec.source,
      note: effectiveSpec.note,
      caption: effectiveSpec.caption,
      theme: baseResult.theme,
      chartType: baseResult.chartType,
      width: baseResult.width,
      height: baseResult.height,
      adaptiveDark: baseResult.adaptiveDark,
      idPrefix: baseResult.idPrefix,
      lint: baseResult.lint,
      telemetry: baseResult.telemetry,
      data: options.includeDataPayload ? effectiveSpec.data : undefined,
      lang: locale,
    });
    return {
      ...baseResult,
      format: "html",
      content: html,
      html,
      bytes: utf8ByteLength(html),
    };
  }

  return baseResult;
}
