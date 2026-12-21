import { describe, expect, it } from "vitest";
import {
  computeEditorialFrame,
  decimateXTicks,
  packFocalBubbles,
  solveLabels1D,
  solveLabels2D,
} from "../src/layout/index.js";
import { getTheme } from "../src/themes/index.js";

describe("collision-1d (PAV)", () => {
  it("guarantees zero overlap and strict monotonicity with elbow flags", () => {
    const inputs = [
      { id: "c", text: "C", anchorY: 100, height: 14 },
      { id: "a", text: "A", anchorY: 100, height: 14 },
      { id: "b", text: "B", anchorY: 102, height: 14 },
      { id: "d", text: "D", anchorY: 103, height: 14 },
      { id: "e", text: "E", anchorY: 180, height: 14 },
    ];
    const res = solveLabels1D(inputs, { yMin: 50, yMax: 220, minGap: 4 });
    expect(res.fits).toBe(true);
    expect(res.placed.length).toBe(5);

    for (let i = 0; i < res.placed.length; i++) {
      const p = res.placed[i]!;
      expect(p.y - p.height / 2).toBeGreaterThanOrEqual(50 - 1e-6);
      expect(p.y + p.height / 2).toBeLessThanOrEqual(220 + 1e-6);
      if (i > 0) {
        const prev = res.placed[i - 1]!;
        expect(prev.y + prev.height / 2 + 4).toBeLessThanOrEqual(
          p.y - p.height / 2 + 1e-6,
        );
      }
    }
    expect(res.placed.some((p) => p.elbowNeeded)).toBe(true);
  });

  it("reports overflow when total height exceeds bounds", () => {
    const inputs = Array.from({ length: 12 }, (_, i) => ({
      id: `s${i}`,
      text: `Series ${i}`,
      anchorY: 10 + i * 2,
      height: 14,
    }));
    const res = solveLabels1D(inputs, { yMin: 0, yMax: 100, minGap: 4 });
    expect(res.fits).toBe(false);
  });
});

describe("frame (bounded 2-pass)", () => {
  it("demotes overflowing direct labels to top legend in at most 2 passes (including dual-side slope)", () => {
    const theme = getTheme("editorial");
    const heights = Array.from({ length: 30 }, () => 16);
    const frame = computeEditorialFrame({
      width: 720,
      height: 360,
      theme,
      title: "Dual-side slope overflow test",
      legendItems: heights.map((_, i) => `Series ${i}`),
      directLabels: true,
      directLabelHeights: heights,
      directLabelMaxWidth: 120,
      isDualSideLabels: true,
    });
    expect(frame.layoutPasses).toBe(2);
    expect(frame.demotedLegend).toBe(true);
    expect(frame.legendMode).toBe("top");
    expect(frame.boxes.rightGutter.width).toBe(0);
    expect(frame.legendRows.length).toBeGreaterThan(0);
  });

  it("keeps inline direct labels in pass 1 when vertical space fits", () => {
    const theme = getTheme("monocle");
    const frame = computeEditorialFrame({
      width: 800,
      theme,
      title: "Compact direct label test",
      legendItems: ["Alpha", "Beta", "Gamma"],
      directLabels: true,
      directLabelHeights: [14, 14, 14],
      directLabelMaxWidth: 110,
    });
    expect(frame.layoutPasses).toBe(1);
    expect(frame.demotedLegend).toBe(false);
    expect(frame.legendMode).toBe("inline");
    expect(frame.boxes.rightGutter.width).toBeGreaterThan(0);
  });
});

describe("collision-2d", () => {
  it("clamps callouts strictly inside bounds and enforces auto-label budget", () => {
    const bounds = { x: 40, y: 40, width: 300, height: 200 };
    const inputs = [
      {
        id: "edge-callout",
        anchorX: 42,
        anchorY: 42,
        text: "Corner callout near boundary",
        kind: "callout" as const,
        priority: 100,
      },
      ...Array.from({ length: 40 }, (_, i) => ({
        id: `pt-${i}`,
        anchorX: 55 + (i % 8) * 32,
        anchorY: 60 + Math.floor(i / 8) * 30,
        text: `P${i}`,
        kind: "label" as const,
        priority: 40 - i,
      })),
    ];

    const res = solveLabels2D(inputs, {
      bounds,
      maxAutoLabels: 10,
      segments: Array.from({ length: 500 }, (_, i) => ({
        x1: 40 + (i % 250),
        y1: 120,
        x2: 45 + (i % 250),
        y2: 125,
      })),
    });

    for (const p of res.placed) {
      expect(p.box.x).toBeGreaterThanOrEqual(bounds.x - 1e-6);
      expect(p.box.y).toBeGreaterThanOrEqual(bounds.y - 1e-6);
      expect(p.box.x + p.box.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1e-6);
      expect(p.box.y + p.box.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1e-6);
    }
    const autoPlaced = res.placed.filter((p) => p.id.startsWith("pt-"));
    expect(autoPlaced.length).toBeLessThanOrEqual(10);
    expect(res.droppedCount).toBeGreaterThan(0);
  });
});

describe("ticks", () => {
  it("always keeps first and last X tick without overlap", () => {
    const ticks = Array.from({ length: 20 }, (_, i) => ({
      label: `2026-01-${String(i + 1).padStart(2, "0")}`,
      x: 50 + i * 20,
    }));
    const res = decimateXTicks(ticks, { fontSize: 11, minGap: 8 });
    expect(res.keptIndices[0]).toBe(0);
    expect(res.keptIndices[res.keptIndices.length - 1]).toBe(ticks.length - 1);
    expect(res.keptIndices.length).toBeLessThan(ticks.length);
  });
});

describe("circle-pack", () => {
  it("guarantees strictly zero overlaps even under tight bounds via 0.90x scaling", () => {
    const inputs = Array.from({ length: 24 }, (_, i) => ({
      id: `b${i}`,
      value: i === 0 ? 1000 : 120 + (i % 7) * 55,
      label: `Item ${i}`,
    }));
    const res = packFocalBubbles(inputs, {
      cx: 180,
      cy: 150,
      width: 280,
      height: 220,
      minPad: 5,
    });
    expect(res.overlaps).toBe(0);
    expect(res.nodes[0]!.isFocal).toBe(true);
    expect(res.nodes[0]!.x).toBe(180);
    expect(res.nodes[0]!.y).toBe(150);

    // Pairwise distance assertion
    for (let i = 0; i < res.nodes.length; i++) {
      for (let j = i + 1; j < res.nodes.length; j++) {
        const a = res.nodes[i]!;
        const b = res.nodes[j]!;
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        expect(dist + 0.05).toBeGreaterThanOrEqual(a.r + b.r + 5);
      }
    }
  });

  it("handles a single bubble centered with no satellites", () => {
    const res = packFocalBubbles([{ id: "only", value: 100 }], {
      cx: 200,
      cy: 150,
      width: 300,
      height: 200,
    });
    expect(res.nodes.length).toBe(1);
    expect(res.nodes[0]!.isFocal).toBe(true);
    expect(res.overlaps).toBe(0);
  });
});
