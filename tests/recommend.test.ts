import { describe, expect, it } from "vitest";
import { PressPlotError } from "../src/types/index.js";
import { recommendChart } from "../src/recommend/index.js";
import {
  isBespokeChartType,
  renderBespokeChart,
} from "../src/render/charts/bespoke/index.js";

describe("deterministic 17-chart recommender", () => {
  it("rejects empty rows with EMPTY_DATA", () => {
    expect(() => recommendChart([])).toThrow(PressPlotError);
  });

  it("recommends sankey for directed DAG source/target/value data", () => {
    const res = recommendChart([
      { source: "CLI", target: "SVG", value: 40 },
      { source: "MCP", target: "SVG", value: 30 },
      { source: "SVG", target: "GitHub", value: 70 },
    ]);
    expect(res.recommendations.length).toBe(2);
    expect(res.recommendations[0]!.type).toBe("sankey");
    const rendered = renderBespokeChart(res.recommendations[0]!.spec);
    expect(rendered.svg).toContain("<svg");
  });

  it("recommends chord for reciprocal entity relationship matrix", () => {
    const res = recommendChart([
      { source: "A", target: "B", value: 20 },
      { source: "B", target: "A", value: 15 },
      { source: "B", target: "C", value: 10 },
      { source: "C", target: "A", value: 8 },
    ]);
    expect(res.recommendations[0]!.type).toBe("chord");
    const rendered = renderBespokeChart(res.recommendations[0]!.spec);
    expect(rendered.svg).toContain("<svg");
  });

  it("recommends sunburst for slash-delimited hierarchy paths", () => {
    const res = recommendChart([
      { path: "Engine/Bespoke/Sankey", value: 16 },
      { path: "Engine/Bespoke/Sunburst", value: 13 },
      { path: "Surfaces/MCP/Tools", value: 11 },
    ]);
    expect(res.recommendations[0]!.type).toBe("sunburst");
    const rendered = renderBespokeChart(res.recommendations[0]!.spec);
    expect(rendered.svg).toContain("<svg");
  });

  it("recommends upset for binary set columns and A&B combo rows", () => {
    const bin = recommendChart([
      { SVG: true, MCP: true, Dark: false },
      { SVG: 1, MCP: 0, Dark: 1 },
      { SVG: 0, MCP: 1, Dark: 1 },
    ]);
    expect(bin.recommendations[0]!.type).toBe("upset");
    expect(renderBespokeChart(bin.recommendations[0]!.spec).svg).toContain("<svg");

    const combo = recommendChart([
      { combo: "A&B&C", count: 14 },
      { combo: "A&B", count: 9 },
      { combo: "B&C", count: 6 },
    ]);
    expect(combo.recommendations[0]!.type).toBe("upset");
    expect(renderBespokeChart(combo.recommendations[0]!.spec).svg).toContain("<svg");
  });

  it("recommends radial-matrix for ring × sector × value", () => {
    const res = recommendChart([
      { ring: "MCP", sector: "JAN", value: 20 },
      { ring: "MCP", sector: "FEB", value: 35 },
      { ring: "Skills", sector: "JAN", value: 12 },
      { ring: "Skills", sector: "FEB", value: 28 },
    ]);
    expect(res.recommendations[0]!.type).toBe("radial-matrix");
    expect(renderBespokeChart(res.recommendations[0]!.spec).svg).toContain("<svg");
  });

  it("recommends ridgeline for repeated numeric observations per group", () => {
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => ({ group: "Alpha", latency: 10 + i })),
      ...Array.from({ length: 10 }, (_, i) => ({ group: "Beta", latency: 30 + i * 2 })),
    ];
    const res = recommendChart(rows, "show density distribution");
    expect(res.recommendations[0]!.type).toBe("ridgeline");
    expect(renderBespokeChart(res.recommendations[0]!.spec).svg).toContain("<svg");
  });

  it("recommends bump for multi-period rankings", () => {
    const res = recommendChart(
      [
        { period: "2024-Q1", entity: "Alpha", rank: 1 },
        { period: "2024-Q1", entity: "Beta", rank: 2 },
        { period: "2024-Q2", entity: "Alpha", rank: 2 },
        { period: "2024-Q2", entity: "Beta", rank: 1 },
        { period: "2024-Q3", entity: "Alpha", rank: 1 },
        { period: "2024-Q3", entity: "Beta", rank: 2 },
      ],
      "rank trajectory",
    );
    expect(res.recommendations[0]!.type).toBe("bump");
    expect(renderBespokeChart(res.recommendations[0]!.spec).svg).toContain("<svg");
  });

  it("recommends marimekko for 2D composition intent", () => {
    const res = recommendChart(
      [
        { eco: "TS", tool: "CLI", value: 40 },
        { eco: "TS", tool: "IDE", value: 20 },
        { eco: "Go", tool: "CLI", value: 30 },
        { eco: "Go", tool: "IDE", value: 10 },
      ],
      "marimekko share composition",
    );
    expect(res.recommendations[0]!.type).toBe("marimekko");
    expect(renderBespokeChart(res.recommendations[0]!.spec).svg).toContain("<svg");
  });

  it("recommends waterfall for stepType column and focal-bubble with bubble intent", () => {
    const wf = recommendChart([
      { step: "Start", amount: 100, role: "start" },
      { step: "Add", amount: 25, role: "delta" },
      { step: "End", amount: 125, role: "total" },
    ]);
    expect(wf.recommendations[0]!.type).toBe("waterfall");

    const fb = recommendChart(
      [
        { tool: "A", share: 42 },
        { tool: "B", share: 21 },
        { tool: "C", share: 15 },
        { tool: "D", share: 9 },
      ],
      "focal bubble share",
    );
    expect(fb.recommendations[0]!.type).toBe("focal-bubble");
    expect(isBespokeChartType(fb.recommendations[0]!.type)).toBe(true);
    expect(renderBespokeChart(fb.recommendations[0]!.spec).svg).toContain("<svg");
  });

  it("recommends slope for 2-period time series and scatter for dual numerics", () => {
    const sl = recommendChart([
      { year: "2025", region: "APAC", val: 40 },
      { year: "2026", region: "APAC", val: 65 },
      { year: "2025", region: "EU", val: 52 },
      { year: "2026", region: "EU", val: 58 },
    ]);
    expect(sl.recommendations[0]!.type).toBe("slope");

    const sc = recommendChart(
      [
        { size: 1, speed: 10 },
        { size: 2, speed: 22 },
        { size: 3, speed: 35 },
      ],
      "correlation scatter",
    );
    expect(sc.recommendations[0]!.type).toBe("scatter");
  });
});
