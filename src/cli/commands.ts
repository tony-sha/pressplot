import fs from "node:fs";
import path from "node:path";
import type { PressPlotCore } from "../types/api.js";
import type {
  ChartSpec,
  ChartType,
  ConcreteThemeId,
  RenderFormat,
  ReportLayoutMode,
  ReportSpec,
  ReportThemeSwitchMode,
  ThemeId,
} from "../types/index.js";
import { CHART_TYPES, PressPlotError, THEME_IDS } from "../types/index.js";
import { parseLocaleOptionOrThrow } from "../utils/locale.js";
import { createPressPlotMcpServer } from "../mcp/server.js";
import {
  getBoolFlag,
  getNumberFlag,
  getStringFlag,
  parseCliArgs,
} from "./args.js";

export const MAX_CLI_INPUT_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_CLI_REPORT_INPUT_BYTES = 4 * 1024 * 1024; // 4 MiB

const REPORT_LAYOUTS: readonly ReportLayoutMode[] = ["tabs", "scroll"];
const REPORT_THEME_SWITCHES: readonly ReportThemeSwitchMode[] = ["pair", "none", "all"];

export interface CliIO {
  stdout(text: string): void;
  stderr(text: string): void;
  readStdin(maxBytes?: number): Promise<Buffer>;
  stdinStream?: NodeJS.ReadableStream;
  stdoutStream?: NodeJS.WritableStream;
  waitForMcpClose?: boolean;
}

export interface CliApp {
  run(argv: string[]): Promise<number>;
}

const HELP_TEXT = `pressplot — zero-dependency publication-grade chart & bespoke infographic engine

Usage:
  pressplot render [input|-] [-o file] [--theme <id>] [--format svg|html] [--lang <auto|en|zh-CN>] [--width N] [--height N] [--adaptive] [--strict]
  pressplot report [input|-] [-o report.html] [--theme <id>] [--layout tabs|scroll] [--theme-switch pair|none|all] [--lang <auto|en|zh-CN>] [--strict]
  pressplot from-csv [input|-] --type <type|auto> [--x <col>] [--y <col>] [--delimiter ,|tab|;] [--series <col>] [--y-start <col>] [--title <str>] [--subtitle <str>] [--source <str>] [--theme <id>] [--lang <auto|en|zh-CN>] [-o file]
  pressplot lint [input|-] [--json]
  pressplot themes [--json]
  pressplot gallery --out <dir> [--pairs]
  pressplot mcp [--output-dir <dir>]
  pressplot --version
  pressplot --help

Note: --lang accepts auto, en, zh-CN, zh (case-insensitive; also en-US, en-GB, zh-Hans, zh-TW, zh-HK).
      Traditional Chinese tags (zh-TW, zh-HK) fall back to Simplified zh-CN chrome in v0.2.x.
`;

function formatByteLimit(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return Number.isInteger(mib) ? `${mib} MiB` : `${bytes} bytes`;
}

function defaultIO(): CliIO {
  return {
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
    readStdin: (maxBytes: number = MAX_CLI_INPUT_BYTES) =>
      new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        const onData = (chunk: Buffer | string) => {
          const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
          total += buf.length;
          if (total > maxBytes) {
            cleanup();
            reject(
              new PressPlotError(
                "PAYLOAD_TOO_LARGE",
                `Input exceeds maximum allowed size of ${maxBytes} bytes (${formatByteLimit(maxBytes)}).`,
              ),
            );
            return;
          }
          chunks.push(buf);
        };
        const onEnd = () => {
          cleanup();
          resolve(Buffer.concat(chunks));
        };
        const onError = (err: Error) => {
          cleanup();
          reject(err);
        };
        const cleanup = () => {
          process.stdin.off("data", onData);
          process.stdin.off("end", onEnd);
          process.stdin.off("error", onError);
        };
        process.stdin.on("data", onData);
        process.stdin.on("end", onEnd);
        process.stdin.on("error", onError);
      }),
    stdinStream: process.stdin,
    stdoutStream: process.stdout,
    waitForMcpClose: true,
  };
}

async function readInputText(
  inputArg: string | undefined,
  io: CliIO,
  maxBytes: number = MAX_CLI_INPUT_BYTES,
): Promise<string> {
  if (!inputArg || inputArg === "-") {
    const buf = await io.readStdin(maxBytes);
    if (buf.byteLength > maxBytes) {
      throw new PressPlotError(
        "PAYLOAD_TOO_LARGE",
        `Input exceeds maximum allowed size of ${maxBytes} bytes (${formatByteLimit(maxBytes)}).`,
      );
    }
    return buf.toString("utf8");
  }

  const stat = fs.statSync(inputArg);
  if (stat.size > maxBytes) {
    throw new PressPlotError(
      "PAYLOAD_TOO_LARGE",
      `Input file "${inputArg}" is ${stat.size} bytes, exceeding the ${formatByteLimit(maxBytes)} (${maxBytes} bytes) limit.`,
    );
  }
  const buf = fs.readFileSync(inputArg);
  if (buf.byteLength > maxBytes) {
    throw new PressPlotError(
      "PAYLOAD_TOO_LARGE",
      `Input file "${inputArg}" exceeds the ${formatByteLimit(maxBytes)} (${maxBytes} bytes) limit.`,
    );
  }
  return buf.toString("utf8");
}

function parseJsonObject<T>(text: string, label: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Invalid JSON spec: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new PressPlotError("VALIDATION_ERROR", `${label} JSON must be an object.`);
  }
  return parsed as T;
}

function parseSpecJson(text: string): ChartSpec {
  return parseJsonObject<ChartSpec>(text, "ChartSpec");
}

function parseReportSpecJson(text: string): ReportSpec {
  return parseJsonObject<ReportSpec>(text, "ReportSpec");
}

function parseEnumFlag<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  flagName: string,
): T | undefined {
  if (raw === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Invalid --${flagName} "${raw}". Expected one of: ${allowed.join(", ")}.`,
      { field: flagName },
    );
  }
  return raw as T;
}

function parseThemeFlag(raw: string | undefined): ThemeId | undefined {
  if (raw === undefined) return undefined;
  if (!(THEME_IDS as readonly string[]).includes(raw)) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Unknown theme "${raw}". Valid themes: ${THEME_IDS.join(", ")}`,
      { field: "theme" },
    );
  }
  return raw as ThemeId;
}

function parseDelimiterFlag(raw: string | undefined): "," | "\t" | ";" {
  if (raw === undefined || raw === ",") return ",";
  if (raw === "tab" || raw === "\\t" || raw === "\t") return "\t";
  if (raw === ";") return ";";
  throw new PressPlotError(
    "VALIDATION_ERROR",
    `Invalid delimiter "${raw}". Expected ",", "tab", or ";".`,
    { field: "delimiter" },
  );
}

function writeOutput(content: string, outputFile: string | undefined, io: CliIO): void {
  if (outputFile) {
    const dir = path.dirname(path.resolve(outputFile));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(outputFile, content, "utf8");
    return;
  }
  io.stdout(content.endsWith("\n") ? content : `${content}\n`);
}

function formatPictureSnippet(id: string, title: string, lightFile: string, darkFile: string): string {
  const alt = title.replace(/"/g, "&quot;");
  return [
    `<!-- ${id} -->`,
    `<picture>`,
    `  <source media="(prefers-color-scheme: dark)" srcset="${darkFile}">`,
    `  <source media="(prefers-color-scheme: light)" srcset="${lightFile}">`,
    `  <img alt="${alt}" src="${lightFile}">`,
    `</picture>`,
  ].join("\n");
}

function formatError(err: unknown): string {
  if (err instanceof PressPlotError) {
    const loc =
      err.line !== undefined
        ? ` (line ${err.line}${err.column !== undefined ? `, col ${err.column}` : ""})`
        : err.rowIndex !== undefined
          ? ` (row ${err.rowIndex})`
          : "";
    return `Error [${err.code}]${loc}: ${err.message}\n`;
  }
  return `Error: ${err instanceof Error ? err.message : String(err)}\n`;
}

export function createCliApp(core: PressPlotCore, customIO?: CliIO): CliApp {
  const io = customIO ?? defaultIO();

  return {
    async run(argv: string[]): Promise<number> {
      const parsed = parseCliArgs(argv);

      if (getBoolFlag(parsed, "version") && parsed.command === null) {
        io.stdout(`${core.version}\n`);
        return 0;
      }

      if (
        getBoolFlag(parsed, "help") ||
        parsed.command === null ||
        parsed.command === "help"
      ) {
        io.stdout(HELP_TEXT);
        return 0;
      }

      try {
        switch (parsed.command) {
          case "render": {
            const inputArg = parsed.positionals[0];
            const raw = await readInputText(inputArg, io);
            const spec = parseSpecJson(raw);

            const formatRaw = getStringFlag(parsed, "format") ?? "svg";
            if (formatRaw !== "svg" && formatRaw !== "html") {
              throw new PressPlotError(
                "VALIDATION_ERROR",
                `Invalid --format "${formatRaw}". Expected "svg" or "html".`,
                { field: "format" },
              );
            }
            const format: RenderFormat = formatRaw;
            const theme = parseThemeFlag(getStringFlag(parsed, "theme"));
            const lang = parseLocaleOptionOrThrow(getStringFlag(parsed, "lang"), "lang");
            const width = getNumberFlag(parsed, "width");
            const height = getNumberFlag(parsed, "height");
            if (width !== undefined && !Number.isFinite(width)) {
              throw new PressPlotError("VALIDATION_ERROR", "Invalid --width value.", { field: "width" });
            }
            if (height !== undefined && !Number.isFinite(height)) {
              throw new PressPlotError("VALIDATION_ERROR", "Invalid --height value.", { field: "height" });
            }
            const adaptiveDark = getBoolFlag(parsed, "adaptive") ? true : undefined;
            const strict = getBoolFlag(parsed, "strict");
            const outputFile = getStringFlag(parsed, "output");

            const result = core.renderChart(spec, {
              format,
              theme,
              lang,
              width,
              height,
              adaptiveDark,
            });

            if (strict && result.lint.errorCount > 0) {
              for (const finding of result.lint.findings) {
                io.stderr(`[${finding.severity}] ${finding.ruleId}: ${finding.message}\n`);
              }
              return 2;
            }

            writeOutput(result.content, outputFile, io);
            return 0;
          }

          case "report": {
            const inputArg = parsed.positionals[0];
            const raw = await readInputText(inputArg, io, MAX_CLI_REPORT_INPUT_BYTES);
            const spec = parseReportSpecJson(raw);

            const theme = parseThemeFlag(getStringFlag(parsed, "theme"));
            const lang = parseLocaleOptionOrThrow(getStringFlag(parsed, "lang"), "lang");
            const layout = parseEnumFlag(getStringFlag(parsed, "layout"), REPORT_LAYOUTS, "layout");
            const themeSwitch = parseEnumFlag(
              getStringFlag(parsed, "theme-switch"),
              REPORT_THEME_SWITCHES,
              "theme-switch",
            );
            const strict = getBoolFlag(parsed, "strict");
            const outputFile = getStringFlag(parsed, "output");

            const reportSpec: ReportSpec = {
              ...spec,
              ...(theme !== undefined ? { theme } : {}),
              ...(layout !== undefined ? { layout } : {}),
              ...(themeSwitch !== undefined ? { themeSwitch } : {}),
              ...(lang !== undefined ? { lang } : {}),
            };

            const result = core.renderReport(reportSpec);

            if (strict && result.lintSummary.errors > 0) {
              for (const chartEntry of result.lintSummary.charts) {
                for (const finding of chartEntry.findings) {
                  io.stderr(
                    `[S${chartEntry.sectionIndex + 1}C${chartEntry.chartIndex + 1}] [${finding.severity}] ${finding.ruleId}: ${finding.message}\n`,
                  );
                }
              }
              io.stderr(
                `Report lint failed: ${result.lintSummary.errors} error(s), ${result.lintSummary.warnings} warning(s), avg score ${result.lintSummary.averageScore}/100.\n`,
              );
              return 2;
            }

            writeOutput(result.html, outputFile, io);
            if (outputFile) {
              io.stderr(
                `Report written: ${result.chartCount} plate(s), avg score ${result.lintSummary.averageScore}/100, ${result.bytes} bytes -> ${outputFile}\n`,
              );
            }
            return 0;
          }

          case "from-csv": {
            const inputArg = parsed.positionals[0];
            const csvText = await readInputText(inputArg, io);

            const typeRaw = getStringFlag(parsed, "type") ?? "auto";
            if (typeRaw !== "auto" && !(CHART_TYPES as readonly string[]).includes(typeRaw)) {
              throw new PressPlotError(
                "VALIDATION_ERROR",
                `Invalid --type "${typeRaw}". Expected "auto" or one of: ${CHART_TYPES.join(", ")}`,
                { field: "type" },
              );
            }
            const delimiter = parseDelimiterFlag(getStringFlag(parsed, "delimiter"));
            const x = getStringFlag(parsed, "x");
            const y = getStringFlag(parsed, "y");
            const series = getStringFlag(parsed, "series");
            const yStart = getStringFlag(parsed, "y-start");
            const title = getStringFlag(parsed, "title");
            const subtitle = getStringFlag(parsed, "subtitle");
            const source = getStringFlag(parsed, "source");
            const theme = parseThemeFlag(getStringFlag(parsed, "theme"));
            const lang = parseLocaleOptionOrThrow(getStringFlag(parsed, "lang"), "lang");
            const formatRaw = getStringFlag(parsed, "format") ?? "svg";
            if (formatRaw !== "svg" && formatRaw !== "html") {
              throw new PressPlotError(
                "VALIDATION_ERROR",
                `Invalid --format "${formatRaw}". Expected "svg" or "html".`,
                { field: "format" },
              );
            }
            const outputFile = getStringFlag(parsed, "output");

            const specOverrides: Partial<Omit<ChartSpec, "data">> = {
              ...(typeRaw !== "auto" ? { type: typeRaw as ChartType } : {}),
              ...(x !== undefined ? { x } : {}),
              ...(y !== undefined ? { y } : {}),
              ...(series !== undefined ? { series } : {}),
              ...(yStart !== undefined ? { yStart } : {}),
              ...(title !== undefined ? { title } : {}),
              ...(subtitle !== undefined ? { subtitle } : {}),
              ...(source !== undefined ? { source } : {}),
              ...(theme !== undefined ? { theme } : {}),
            };

            const result = core.renderFromCsv(csvText, {
              format: formatRaw,
              theme,
              lang,
              csv: { delimiter },
              spec: specOverrides,
            });

            writeOutput(result.content, outputFile, io);
            return 0;
          }

          case "lint": {
            const inputArg = parsed.positionals[0];
            const raw = await readInputText(inputArg, io);
            const spec = parseSpecJson(raw);
            const report = core.lintChart(spec);
            const asJson = getBoolFlag(parsed, "json");

            if (asJson) {
              io.stdout(`${JSON.stringify(report, null, 2)}\n`);
            } else {
              io.stdout(
                `Score: ${report.score}/100 (${report.passed ? "PASS" : "FAIL"} — ${report.errorCount} errors, ${report.warningCount} warnings, ${report.infoCount} info)\n`,
              );
              for (const f of report.findings) {
                const hint = f.suggestion ? ` → ${f.suggestion}` : "";
                io.stdout(`  [${f.severity}] ${f.ruleId}: ${f.message}${hint}\n`);
              }
            }
            return report.errorCount > 0 ? 2 : 0;
          }

          case "themes": {
            const themes = core.listThemes();
            if (getBoolFlag(parsed, "json")) {
              io.stdout(`${JSON.stringify(themes, null, 2)}\n`);
            } else {
              for (const t of themes) {
                io.stdout(`${t.id.padEnd(12)} ${t.category.padEnd(9)} ${t.name} — ${t.summary}\n`);
              }
            }
            return 0;
          }

          case "gallery": {
            const outDir = getStringFlag(parsed, "out");
            if (!outDir) {
              throw new PressPlotError(
                "VALIDATION_ERROR",
                "gallery command requires --out <dir>.",
                { field: "out" },
              );
            }
            const pairs = getBoolFlag(parsed, "pairs");
            fs.mkdirSync(outDir, { recursive: true });
            const examples = core.listExamples();
            const snippets: string[] = [];

            for (const ex of examples) {
              if (pairs) {
                const lightTheme: ConcreteThemeId = ex.defaultTheme;
                const darkTheme: ConcreteThemeId = ex.darkPairTheme;
                const lightRes = core.renderChart(ex.spec, { format: "svg", theme: lightTheme });
                const darkRes = core.renderChart(ex.spec, { format: "svg", theme: darkTheme });
                const lightName = `${ex.id}-light.svg`;
                const darkName = `${ex.id}-dark.svg`;
                fs.writeFileSync(path.join(outDir, lightName), lightRes.content, "utf8");
                fs.writeFileSync(path.join(outDir, darkName), darkRes.content, "utf8");
                snippets.push(formatPictureSnippet(ex.id, ex.title, lightName, darkName));
              } else {
                const res = core.renderChart(ex.spec, { format: "svg", theme: ex.defaultTheme });
                fs.writeFileSync(path.join(outDir, `${ex.id}.svg`), res.content, "utf8");
              }
            }

            if (pairs && snippets.length > 0) {
              io.stdout(`${snippets.join("\n\n")}\n`);
            } else {
              io.stdout(`Generated ${examples.length} example SVG(s) in ${outDir}\n`);
            }
            return 0;
          }

          case "mcp": {
            const outputDir = getStringFlag(parsed, "output-dir");
            if (io.waitForMcpClose) {
              await new Promise<void>((resolve) => {
                const server = createPressPlotMcpServer(core, {
                  outputDir,
                  input: io.stdinStream ?? process.stdin,
                  output: io.stdoutStream ?? process.stdout,
                  log: (msg) => io.stderr(`${msg}\n`),
                  onClose: () => resolve(),
                });
                server.start();
              });
            } else {
              const server = createPressPlotMcpServer(core, {
                outputDir,
                input: io.stdinStream ?? process.stdin,
                output: io.stdoutStream ?? process.stdout,
                log: (msg) => io.stderr(`${msg}\n`),
              });
              server.start();
              server.close();
            }
            return 0;
          }

          default: {
            io.stderr(`Unknown command: "${parsed.command}". Run "pressplot --help" for usage.\n`);
            return 1;
          }
        }
      } catch (err) {
        io.stderr(formatError(err));
        return 1;
      }
    },
  };
}
