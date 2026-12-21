import { describe, expect, it } from "vitest";
import {
  BESPOKE_CHART_TYPES,
  CHART_TYPES,
  CONCRETE_THEME_IDS,
  CORE_CHART_TYPES,
  PressPlotError,
  THEME_IDS,
  type ChartSpec,
  type DatumValue,
  type PressPlotCore,
  type RenderResult,
  type ThemeTokens,
} from "../src/types/index.js";

describe("PressPlot Wave-0 frozen type contracts", () => {
  it("defines 17 chart types (8 core + 9 bespoke) and 10 theme IDs (9 concrete + auto)", () => {
    expect(CORE_CHART_TYPES).toHaveLength(8);
    expect(BESPOKE_CHART_TYPES).toHaveLength(9);
    expect(CHART_TYPES).toHaveLength(17);
    expect(CONCRETE_THEME_IDS).toHaveLength(9);
    expect(THEME_IDS).toHaveLength(10);
    expect(THEME_IDS).toContain("auto");
  });

  it("allows optional x/y, boolean DatumValue, and bump rankOrder semantics", () => {
    const flag: DatumValue = true;
    expect(flag).toBe(true);

    const sankeySpec: ChartSpec = {
      type: "sankey",
      title: "Token flow",
      sourceField: "from",
      targetField: "to",
      valueField: "tokens",
      data: [{ from: "Prompt", to: "Core", tokens: 1200 }],
    };

    const upsetSpec: ChartSpec = {
      type: "upset",
      title: "Feature overlap",
      sets: ["cli", "mcp", "pi"],
      data: [{ cli: true, mcp: true, pi: false }],
    };

    const bumpSpec: ChartSpec = {
      type: "bump",
      title: "Latency rank shift",
      x: "quarter",
      y: "p95",
      series: "engine",
      rankOrder: "asc",
      valuesAreRanks: false,
      data: [{ quarter: "Q1", engine: "pressplot", p95: 18 }],
    };

    expect(sankeySpec.x).toBeUndefined();
    expect(upsetSpec.y).toBeUndefined();
    expect(bumpSpec.rankOrder).toBe("asc");
  });

  it("constructs PressPlotError with structured code and metadata", () => {
    const err = new PressPlotError("SANKEY_CYCLE", "Cycle detected", {
      field: "sourceField",
      rowIndex: 2,
    });
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(PressPlotError);
    expect(err.name).toBe("PressPlotError");
    expect(err.code).toBe("SANKEY_CYCLE");
    expect(err.field).toBe("sourceField");
    expect(err.rowIndex).toBe(2);
  });

  it("supports the frozen PressPlotCore dependency-injection interface", () => {
    const mockTheme: ThemeTokens = {
      id: "editorial",
      name: "Editorial",
      category: "light",
      styleKind: "editorial",
      isDark: false,
      paper: "#F8F4EC",
      paper2: "#EFE9DC",
      ink: "#1C1A17",
      secondary: "#4A453E",
      muted: "#6E675D",
      rule: "#D5CEC2",
      ruleStrong: "#1C1A17",
      grid: "#E4DDD0",
      accent: "#C8102E",
      positive: "#1B6B5A",
      negative: "#B3261E",
      neutral: "#6E675D",
      palette: ["#C8102E", "#1B6B5A"],
      fontDisplay: "Georgia, serif",
      fontBody: "system-ui, sans-serif",
      fontMono: "ui-monospace, monospace",
      displayFontKind: "serif",
      bodyFontKind: "sans",
      supportsHatch: false,
      supportsGlow: false,
      supportsGrain: true,
      defaultDarkPair: "instrument",
      defaultLightPair: "editorial",
    };

    const mockResult: RenderResult = {
      format: "svg",
      content: "<svg></svg>",
      svg: "<svg></svg>",
      width: 800,
      height: 500,
      theme: "editorial",
      chartType: "bar",
      adaptiveDark: false,
      lint: {
        score: 100,
        passed: true,
        errorCount: 0,
        warningCount: 0,
        infoCount: 0,
        findings: [],
      },
      telemetry: {
        width: 800,
        height: 500,
        seriesCount: 1,
        pointCount: 1,
        rowCount: 1,
        droppedLabels: 0,
        demotedLegend: false,
        layoutPasses: 1,
        truncatedTexts: 0,
      },
      bytes: 11,
      idPrefix: "pp-00000000",
    };

    const core: PressPlotCore = {
      version: "0.1.0",
      renderChart: () => mockResult,
      renderFromCsv: () => mockResult,
      renderReport: () => ({
        html: "<!DOCTYPE html>",
        bytes: 15,
        theme: "editorial",
        chartCount: 0,
        lintSummary: {
          averageScore: 100,
          minScore: 100,
          errors: 0,
          warnings: 0,
          charts: [],
        },
      }),
      parseCsv: () => ({
        headers: [],
        rows: [],
        rowCount: 0,
        columnCount: 0,
        delimiter: ",",
        warnings: [],
      }),
      lintChart: () => mockResult.lint,
      recommendChart: () => ({ recommendations: [], columnRoles: {} }),
      listThemes: () => [],
      getTheme: () => mockTheme,
      listExamples: () => [],
      getExample: () => undefined,
    };

    expect(core.version).toBe("0.1.0");
    expect(core.getTheme("editorial").id).toBe("editorial");
  });
});
