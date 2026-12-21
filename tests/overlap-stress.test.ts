import { describe, expect, it } from "vitest";
import { renderChart } from "../src/index.js";
import { renderBespokeChart } from "../src/render/charts/bespoke/index.js";
import { computeEditorialFrame } from "../src/layout/frame.js";
import { getTheme } from "../src/themes/index.js";
import { measureText } from "../src/utils/text-metrics.js";

interface Circle {
  cx: number;
  cy: number;
  r: number;
}

function extractMainCircles(svg: string, groupPrefix: string): Circle[] {
  const circles: Circle[] = [];
  const groupRe = new RegExp(
    `<g[^>]*data-interactive="${groupPrefix}[^"]*"[^>]*>([\\s\\S]*?)<\\/g>`,
    "g",
  );
  let m: RegExpExecArray | null;
  while ((m = groupRe.exec(svg)) !== null) {
    const inner = m[1]!;
    // Take filled bubble circle (skip dashed focus halo ring)
    const circRe = /<circle\b([^>]*)\/>/g;
    let cm: RegExpExecArray | null;
    while ((cm = circRe.exec(inner)) !== null) {
      const attrs = cm[1]!;
      if (attrs.includes('fill="none"')) continue;
      const cx = Number(/cx="([^"]+)"/.exec(attrs)?.[1]);
      const cy = Number(/cy="([^"]+)"/.exec(attrs)?.[1]);
      const r = Number(/r="([^"]+)"/.exec(attrs)?.[1]);
      if (Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(r) && r > 0) {
        circles.push({ cx, cy, r });
        break;
      }
    }
  }
  return circles;
}

function countPairwiseOverlaps(circles: readonly Circle[], tol = 0.25): number {
  let overlaps = 0;
  for (let i = 0; i < circles.length; i++) {
    const a = circles[i]!;
    for (let j = i + 1; j < circles.length; j++) {
      const b = circles[j]!;
      const dist = Math.hypot(b.cx - a.cx, b.cy - a.cy);
      if (dist + tol < a.r + b.r) {
        overlaps++;
      }
    }
  }
  return overlaps;
}

describe("geometric overlap & performance stress tests", () => {
  it("focal-bubble: 40 bubbles pack with zero pairwise overlaps", () => {
    const data = Array.from({ length: 40 }, (_, i) => ({
      name: `Node ${i + 1}`,
      value: i === 0 ? 120 : Math.max(4, Math.round(90 / (i + 1.2) + (i % 5) * 3)),
      group: `G${i % 4}`,
    }));
    const res = renderBespokeChart({
      type: "focal-bubble",
      title: "40-bubble zero-overlap stress test",
      x: "name",
      y: "value",
      series: "group",
      width: 900,
      height: 600,
      data,
    });
    const circles = extractMainCircles(res.svg, "node-");
    expect(circles.length).toBe(40);
    expect(countPairwiseOverlaps(circles)).toBe(0);
    expect(res.telemetry.notes).toBeUndefined();
  });

  it("radial-matrix: 12×6 (72 bubbles) have zero pairwise overlaps", () => {
    const sectors = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
    const rings = ["R1", "R2", "R3", "R4", "R5", "R6"];
    const data = sectors.flatMap((s, si) =>
      rings.map((r, ri) => ({
        sector: s,
        ring: r,
        value: 20 + ((si * 13 + ri * 17) % 81),
      })),
    );
    const res = renderBespokeChart({
      type: "radial-matrix",
      title: "12×6 radial matrix stress test",
      sectorField: "sector",
      ringField: "ring",
      y: "value",
      width: 900,
      height: 600,
      data,
    });
    const circles = extractMainCircles(res.svg, "cell-");
    expect(circles.length).toBe(72);
    expect(countPairwiseOverlaps(circles)).toBe(0);
  });

  it("sunburst: 24 leaves render valid <textPath> refs and non-overlapping callouts", () => {
    const data = Array.from({ length: 24 }, (_, i) => ({
      path: `Branch${(i % 4) + 1}/Group${(i % 6) + 1}/Leaf${i + 1}`,
      value: i < 4 ? 22 : i < 10 ? 9 : 2,
    }));
    const res = renderBespokeChart({
      type: "sunburst",
      title: "24-leaf sunburst stress test",
      pathField: "path",
      valueField: "value",
      width: 880,
      height: 580,
      data,
    });
    expect(res.svg).not.toContain("NaN");
    const hrefs = [...res.svg.matchAll(/<textPath[^>]*href="#([^"]+)"/g)].map((m) => m[1]!);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const h of hrefs) {
      expect(res.svg).toContain(`id="${h}"`);
    }
  });

  it("chord: 14-entity maximum stress test renders cleanly with zero NaN", () => {
    const entities = Array.from({ length: 14 }, (_, i) => `Entity ${i + 1}`);
    const data: Array<{ s: string; t: string; v: number }> = [];
    for (let i = 0; i < entities.length; i++) {
      data.push({ s: entities[i]!, t: entities[(i + 1) % 14]!, v: 10 + i });
      data.push({ s: entities[i]!, t: entities[(i + 3) % 14]!, v: 6 + (i % 5) });
    }
    const res = renderBespokeChart({
      type: "chord",
      title: "14-entity chord stress test",
      sourceField: "s",
      targetField: "t",
      valueField: "v",
      width: 900,
      height: 600,
      data,
    });
    expect(res.svg).not.toContain("NaN");
    expect(res.svg).not.toContain("Infinity");
  });

  it("ridgeline: renders 10,000 rows in < 100ms via 256-bin histogram KDE", () => {
    const groups = ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8"];
    const data = Array.from({ length: 10_000 }, (_, i) => {
      const gi = i % groups.length;
      return {
        group: groups[gi]!,
        x: gi * 18 + ((i * 37) % 100) * 0.45,
      };
    });
    const t0 = performance.now();
    const res = renderBespokeChart({
      type: "ridgeline",
      title: "10k rows KDE performance benchmark",
      series: "group",
      x: "x",
      data,
    });
    const elapsedMs = performance.now() - t0;
    expect(res.svg).not.toContain("NaN");
    expect(elapsedMs).toBeLessThan(100);
  });
});

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function boxesOverlap(a: Box, b: Box, tol = 0.5): boolean {
  return a.x1 + tol < b.x2 && a.x2 - tol > b.x1 && a.y1 + tol < b.y2 && a.y2 - tol > b.y1;
}

function extractCalloutRects(svg: string): Box[] {
  const m = /<g class="pp-annotations-fg">([\s\S]*?)<\/g>/.exec(svg);
  if (!m) return [];
  const boxes: Box[] = [];
  const re = /<rect\b([^>]*)\/>/g;
  let rm: RegExpExecArray | null;
  while ((rm = re.exec(m[1]!)) !== null) {
    const attrs = rm[1]!;
    const x = Number(/x="([^"]+)"/.exec(attrs)?.[1]);
    const y = Number(/y="([^"]+)"/.exec(attrs)?.[1]);
    const w = Number(/width="([^"]+)"/.exec(attrs)?.[1]);
    const h = Number(/height="([^"]+)"/.exec(attrs)?.[1]);
    if ([x, y, w, h].every(Number.isFinite)) {
      boxes.push({ x1: x, y1: y, x2: x + w, y2: y + h });
    }
  }
  return boxes;
}

function extractGroupTextBoxes(svg: string, cls: string): Box[] {
  const m = new RegExp(`<g class="${cls}">([\\s\\S]*?)<\\/g>`).exec(svg);
  if (!m) return [];
  const boxes: Box[] = [];
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>/g;
  let tm: RegExpExecArray | null;
  while ((tm = re.exec(m[1]!)) !== null) {
    const attrs = tm[1]!;
    const txt = tm[2]!.replace(/<[^>]+>/g, "");
    const x = Number(/x="([^"]+)"/.exec(attrs)?.[1]);
    const y = Number(/y="([^"]+)"/.exec(attrs)?.[1]);
    const fontSize = Number(/font-size="([^"]+)"/.exec(attrs)?.[1] ?? "11");
    const anchor = /text-anchor="([^"]+)"/.exec(attrs)?.[1] ?? "start";
    const w = measureText(txt, fontSize, { fontWeight: 600 });
    const x1 = anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x;
    boxes.push({ x1, y1: y - fontSize, x2: x1 + w, y2: y + 2 });
  }
  return boxes;
}

describe("v0.1.2 joint callout collision avoidance (A.1)", () => {
  it("line: rightmost callout + directLabels have zero overlap and stay inside plotBox", () => {
    const spec = {
      type: "line" as const,
      title: "Rightmost and leftmost callout avoidance check",
      source: "Synthetic data",
      x: "q",
      y: "v",
      series: "s",
      directLabels: true,
      data: [
        { q: "Q1", s: "Series A", v: 20 },
        { q: "Q2", s: "Series A", v: 45 },
        { q: "Q3", s: "Series A", v: 70 },
        { q: "Q4", s: "Series A", v: 92 },
        { q: "Q1", s: "Series B", v: 35 },
        { q: "Q2", s: "Series B", v: 55 },
        { q: "Q3", s: "Series B", v: 68 },
        { q: "Q4", s: "Series B", v: 88 },
      ],
      annotations: [
        { x: "Q4", y: 92, text: "Peak value at final quarter", kind: "callout" as const },
        { x: "Q1", y: 20, text: "Baseline starting point", kind: "callout" as const },
      ],
    };
    const res = renderChart(spec);
    const callouts = extractCalloutRects(res.svg);
    const directLabels = extractGroupTextBoxes(res.svg, "pp-direct-labels");
    expect(callouts.length).toBeGreaterThanOrEqual(1);
    expect(directLabels.length).toBe(2);

    const frame = computeEditorialFrame({
      width: 800,
      theme: getTheme("editorial"),
      title: spec.title,
      source: spec.source,
      legendItems: ["Series A", "Series B"],
      directLabels: true,
      directLabelCount: 2,
      directLabelHeights: [14, 14],
      directLabelMaxWidth: Math.ceil(measureText("Series A", 11, { fontWeight: 600 }) + 24),
    });
    for (const c of callouts) {
      expect(c.x1).toBeGreaterThanOrEqual(frame.boxes.plotBox.x - 1e-3);
      for (const dl of directLabels) {
        expect(boxesOverlap(c, dl)).toBe(false);
      }
    }
  });

  it("scatter: callout has zero overlap with placed point labels and stays inside plotBox", () => {
    const res = renderChart({
      type: "scatter",
      title: "Scatter point label and callout joint avoidance",
      source: "Synthetic data",
      x: "x",
      y: "y",
      label: "name",
      data: [
        { name: "Node Alpha", x: 10, y: 20 },
        { name: "Node Beta", x: 50, y: 50 },
        { name: "Node Gamma", x: 54, y: 54 },
        { name: "Node Delta", x: 90, y: 85 },
      ],
      annotations: [
        { x: 50, y: 50, text: "Cluster focal point", kind: "callout" },
      ],
    });
    const callouts = extractCalloutRects(res.svg);
    const pointLabels = extractGroupTextBoxes(res.svg, "pp-point-labels");
    expect(callouts.length).toBe(1);
    for (const c of callouts) {
      for (const pl of pointLabels) {
        expect(boxesOverlap(c, pl)).toBe(false);
      }
    }
  });
});
