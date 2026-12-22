import path from "node:path";
import type { PressPlotCore } from "../types/api.js";
import type {
  ChartSpec,
  DataRow,
  RenderFormat,
  ReportLayoutMode,
  ReportLintSummary,
  ReportResult,
  ReportSpec,
  ReportThemeSwitchMode,
  ThemeId,
} from "../types/index.js";
import { CHART_TYPES, PressPlotError, THEME_IDS } from "../types/index.js";
import { LOCALE_OPTIONS, parseLocaleOptionOrThrow } from "../utils/locale.js";
import type { WriteSandbox } from "./sandbox.js";

const REPORT_LAYOUTS: readonly ReportLayoutMode[] = ["tabs", "scroll"];
const REPORT_THEME_SWITCHES: readonly ReportThemeSwitchMode[] = ["pair", "none", "all"];

/** Threshold below Pi 1.10.0 `limitMcpContent` 20 KiB cap to warn callers cleanly. */
export const INLINE_SIZE_WARNING_BYTES = 18 * 1024;

export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolAnnotations;
}

export interface McpToolContentItem {
  type: "text";
  text: string;
}

export interface McpToolCallResult {
  content: McpToolContentItem[];
  isError?: boolean;
}

const RENDER_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const READONLY_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const OUTPUT_PROPS = {
  format: {
    type: "string",
    enum: ["svg", "html"],
    description: "Output format. Defaults to svg.",
  },
  theme: {
    type: "string",
    enum: [...THEME_IDS],
    description: "Art-directed theme ID (9 concrete themes + auto).",
  },
  lang: {
    type: "string",
    enum: [...LOCALE_OPTIONS],
    description:
      "Output chrome locale ('auto', 'en', 'zh-CN', 'zh'; zh-TW/zh-HK normalize to zh-CN). Defaults to auto-detecting from input text.",
  },
  adaptiveDark: {
    type: "boolean",
    description: "Emit scoped prefers-color-scheme: dark CSS overrides.",
  },
  width: {
    type: "number",
    minimum: 320,
    maximum: 2400,
    description: "Logical SVG width in pixels (320..2400).",
  },
  height: {
    type: "number",
    minimum: 220,
    maximum: 2400,
    description: "Logical SVG height in pixels (220..2400).",
  },
  outputPath: {
    type: "string",
    description:
      "Optional relative .svg/.html path inside --output-dir. Requires the server to be started with --output-dir.",
  },
  overwrite: {
    type: "boolean",
    description: "Whether to overwrite an existing outputPath file. Defaults to false.",
  },
  includeMarkup: {
    type: "boolean",
    description:
      "When outputPath is written, also inline full SVG/HTML markup in the response. Defaults to false to stay compact under 20 KiB.",
  },
};

export const PRESSPLOT_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "pressplot_render",
    description:
      "Render a structured PressPlot ChartSpec (17 chart types × 9 art-directed themes) to deterministic publication-grade SVG or interactive HTML with anti-slop lint report and telemetry.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["spec"],
      properties: {
        spec: {
          type: "object",
          description: "PressPlot ChartSpec with type, title, data rows, and encoding fields.",
          required: ["type", "title", "data"],
          properties: {
            type: { type: "string", enum: [...CHART_TYPES] },
            title: { type: "string" },
            subtitle: { type: "string" },
            kicker: { type: "string" },
            source: { type: "string" },
            note: { type: "string" },
            plate: { type: "string" },
            theme: { type: "string", enum: [...THEME_IDS] },
            lang: {
              type: "string",
              enum: [...LOCALE_OPTIONS],
              description: "Output chrome locale ('auto', 'en', 'zh-CN', 'zh'; zh-TW/zh-HK map to zh-CN).",
            },
            data: { type: "array", items: { type: "object" } },
          },
        },
        ...OUTPUT_PROPS,
      },
    },
    annotations: RENDER_ANNOTATIONS,
  },
  {
    name: "pressplot_from_data",
    description:
      "Parse raw CSV/TSV/semicolon text (or JSON rows) and render a PressPlot chart with optional automatic chart-type recommendation.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        csv: {
          type: "string",
          description: "Raw RFC 4180 CSV/TSV/semicolon text.",
        },
        rows: {
          type: "array",
          items: { type: "object" },
          description: "Tabular JSON rows (alternative to csv).",
        },
        delimiter: {
          type: "string",
          enum: [",", "\t", ";", "tab"],
          description: "CSV delimiter (defaults to comma).",
        },
        type: {
          type: "string",
          enum: ["auto", ...CHART_TYPES],
          description: "Chart type, or 'auto' to pick the top recommended type.",
        },
        intent: {
          type: "string",
          description: "Optional analytical intent used when type is 'auto'.",
        },
        spec: {
          type: "object",
          description: "Optional partial ChartSpec overrides (x, y, series, title, subtitle, source, lang, etc.).",
        },
        ...OUTPUT_PROPS,
      },
    },
    annotations: RENDER_ANNOTATIONS,
  },
  {
    name: "pressplot_critique",
    description:
      "Run the deterministic PressPlot anti-slop linter on a ChartSpec and return a 0-100 score with actionable findings and fix suggestions.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["spec"],
      properties: {
        spec: {
          type: "object",
          description: "PressPlot ChartSpec to evaluate.",
        },
      },
    },
    annotations: READONLY_ANNOTATIONS,
  },
  {
    name: "pressplot_recommend",
    description:
      "Infer column roles from tabular rows (or CSV) and recommend the top chart types (across all 17 core + bespoke types) with ready-to-render specs.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        rows: {
          type: "array",
          items: { type: "object" },
          description: "Tabular JSON rows.",
        },
        csv: {
          type: "string",
          description: "Raw CSV text (alternative to rows).",
        },
        delimiter: {
          type: "string",
          enum: [",", "\t", ";", "tab"],
        },
        intent: {
          type: "string",
          description: "Optional goal or question (e.g., 'show flow between stages', 'compare before vs after').",
        },
      },
    },
    annotations: READONLY_ANNOTATIONS,
  },
  {
    name: "pressplot_themes",
    description:
      "List all 9 art-directed PressPlot design systems (6 light editorial/print + 3 dark engineering/scientific) and adaptive auto mode with metadata and pairing defaults.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
    annotations: READONLY_ANNOTATIONS,
  },
  {
    name: "pressplot_examples",
    description:
      "List curated PressPlot example specs across core and bespoke infographics, or fetch a single example spec by ID.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: {
          type: "string",
          description: "Optional example ID to retrieve with its full ChartSpec.",
        },
        category: {
          type: "string",
          enum: ["core", "bespoke"],
          description: "Optional filter by chart category.",
        },
        includeSpec: {
          type: "boolean",
          description: "When listing multiple examples, include full spec payloads (default false).",
        },
      },
    },
    annotations: READONLY_ANNOTATIONS,
  },
  {
    name: "pressplot_report",
    description:
      "Render a multi-chart PressPlot ReportSpec (1..12 sections, 1..24 plates, masthead, KPI strip, callouts, footer) to a self-contained publication HTML report with theme switching and print CSS.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["spec"],
      properties: {
        spec: {
          type: "object",
          description: "PressPlot ReportSpec with title and non-empty sections array.",
          required: ["title", "sections"],
          properties: {
            schemaVersion: { type: "string", enum: ["1.0"] },
            theme: { type: "string", enum: [...THEME_IDS] },
            themeSwitch: { type: "string", enum: ["pair", "none", "all"] },
            layout: { type: "string", enum: ["tabs", "scroll"] },
            lang: {
              type: "string",
              enum: [...LOCALE_OPTIONS],
              description: "Output chrome locale ('auto', 'en', 'zh-CN', 'zh'; zh-TW/zh-HK map to zh-CN).",
            },
            kicker: { type: "string" },
            title: { type: "string" },
            subtitle: { type: "string" },
            meta: { type: "array", items: { type: "object" } },
            kpis: { type: "array", items: { type: "object" } },
            sections: { type: "array", items: { type: "object" } },
            footer: { type: "object" },
          },
        },
        theme: {
          type: "string",
          enum: [...THEME_IDS],
          description: "Optional theme override for the report.",
        },
        layout: {
          type: "string",
          enum: ["tabs", "scroll"],
          description: "Report reading layout override ('tabs' or 'scroll').",
        },
        themeSwitch: {
          type: "string",
          enum: ["pair", "none", "all"],
          description: "Pre-rendered theme variants ('pair' default, 'none', or 'all').",
        },
        lang: {
          type: "string",
          enum: [...LOCALE_OPTIONS],
          description:
            "Optional output chrome locale override ('auto', 'en', 'zh-CN', 'zh'; zh-TW/zh-HK map to zh-CN).",
        },
        outputPath: {
          type: "string",
          description:
            "Optional relative .html path inside --output-dir. Requires the server to be started with --output-dir.",
        },
        overwrite: {
          type: "boolean",
          description: "Whether to overwrite an existing outputPath file. Defaults to false.",
        },
        includeMarkup: {
          type: "boolean",
          description:
            "When outputPath is written, also inline full HTML markup in the response. Defaults to false to stay compact under 20 KiB.",
        },
      },
    },
    annotations: RENDER_ANNOTATIONS,
  },
];

function jsonText(payload: unknown, isError = false): McpToolCallResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    ...(isError ? { isError: true } : {}),
  };
}

function errorResult(code: string, message: string, details?: Record<string, unknown>): McpToolCallResult {
  return jsonText({ error: { code, message, ...(details ? { details } : {}) } }, true);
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

function buildRenderResponse(
  result: ReturnType<PressPlotCore["renderChart"]>,
  sandbox: WriteSandbox,
  args: Record<string, unknown>,
): McpToolCallResult {
  const outputPathArg = typeof args.outputPath === "string" ? args.outputPath : undefined;
  const overwrite = args.overwrite === true;
  const includeMarkup = args.includeMarkup === true;

  if (outputPathArg !== undefined) {
    const written = sandbox.writeFile(outputPathArg, result.content, { overwrite });
    const payload: Record<string, unknown> = {
      outputPath: written.outputPath,
      bytes: written.bytes,
      overwritten: written.overwritten,
      format: result.format,
      theme: result.theme,
      chartType: result.chartType,
      width: result.width,
      height: result.height,
      score: result.lint.score,
      findings: result.lint.findings,
      telemetry: result.telemetry,
    };
    if (includeMarkup) {
      payload.content = result.content;
      const serialized = jsonText(payload);
      const serializedBytes = Buffer.byteLength(serialized.content[0]!.text, "utf8");
      if (serializedBytes > INLINE_SIZE_WARNING_BYTES) {
        payload.sizeWarning =
          `Serialized MCP response is ${serializedBytes} bytes (> 18 KiB; markup ${written.bytes} bytes). Omit includeMarkup to avoid MCP host truncation (e.g. Pi 20 KiB limit).`;
        return jsonText(payload);
      }
      return serialized;
    }
    return jsonText(payload);
  }

  const inlineBytes = Buffer.byteLength(result.content, "utf8");
  const payload: Record<string, unknown> = {
    format: result.format,
    theme: result.theme,
    chartType: result.chartType,
    width: result.width,
    height: result.height,
    bytes: inlineBytes,
    score: result.lint.score,
    findings: result.lint.findings,
    telemetry: result.telemetry,
    content: result.content,
  };

  const serialized = jsonText(payload);
  const serializedBytes = Buffer.byteLength(serialized.content[0]!.text, "utf8");
  if (serializedBytes > INLINE_SIZE_WARNING_BYTES) {
    payload.sizeWarning =
      `Inline ${result.format} response is ${serializedBytes} bytes (> 18 KiB; markup ${inlineBytes} bytes) and may be truncated by hosts such as Pi (20 KiB limit). Restart with --output-dir <dir> and pass outputPath, or request format: "svg".`;
    return jsonText(payload);
  }

  return serialized;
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

function assertReportHtmlExtension(sandbox: WriteSandbox, outputPathArg: string): void {
  if (!sandbox.enabled) {
    throw new PressPlotError(
      "WRITE_DISABLED",
      "File writing is disabled. Restart the MCP server with --output-dir <dir> to enable outputPath writes.",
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

function buildReportResponse(
  result: ReportResult,
  sandbox: WriteSandbox,
  args: Record<string, unknown>,
): McpToolCallResult {
  const outputPathArg = typeof args.outputPath === "string" ? args.outputPath : undefined;
  const overwrite = args.overwrite === true;
  const includeMarkup = args.includeMarkup === true;

  if (outputPathArg !== undefined) {
    assertReportHtmlExtension(sandbox, outputPathArg);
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

    let serialized = jsonText(payload);
    let serializedBytes = Buffer.byteLength(serialized.content[0]!.text, "utf8");
    if (serializedBytes > INLINE_SIZE_WARNING_BYTES) {
      payload.lintSummary = compactReportLintSummary(result.lintSummary);
      payload.lintCompacted = true;
      serialized = jsonText(payload);
      serializedBytes = Buffer.byteLength(serialized.content[0]!.text, "utf8");
    }
    if (serializedBytes > INLINE_SIZE_WARNING_BYTES) {
      payload.sizeWarning =
        `Serialized MCP response is ${serializedBytes} bytes (> 18 KiB; html ${written.bytes} bytes). Omit includeMarkup to avoid MCP host truncation (e.g. Pi 20 KiB limit).`;
      return jsonText(payload);
    }
    return serialized;
  }

  const inlineBytes = Buffer.byteLength(result.html, "utf8");
  const payload: Record<string, unknown> = {
    theme: result.theme,
    chartCount: result.chartCount,
    bytes: inlineBytes,
    lintSummary: result.lintSummary,
    html: result.html,
  };
  const serialized = jsonText(payload);
  const serializedBytes = Buffer.byteLength(serialized.content[0]!.text, "utf8");
  if (serializedBytes > INLINE_SIZE_WARNING_BYTES) {
    payload.sizeWarning =
      `Inline HTML report response is ${serializedBytes} bytes (> 18 KiB; html ${inlineBytes} bytes) and may be truncated by hosts such as Pi (20 KiB limit). Restart with --output-dir <dir> and pass outputPath (e.g. "report.html").`;
    return jsonText(payload);
  }
  return serialized;
}

function parseRenderOptions(args: Record<string, unknown>) {
  const format: RenderFormat = args.format === "html" ? "html" : "svg";
  const theme = typeof args.theme === "string" ? (args.theme as ThemeId) : undefined;
  const lang = parseLocaleOptionOrThrow(args.lang, "lang");
  const adaptiveDark = typeof args.adaptiveDark === "boolean" ? args.adaptiveDark : undefined;
  const width = typeof args.width === "number" ? args.width : undefined;
  const height = typeof args.height === "number" ? args.height : undefined;
  return {
    format,
    theme,
    lang,
    adaptiveDark,
    compact: true,
    width,
    height,
  };
}

export function executeMcpTool(
  name: string,
  rawArgs: unknown,
  core: PressPlotCore,
  sandbox: WriteSandbox,
): McpToolCallResult {
  const args = rawArgs === undefined ? {} : rawArgs;
  if (!isObject(args)) {
    return errorResult("VALIDATION_ERROR", "Tool arguments must be a JSON object.");
  }

  try {
    switch (name) {
      case "pressplot_render": {
        if (!isObject(args.spec)) {
          return errorResult("VALIDATION_ERROR", "Missing required object argument: spec.");
        }
        const spec = args.spec as unknown as ChartSpec;
        const result = core.renderChart(spec, parseRenderOptions(args));
        return buildRenderResponse(result, sandbox, args);
      }

      case "pressplot_from_data": {
        const hasCsv = typeof args.csv === "string";
        const hasRows = Array.isArray(args.rows);
        if (!hasCsv && !hasRows) {
          return errorResult("VALIDATION_ERROR", "Provide either 'csv' string or 'rows' array.");
        }
        const renderOpts = parseRenderOptions(args);
        const partialSpec = isObject(args.spec)
          ? (args.spec as Partial<Omit<ChartSpec, "data">>)
          : {};
        const requestedType = typeof args.type === "string" ? args.type : "auto";
        const intent = typeof args.intent === "string" ? args.intent : undefined;

        let result: ReturnType<PressPlotCore["renderChart"]>;
        if (hasCsv) {
          const delimiter = normalizeDelimiter(args.delimiter);
          const specOverrides: Partial<Omit<ChartSpec, "data">> = {
            ...partialSpec,
            ...(requestedType !== "auto" ? { type: requestedType as ChartSpec["type"] } : {}),
          };
          result = core.renderFromCsv(args.csv as string, {
            ...renderOpts,
            csv: { delimiter },
            spec: specOverrides,
            intent,
          });
        } else {
          const rows = args.rows as DataRow[];
          let spec: ChartSpec;
          if (requestedType === "auto" && !partialSpec.type) {
            const rec = core.recommendChart(rows, intent);
            const top = rec.recommendations[0];
            if (!top) {
              return errorResult("VALIDATION_ERROR", "Unable to recommend a chart type for the supplied rows.");
            }
            spec = { ...top.spec, ...partialSpec, data: rows };
          } else {
            const type = (requestedType !== "auto" ? requestedType : partialSpec.type) as ChartSpec["type"];
            spec = {
              title: partialSpec.title ?? `${type} chart`,
              ...partialSpec,
              type,
              data: rows,
            };
          }
          result = core.renderChart(spec, renderOpts);
        }

        return buildRenderResponse(result, sandbox, args);
      }

      case "pressplot_critique": {
        if (!isObject(args.spec)) {
          return errorResult("VALIDATION_ERROR", "Missing required object argument: spec.");
        }
        const report = core.lintChart(args.spec as unknown as ChartSpec);
        return jsonText(report);
      }

      case "pressplot_recommend": {
        let rows: DataRow[];
        if (Array.isArray(args.rows)) {
          rows = args.rows as DataRow[];
        } else if (typeof args.csv === "string") {
          const parsed = core.parseCsv(args.csv, { delimiter: normalizeDelimiter(args.delimiter) });
          rows = parsed.rows;
        } else {
          return errorResult("VALIDATION_ERROR", "Provide either 'rows' array or 'csv' string.");
        }
        const intent = typeof args.intent === "string" ? args.intent : undefined;
        const result = core.recommendChart(rows, intent);
        return jsonText(result);
      }

      case "pressplot_themes": {
        return jsonText({ themes: core.listThemes() });
      }

      case "pressplot_examples": {
        if (typeof args.id === "string") {
          const example = core.getExample(args.id);
          if (!example) {
            return errorResult("VALIDATION_ERROR", `Unknown example ID: "${args.id}"`);
          }
          return jsonText({ example });
        }
        const category = args.category === "core" || args.category === "bespoke" ? args.category : undefined;
        const includeSpec = args.includeSpec === true;
        const list = core
          .listExamples()
          .filter((entry) => (category ? entry.category === category : true))
          .map((entry) => (includeSpec ? entry : {
            id: entry.id,
            title: entry.title,
            chartType: entry.chartType,
            category: entry.category,
            defaultTheme: entry.defaultTheme,
            darkPairTheme: entry.darkPairTheme,
            description: entry.description,
          }));
        return jsonText({ examples: list });
      }

      case "pressplot_report": {
        if (!isObject(args.spec)) {
          return errorResult("VALIDATION_ERROR", "Missing required object argument: spec.");
        }
        const theme = parseOptionalEnum(args.theme, THEME_IDS, "theme");
        const layout = parseOptionalEnum(args.layout, REPORT_LAYOUTS, "layout");
        const themeSwitch = parseOptionalEnum(
          args.themeSwitch,
          REPORT_THEME_SWITCHES,
          "themeSwitch",
        );
        const lang = parseLocaleOptionOrThrow(args.lang, "lang");
        const reportSpec: ReportSpec = {
          ...(args.spec as unknown as ReportSpec),
          ...(theme !== undefined ? { theme } : {}),
          ...(layout !== undefined ? { layout } : {}),
          ...(themeSwitch !== undefined ? { themeSwitch } : {}),
          ...(lang !== undefined ? { lang } : {}),
        };
        if (typeof args.outputPath === "string") {
          assertReportHtmlExtension(sandbox, args.outputPath);
        }
        const result = core.renderReport(reportSpec);
        return buildReportResponse(result, sandbox, args);
      }

      default:
        return errorResult("UNKNOWN_TOOL", `Unknown PressPlot MCP tool: "${name}"`);
    }
  } catch (err) {
    if (err instanceof PressPlotError) {
      return errorResult(err.code, err.message, {
        ...(err.field ? { field: err.field } : {}),
        ...(err.rowIndex !== undefined ? { rowIndex: err.rowIndex } : {}),
        ...(err.line !== undefined ? { line: err.line } : {}),
        ...(err.column !== undefined ? { column: err.column } : {}),
      });
    }
    return errorResult(
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : String(err),
    );
  }
}
