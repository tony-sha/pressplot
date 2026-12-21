import fs from "node:fs";
import type { PressPlotCore } from "../types/api.js";
import type { ChartSpec, DataRow, RenderFormat, ThemeId } from "../types/index.js";
import { CHART_TYPES, PressPlotError, THEME_IDS } from "../types/index.js";
import type {
  PiExtensionAPI,
  PiExtensionContext,
  PiExtensionFactory,
  PiToolResult,
} from "./types.js";

const DEFAULT_CORE_SPECIFIER = "../index.js";

async function loadDefaultCore(): Promise<PressPlotCore> {
  const mod = (await import(DEFAULT_CORE_SPECIFIER)) as {
    pressPlotCore?: PressPlotCore;
    default?: PressPlotCore;
  };
  const core = mod.pressPlotCore ?? mod.default;
  if (!core) {
    throw new Error("Default PressPlotCore export not found in ../index.js");
  }
  return core;
}

function okResult(
  payload: unknown,
  details: Record<string, unknown>,
): PiToolResult<Record<string, unknown>> {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    details,
    isError: false,
  };
}

function errResult(
  code: string,
  message: string,
  details: Record<string, unknown> = {},
): PiToolResult<Record<string, unknown>> {
  return {
    content: [{ type: "text", text: JSON.stringify({ error: { code, message } }) }],
    details: { code, message, ...details },
    isError: true,
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeDelimiter(raw: unknown): "," | "\t" | ";" {
  if (raw === undefined || raw === ",") return ",";
  if (raw === "\t" || raw === "tab") return "\t";
  if (raw === ";") return ";";
  throw new PressPlotError("VALIDATION_ERROR", `Unsupported delimiter: ${String(raw)}`, {
    field: "delimiter",
  });
}

function handleError(err: unknown): PiToolResult<Record<string, unknown>> {
  if (err instanceof PressPlotError) {
    return errResult(err.code, err.message, {
      ...(err.field ? { field: err.field } : {}),
      ...(err.rowIndex !== undefined ? { rowIndex: err.rowIndex } : {}),
    });
  }
  return errResult("INTERNAL_ERROR", err instanceof Error ? err.message : String(err));
}

/**
 * Pure, side-effect-free factory registering 4 PressPlot tools and 2 slash
 * commands onto a Pi 1.10.0 ExtensionAPI without mutating built-in tools.
 */
export function createPressPlotPiExtension(core?: PressPlotCore): PiExtensionFactory {
  let cachedCore: PressPlotCore | undefined = core;

  const getCore = async (): Promise<PressPlotCore> => {
    if (cachedCore) return cachedCore;
    cachedCore = await loadDefaultCore();
    return cachedCore;
  };

  return (pi: PiExtensionAPI): void => {
    pi.registerTool({
      name: "pressplot_render",
      label: "PressPlot Render",
      description:
        "Render a PressPlot ChartSpec (17 chart types × 9 art-directed themes) to deterministic publication-grade SVG or interactive HTML with anti-slop lint score and telemetry.",
      promptSnippet:
        "Render a structured ChartSpec (17 core & bespoke chart types × 9 art themes) to deterministic SVG or HTML.",
      promptGuidelines: [
        "Write an insight-led headline in spec.title (e.g., 'Latency fell 62% after pooling') rather than generic labels like 'X vs Y'.",
        "Always include units (subtitle or yAxis.format) and source when available to maximize the anti-slop lint score.",
        "Use bespoke types (sankey, sunburst, chord, ridgeline, bump, marimekko, upset, radial-matrix, focal-bubble) when data fits rather than forcing bar/line charts.",
      ],
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["spec"],
        properties: {
          spec: {
            type: "object",
            required: ["type", "title", "data"],
            properties: {
              type: { type: "string", enum: [...CHART_TYPES] },
              title: { type: "string" },
              subtitle: { type: "string" },
              source: { type: "string" },
              theme: { type: "string", enum: [...THEME_IDS] },
              data: { type: "array", items: { type: "object" } },
            },
          },
          format: { type: "string", enum: ["svg", "html"] },
          theme: { type: "string", enum: [...THEME_IDS] },
          adaptiveDark: { type: "boolean" },
          width: { type: "number", minimum: 320, maximum: 2400 },
          height: { type: "number", minimum: 220, maximum: 2400 },
        },
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      async execute(_toolCallId, params, signal) {
        if (signal?.aborted) {
          return errResult("CANCELLED", "Render cancelled by abort signal.");
        }
        try {
          if (!isObject(params.spec)) {
            return errResult("VALIDATION_ERROR", "Missing required object parameter: spec.");
          }
          const resolved = await getCore();
          const format: RenderFormat = params.format === "html" ? "html" : "svg";
          const result = resolved.renderChart(params.spec as unknown as ChartSpec, {
            format,
            theme: typeof params.theme === "string" ? (params.theme as ThemeId) : undefined,
            adaptiveDark: typeof params.adaptiveDark === "boolean" ? params.adaptiveDark : undefined,
            width: typeof params.width === "number" ? params.width : undefined,
            height: typeof params.height === "number" ? params.height : undefined,
            compact: true,
          });
          return okResult(
            {
              format: result.format,
              theme: result.theme,
              chartType: result.chartType,
              width: result.width,
              height: result.height,
              bytes: result.bytes,
              score: result.lint.score,
              findings: result.lint.findings,
              telemetry: result.telemetry,
              content: result.content,
            },
            {
              chartType: result.chartType,
              theme: result.theme,
              format: result.format,
              bytes: result.bytes,
              score: result.lint.score,
              errorCount: result.lint.errorCount,
            },
          );
        } catch (err) {
          return handleError(err);
        }
      },
    });

    pi.registerTool({
      name: "pressplot_from_data",
      label: "PressPlot From Data",
      description:
        "Parse CSV/TSV/semicolon text or JSON rows and render a PressPlot chart directly, optionally auto-selecting the best chart type.",
      promptSnippet:
        "Turn raw CSV text or JSON rows directly into a publication-grade PressPlot SVG or HTML chart.",
      promptGuidelines: [
        "Pass type: 'auto' with a concise intent when unsure which of the 17 chart types best fits the dataset.",
        "Always inspect findings in the returned lint report and fix any error/warning items before finalizing.",
      ],
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          csv: { type: "string" },
          rows: { type: "array", items: { type: "object" } },
          delimiter: { type: "string", enum: [",", "\t", ";", "tab"] },
          type: { type: "string", enum: ["auto", ...CHART_TYPES] },
          intent: { type: "string" },
          spec: { type: "object" },
          format: { type: "string", enum: ["svg", "html"] },
          theme: { type: "string", enum: [...THEME_IDS] },
        },
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      async execute(_toolCallId, params, signal) {
        if (signal?.aborted) {
          return errResult("CANCELLED", "Render cancelled by abort signal.");
        }
        try {
          const hasCsv = typeof params.csv === "string";
          const hasRows = Array.isArray(params.rows);
          if (!hasCsv && !hasRows) {
            return errResult("VALIDATION_ERROR", "Provide either 'csv' string or 'rows' array.");
          }
          const resolved = await getCore();
          const format: RenderFormat = params.format === "html" ? "html" : "svg";
          const theme = typeof params.theme === "string" ? (params.theme as ThemeId) : undefined;
          const partialSpec = isObject(params.spec)
            ? (params.spec as Partial<Omit<ChartSpec, "data">>)
            : {};
          const requestedType = typeof params.type === "string" ? params.type : "auto";
          const intent = typeof params.intent === "string" ? params.intent : undefined;

          const result = hasCsv
            ? resolved.renderFromCsv(params.csv as string, {
                format,
                theme,
                compact: true,
                csv: { delimiter: normalizeDelimiter(params.delimiter) },
                spec: {
                  ...partialSpec,
                  ...(requestedType !== "auto" ? { type: requestedType as ChartSpec["type"] } : {}),
                },
                intent,
              })
            : (() => {
                const rows = params.rows as DataRow[];
                let spec: ChartSpec;
                if (requestedType === "auto" && !partialSpec.type) {
                  const rec = resolved.recommendChart(rows, intent);
                  const top = rec.recommendations[0];
                  if (!top) {
                    throw new PressPlotError(
                      "VALIDATION_ERROR",
                      "Unable to recommend a chart type for the supplied rows.",
                    );
                  }
                  spec = { ...top.spec, ...partialSpec, data: rows };
                } else {
                  const type = (
                    requestedType !== "auto" ? requestedType : partialSpec.type
                  ) as ChartSpec["type"];
                  spec = {
                    title: partialSpec.title ?? `${type} chart`,
                    ...partialSpec,
                    type,
                    data: rows,
                  };
                }
                return resolved.renderChart(spec, { format, theme, compact: true });
              })();

          return okResult(
            {
              format: result.format,
              theme: result.theme,
              chartType: result.chartType,
              width: result.width,
              height: result.height,
              bytes: result.bytes,
              score: result.lint.score,
              findings: result.lint.findings,
              telemetry: result.telemetry,
              content: result.content,
            },
            {
              chartType: result.chartType,
              theme: result.theme,
              format: result.format,
              bytes: result.bytes,
              score: result.lint.score,
              errorCount: result.lint.errorCount,
            },
          );
        } catch (err) {
          return handleError(err);
        }
      },
    });

    pi.registerTool({
      name: "pressplot_critique",
      label: "PressPlot Critique",
      description:
        "Lint a PressPlot ChartSpec for anti-slop issues (truncated baselines, spaghetti series, generic titles, missing units/sources, bespoke chart warnings) and return a 0-100 score.",
      promptSnippet:
        "Run the deterministic PressPlot anti-slop linter on a ChartSpec to score quality (0-100) and get fix suggestions.",
      promptGuidelines: [
        "Fix all error-severity findings (especially truncated-bar-baseline and slope-period-mismatch) before presenting charts.",
      ],
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["spec"],
        properties: {
          spec: { type: "object" },
        },
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      async execute(_toolCallId, params, signal) {
        if (signal?.aborted) {
          return errResult("CANCELLED", "Critique cancelled by abort signal.");
        }
        try {
          if (!isObject(params.spec)) {
            return errResult("VALIDATION_ERROR", "Missing required object parameter: spec.");
          }
          const resolved = await getCore();
          const report = resolved.lintChart(params.spec as unknown as ChartSpec);
          return okResult(report, {
            score: report.score,
            passed: report.passed,
            errorCount: report.errorCount,
            warningCount: report.warningCount,
            infoCount: report.infoCount,
          });
        } catch (err) {
          return handleError(err);
        }
      },
    });

    pi.registerTool({
      name: "pressplot_recommend",
      label: "PressPlot Recommend",
      description:
        "Analyze tabular rows or CSV text and recommend the top PressPlot chart types across all 17 core and bespoke infographics with ready-to-render specs.",
      promptSnippet:
        "Infer column roles from rows or CSV and recommend the best PressPlot chart types with ready specs.",
      promptGuidelines: [
        "Provide an intent phrase when multiple chart families fit (e.g., flow, hierarchy, distribution, rank shift, set overlap).",
      ],
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          rows: { type: "array", items: { type: "object" } },
          csv: { type: "string" },
          delimiter: { type: "string", enum: [",", "\t", ";", "tab"] },
          intent: { type: "string" },
        },
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      async execute(_toolCallId, params, signal) {
        if (signal?.aborted) {
          return errResult("CANCELLED", "Recommendation cancelled by abort signal.");
        }
        try {
          const resolved = await getCore();
          let rows: DataRow[];
          if (Array.isArray(params.rows)) {
            rows = params.rows as DataRow[];
          } else if (typeof params.csv === "string") {
            const parsed = resolved.parseCsv(params.csv, {
              delimiter: normalizeDelimiter(params.delimiter),
            });
            rows = parsed.rows;
          } else {
            return errResult("VALIDATION_ERROR", "Provide either 'rows' array or 'csv' string.");
          }
          const intent = typeof params.intent === "string" ? params.intent : undefined;
          const result = resolved.recommendChart(rows, intent);
          return okResult(result, {
            topType: result.recommendations[0]?.type ?? null,
            recommendationCount: result.recommendations.length,
          });
        } catch (err) {
          return handleError(err);
        }
      },
    });

    pi.registerCommand("pressplot-themes", {
      description: "List all 9 art-directed PressPlot design systems and adaptive auto mode.",
      async handler(_args: string, ctx: PiExtensionContext) {
        try {
          const resolved = await getCore();
          const themes = resolved.listThemes();
          const lines = themes.map(
            (t) => `${t.id} (${t.category}): ${t.name} — ${t.summary}`,
          );
          ctx.ui?.notify(lines.join("\n"), "info");
        } catch (err) {
          ctx.ui?.notify(
            `PressPlot themes error: ${err instanceof Error ? err.message : String(err)}`,
            "error",
          );
        }
      },
    });

    pi.registerCommand("pressplot-lint", {
      description: "Lint a ChartSpec JSON file path or inline JSON string.",
      async handler(args: string, ctx: PiExtensionContext) {
        const trimmed = args.trim();
        if (!trimmed) {
          ctx.ui?.notify("Usage: /pressplot-lint <spec.json | inline JSON>", "warning");
          return;
        }
        try {
          const raw = trimmed.startsWith("{")
            ? trimmed
            : fs.readFileSync(trimmed, "utf8");
          const spec = JSON.parse(raw) as ChartSpec;
          const resolved = await getCore();
          const report = resolved.lintChart(spec);
          const summary = [
            `Score: ${report.score}/100 (${report.passed ? "PASS" : "FAIL"} — ${report.errorCount}e / ${report.warningCount}w / ${report.infoCount}i)`,
            ...report.findings.map((f) => `[${f.severity}] ${f.ruleId}: ${f.message}`),
          ].join("\n");
          ctx.ui?.notify(summary, report.passed ? "info" : "warning");
        } catch (err) {
          ctx.ui?.notify(
            `PressPlot lint error: ${err instanceof Error ? err.message : String(err)}`,
            "error",
          );
        }
      },
    });
  };
}

const pressPlotExtension: PiExtensionFactory = createPressPlotPiExtension();
export default pressPlotExtension;
