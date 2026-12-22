import fs from "node:fs";
import path from "node:path";
import type { PressPlotCore } from "../types/api.js";
import type {
  ChartSpec,
  DataRow,
  RenderFormat,
  ReportLayoutMode,
  ReportLintSummary,
  ReportSpec,
  ReportThemeSwitchMode,
  ThemeId,
} from "../types/index.js";
import { CHART_TYPES, PressPlotError, THEME_IDS } from "../types/index.js";
import { LOCALE_OPTIONS, parseLocaleOptionOrThrow } from "../utils/locale.js";
import { WriteSandbox } from "../mcp/sandbox.js";
import type {
  PiExtensionAPI,
  PiExtensionContext,
  PiExtensionFactory,
  PiToolResult,
} from "./types.js";

const DEFAULT_CORE_SPECIFIER = "../index.js";
const INLINE_SIZE_WARNING_BYTES = 18 * 1024;
const REPORT_LAYOUTS: readonly ReportLayoutMode[] = ["tabs", "scroll"];
const REPORT_THEME_SWITCHES: readonly ReportThemeSwitchMode[] = ["pair", "none", "all"];

export interface PressPlotPiExtensionOptions {
  /** Explicit sandbox root directory for `pressplot_report` outputPath writes. */
  outputDir?: string;
  /** Optional write size limit override passed to WriteSandbox. */
  maxWriteBytes?: number;
}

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

function parseOptionalEnum<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  field: string,
): T | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || !(allowed as readonly string[]).includes(raw)) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Invalid ${field}: "${String(raw)}". Expected one of: ${allowed.join(", ")}.`,
      { field },
    );
  }
  return raw as T;
}

function compactReportLintSummary(summary: ReportLintSummary): Record<string, unknown> {
  return {
    averageScore: summary.averageScore,
    minScore: summary.minScore,
    errors: summary.errors,
    warnings: summary.warnings,
    charts: summary.charts.map((entry) => {
      let errorCount = 0;
      let warningCount = 0;
      let infoCount = 0;
      for (const finding of entry.findings) {
        if (finding.severity === "error") errorCount++;
        else if (finding.severity === "warning") warningCount++;
        else infoCount++;
      }
      return {
        sectionIndex: entry.sectionIndex,
        chartIndex: entry.chartIndex,
        title: entry.title,
        score: entry.score,
        findingCount: entry.findings.length,
        errorCount,
        warningCount,
        infoCount,
      };
    }),
  };
}

/**
 * Pure, side-effect-free factory registering 5 PressPlot tools and 2 slash
 * commands onto a Pi 1.10.0 ExtensionAPI without mutating built-in tools.
 *
 * File writes from `pressplot_report` are fail-closed (`WRITE_DISABLED`) unless
 * `options.outputDir` or `PRESSPLOT_OUTPUT_DIR` is explicitly configured, and
 * always execute through `WriteSandbox` (O_NOFOLLOW, `.html` only).
 */
export function createPressPlotPiExtension(
  core?: PressPlotCore,
  options?: PressPlotPiExtensionOptions,
): PiExtensionFactory {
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
              lang: { type: "string", enum: [...LOCALE_OPTIONS] },
              data: { type: "array", items: { type: "object" } },
            },
          },
          format: { type: "string", enum: ["svg", "html"] },
          theme: { type: "string", enum: [...THEME_IDS] },
          lang: {
            type: "string",
            enum: [...LOCALE_OPTIONS],
            description: "Output chrome locale ('auto', 'en', 'zh-CN', 'zh'; zh-TW/zh-HK map to zh-CN).",
          },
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
          const lang = parseLocaleOptionOrThrow(params.lang, "lang");
          const result = resolved.renderChart(params.spec as unknown as ChartSpec, {
            format,
            theme: typeof params.theme === "string" ? (params.theme as ThemeId) : undefined,
            lang,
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
          lang: {
            type: "string",
            enum: [...LOCALE_OPTIONS],
            description: "Output chrome locale ('auto', 'en', 'zh-CN', 'zh'; zh-TW/zh-HK map to zh-CN).",
          },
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
          const lang = parseLocaleOptionOrThrow(params.lang, "lang");
          const partialSpec = isObject(params.spec)
            ? (params.spec as Partial<Omit<ChartSpec, "data">>)
            : {};
          const requestedType = typeof params.type === "string" ? params.type : "auto";
          const intent = typeof params.intent === "string" ? params.intent : undefined;

          const result = hasCsv
            ? resolved.renderFromCsv(params.csv as string, {
                format,
                theme,
                lang,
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
                return resolved.renderChart(spec, { format, theme, lang, compact: true });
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

    pi.registerTool({
      name: "pressplot_report",
      label: "PressPlot Report",
      description:
        "Render a multi-chart PressPlot ReportSpec (1..12 sections, 1..24 plates, masthead, KPI strip, callouts, footer) to a self-contained HTML report with theme switching and print CSS.",
      promptSnippet:
        "Render a multi-chart ReportSpec into a self-contained publication HTML report with optional sandboxed .html write.",
      promptGuidelines: [
        "Set outputPath (relative .html file) when PRESSPLOT_OUTPUT_DIR or extension outputDir is configured so responses stay compact under Pi's 20 KiB tool limit.",
        "Use themeSwitch: 'pair' (default) for authentic light/dark art variants with ~2x payload; inspect lintSummary.errors and fix findings before publishing.",
      ],
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["spec"],
        properties: {
          spec: {
            type: "object",
            required: ["title", "sections"],
            properties: {
              schemaVersion: { type: "string", enum: ["1.0"] },
              theme: { type: "string", enum: [...THEME_IDS] },
              themeSwitch: { type: "string", enum: ["pair", "none", "all"] },
              layout: { type: "string", enum: ["tabs", "scroll"] },
              lang: { type: "string", enum: [...LOCALE_OPTIONS] },
              kicker: { type: "string" },
              title: { type: "string" },
              subtitle: { type: "string" },
              meta: { type: "array", items: { type: "object" } },
              kpis: { type: "array", items: { type: "object" } },
              sections: { type: "array", items: { type: "object" } },
              footer: { type: "object" },
            },
          },
          theme: { type: "string", enum: [...THEME_IDS] },
          layout: { type: "string", enum: ["tabs", "scroll"] },
          themeSwitch: { type: "string", enum: ["pair", "none", "all"] },
          lang: {
            type: "string",
            enum: [...LOCALE_OPTIONS],
            description: "Output chrome locale ('auto', 'en', 'zh-CN', 'zh'; zh-TW/zh-HK map to zh-CN).",
          },
          outputPath: {
            type: "string",
            description:
              "Relative .html path inside configured outputDir (or PRESSPLOT_OUTPUT_DIR). Fails closed with WRITE_DISABLED if unconfigured.",
          },
          overwrite: { type: "boolean" },
          includeMarkup: { type: "boolean" },
        },
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      async execute(_toolCallId, params, signal) {
        if (signal?.aborted) {
          return errResult("CANCELLED", "Report render cancelled by abort signal.");
        }
        try {
          if (!isObject(params.spec)) {
            return errResult("VALIDATION_ERROR", "Missing required object parameter: spec.");
          }
          const resolved = await getCore();

          const theme = parseOptionalEnum(params.theme, THEME_IDS, "theme");
          const layout = parseOptionalEnum(params.layout, REPORT_LAYOUTS, "layout");
          const themeSwitch = parseOptionalEnum(
            params.themeSwitch,
            REPORT_THEME_SWITCHES,
            "themeSwitch",
          );
          const lang = parseLocaleOptionOrThrow(params.lang, "lang");
          const reportSpec: ReportSpec = {
            ...(params.spec as unknown as ReportSpec),
            ...(theme !== undefined ? { theme } : {}),
            ...(layout !== undefined ? { layout } : {}),
            ...(themeSwitch !== undefined ? { themeSwitch } : {}),
            ...(lang !== undefined ? { lang } : {}),
          };

          const outputPathArg = typeof params.outputPath === "string" ? params.outputPath : undefined;
          const overwrite = params.overwrite === true;
          const includeMarkup = params.includeMarkup === true;

          let sandbox: WriteSandbox | undefined;
          if (outputPathArg !== undefined) {
            const configuredOutputDir = options?.outputDir ?? process.env.PRESSPLOT_OUTPUT_DIR;
            sandbox = new WriteSandbox(configuredOutputDir, options?.maxWriteBytes);
            if (!sandbox.enabled) {
              throw new PressPlotError(
                "WRITE_DISABLED",
                "File writing is disabled. Configure outputDir option or PRESSPLOT_OUTPUT_DIR environment variable to enable outputPath writes.",
                { field: "outputPath" },
              );
            }
            const ext = path.extname(outputPathArg.trim()).toLowerCase();
            if (ext !== ".html") {
              throw new PressPlotError(
                "SANDBOX_VIOLATION",
                `Extension "${ext || "(none)"}" is not allowed for pressplot_report. Only .html files may be written.`,
                { field: "outputPath" },
              );
            }
          }

          const result = resolved.renderReport(reportSpec);

          if (outputPathArg !== undefined && sandbox !== undefined) {
            const written = sandbox.writeFile(outputPathArg, result.html, { overwrite });
            const payload: Record<string, unknown> = {
              outputPath: written.outputPath,
              bytes: written.bytes,
              overwritten: written.overwritten,
              theme: result.theme,
              chartCount: result.chartCount,
              lintSummary: result.lintSummary,
            };
            if (includeMarkup) {
              payload.html = result.html;
            }
            let text = JSON.stringify(payload);
            let serializedBytes = Buffer.byteLength(text, "utf8");
            if (serializedBytes > INLINE_SIZE_WARNING_BYTES) {
              payload.lintSummary = compactReportLintSummary(result.lintSummary);
              payload.lintCompacted = true;
              text = JSON.stringify(payload);
              serializedBytes = Buffer.byteLength(text, "utf8");
            }
            if (serializedBytes > INLINE_SIZE_WARNING_BYTES) {
              payload.sizeWarning =
                `Serialized response is ${serializedBytes} bytes (> 18 KiB; html ${written.bytes} bytes). Omit includeMarkup to avoid host truncation (Pi 20 KiB limit).`;
            }
            return okResult(payload, {
              outputPath: written.outputPath,
              theme: result.theme,
              chartCount: result.chartCount,
              bytes: written.bytes,
              averageScore: result.lintSummary.averageScore,
              errors: result.lintSummary.errors,
              warnings: result.lintSummary.warnings,
            });
          }

          const inlineBytes = Buffer.byteLength(result.html, "utf8");
          const payload: Record<string, unknown> = {
            theme: result.theme,
            chartCount: result.chartCount,
            bytes: inlineBytes,
            lintSummary: result.lintSummary,
            html: result.html,
          };
          const serializedBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
          if (serializedBytes > INLINE_SIZE_WARNING_BYTES) {
            payload.sizeWarning =
              `Inline HTML report response is ${serializedBytes} bytes (> 18 KiB; html ${inlineBytes} bytes) and may be truncated by Pi (20 KiB limit). Configure outputDir or PRESSPLOT_OUTPUT_DIR and pass outputPath (e.g. "report.html").`;
          }
          return okResult(payload, {
            theme: result.theme,
            chartCount: result.chartCount,
            bytes: inlineBytes,
            averageScore: result.lintSummary.averageScore,
            errors: result.lintSummary.errors,
            warnings: result.lintSummary.warnings,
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
