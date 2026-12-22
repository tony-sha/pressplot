import {
  PressPlotError,
  type ChartSpec,
  type LintFinding,
  type RenderTelemetry,
  type WaterfallStepType,
} from "../../../types/index.js";
import { computeNiceScale, resolvePercentClampBounds } from "../../../utils/nice-scale.js";
import { getPressPlotLabels, resolveChartLocale } from "../../../utils/locale.js";
import {
  fmtCoord,
  formatValue,
  normalizeZero,
  parseStrictNumber,
} from "../../../utils/number-format.js";
import { truncateText } from "../../../utils/text-metrics.js";
import { decimateXTicks } from "../../../layout/ticks.js";
import { el, text } from "../../svg-builder.js";
import { buildThemeFrame, haloAttrs } from "../../chrome.js";
import {
  assembleSvg,
  estimateLeftGutter,
  finalizeFindings,
  formatAxisNumber,
  getCell,
  isNullishCell,
  readCategory,
  renderHorizontalGridAndYAxis,
  requireField,
  tipAttrs,
  validateBaseSpec,
  type CoreChartRendererContext,
  type CoreChartRenderOutput,
} from "./shared.js";

interface WaterfallStep {
  label: string;
  role: WaterfallStepType;
  start: number;
  end: number;
  value: number;
  rowIndex: number;
}

function parseStepRole(raw: unknown, rowIndex: number): WaterfallStepType {
  if (raw === undefined || raw === null || raw === "") return "delta";
  const norm = String(raw).trim().toLowerCase();
  if (norm === "start" || norm === "initial") return "start";
  if (norm === "delta") return "delta";
  if (norm === "subtotal") return "subtotal";
  if (norm === "total") return "total";
  throw new PressPlotError(
    "VALIDATION_ERROR",
    `Invalid waterfall stepType "${String(raw)}" at row ${rowIndex}. Expected start, initial, delta, subtotal, or total.`,
    { field: "stepType", rowIndex },
  );
}

export function renderWaterfall(
  spec: ChartSpec,
  ctx?: CoreChartRendererContext,
): CoreChartRenderOutput {
  const { width, height, compact, resolved } = validateBaseSpec(spec, ctx);
  const theme = resolved.theme;
  const xField = requireField(spec, spec.x, "x");
  const yField = requireField(spec, spec.y, "y");
  const stepTypeField = spec.stepType;
  const findings: LintFinding[] = [];

  const seenLabels = new Set<string>();
  const steps: WaterfallStep[] = [];
  let running = 0;
  let hasExplicitTotal = false;

  for (let i = 0; i < spec.data.length; i++) {
    const row = spec.data[i];
    if (!row || typeof row !== "object") {
      throw new PressPlotError("VALIDATION_ERROR", `Row ${i} must be an object.`, {
        rowIndex: i,
      });
    }
    const label = readCategory(row, xField);
    if (label === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Missing or invalid category "${xField}" at row ${i}.`,
        { field: xField, rowIndex: i },
      );
    }
    if (seenLabels.has(label)) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Duplicate waterfall step "${label}" at row ${i}.`,
        { field: xField, rowIndex: i },
      );
    }
    seenLabels.add(label);

    const role: WaterfallStepType = stepTypeField
      ? parseStepRole(getCell(row, stepTypeField), i)
      : i === 0
        ? "delta"
        : "delta";

    const rawY = getCell(row, yField);
    const isNullY = isNullishCell(rawY);
    let numY: number | null = null;
    if (!isNullY) {
      numY = parseStrictNumber(rawY);
      if (numY === null) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Invalid numeric value "${String(rawY)}" for "${yField}" at row ${i}.`,
          { field: yField, rowIndex: i },
        );
      }
    }

    if ((role === "start" || role === "delta") && numY === null) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Waterfall "${role}" row "${label}" (row ${i}) requires a finite numeric "${yField}".`,
        { field: yField, rowIndex: i },
      );
    }

    if (role === "start") {
      running = numY!;
      steps.push({
        label,
        role: "start",
        start: 0,
        end: normalizeZero(numY!),
        value: normalizeZero(numY!),
        rowIndex: i,
      });
    } else if (role === "delta") {
      const start = running;
      const end = running + numY!;
      running = end;
      steps.push({
        label,
        role: "delta",
        start: normalizeZero(start),
        end: normalizeZero(end),
        value: normalizeZero(numY!),
        rowIndex: i,
      });
    } else if (role === "subtotal") {
      // Displays cumulative running sum WITHOUT resetting accumulator
      const displayVal = numY !== null ? numY : running;
      if (numY !== null && Math.abs(numY - running) > 1e-6) {
        findings.push({
          ruleId: "waterfall-balance-mismatch",
          severity: "warning",
          field: yField,
          rowIndex: i,
          message: `Explicit subtotal value (${numY}) differs from running sum (${running}).`,
          suggestion: "Omit `y` on subtotal rows to auto-compute from the running sum.",
        });
      }
      steps.push({
        label,
        role: "subtotal",
        start: 0,
        end: normalizeZero(displayVal),
        value: normalizeZero(displayVal),
        rowIndex: i,
      });
    } else {
      hasExplicitTotal = true;
      const displayVal = numY !== null ? numY : running;
      if (numY !== null && Math.abs(numY - running) > 1e-6) {
        findings.push({
          ruleId: "waterfall-balance-mismatch",
          severity: "warning",
          field: yField,
          rowIndex: i,
          message: `Explicit total value (${numY}) differs from cumulative sum (${running}).`,
          suggestion: "Fix the total value or omit `y` so the engine computes it automatically.",
        });
      }
      steps.push({
        label,
        role: "total",
        start: 0,
        end: normalizeZero(displayVal),
        value: normalizeZero(displayVal),
        rowIndex: i,
      });
    }
  }

  if (!hasExplicitTotal && spec.showTotal !== false) {
    const locale = ctx?.locale ?? resolveChartLocale(spec);
    steps.push({
      label: spec.totalLabel?.trim() || getPressPlotLabels(locale).total,
      role: "total",
      start: 0,
      end: normalizeZero(running),
      value: normalizeZero(running),
      rowIndex: -1,
    });
  }

  let minV = 0;
  let maxV = 0;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    if (s.start < minV) minV = s.start;
    if (s.end < minV) minV = s.end;
    if (s.start > maxV) maxV = s.start;
    if (s.end > maxV) maxV = s.end;
  }

  const rawDataMinV = minV;
  const rawDataMaxV = maxV;
  const hasExpMinV = spec.yAxis?.min !== undefined && Number.isFinite(spec.yAxis.min);
  const hasExpMaxV = spec.yAxis?.max !== undefined && Number.isFinite(spec.yAxis.max);
  if (hasExpMinV) {
    minV = spec.yAxis!.min!;
  }
  if (hasExpMaxV) {
    maxV = spec.yAxis!.max!;
  }
  if (hasExpMinV && hasExpMaxV && minV >= maxV) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `yAxis.min (${minV}) must be strictly less than yAxis.max (${maxV}).`,
      { field: "yAxis" },
    );
  }

  const yScale = computeNiceScale(minV, maxV, {
    includeZero: true,
    tickCount: spec.yAxis?.tickCount ?? 5,
    padFactor: 0.08,
    hasExplicitMin: hasExpMinV,
    hasExplicitMax: hasExpMaxV,
    clampBounds: resolvePercentClampBounds(spec.yAxis, rawDataMinV, rawDataMaxV),
  });

  const formatV = (v: number): string => formatAxisNumber(v, spec.yAxis);
  const leftGutterW = estimateLeftGutter(yScale.ticks.map(formatV), theme, spec.yAxis?.label);

  const frame = buildThemeFrame({
    width,
    height,
    theme,
    adaptiveDark: resolved.adaptiveDark,
    darkTheme: resolved.darkTheme,
    kicker: spec.kicker,
    kickerTransform: spec.kickerTransform,
    title: spec.title,
    subtitle: spec.subtitle,
    source: spec.source,
    note: spec.note,
    caption: spec.caption,
    plate: spec.plate,
    legendMode: "none",
    directLabels: false,
    leftGutterWidth: leftGutterW,
    rightGutterWidth: 16,
    bottomAxisHeight: spec.xAxis?.label ? 44 : 28,
    minPlotHeight: 220,
    hashSeed: ctx?.hashSeed,
    compact,
    locale: ctx?.locale ?? resolveChartLocale(spec),
  });

  const { plotBox } = frame.boxes;
  const yMap = (v: number): number => yScale.map(v, plotBox.y + plotBox.height, plotBox.y);
  const bodyParts: string[] = [];

  bodyParts.push(
    renderHorizontalGridAndYAxis(yScale.ticks, yMap, plotBox, theme, formatV, {
      boldZero: true,
      axisLabel: spec.yAxis?.label,
    }),
  );

  const slotW = plotBox.width / Math.max(1, steps.length);
  const barPad = Math.max(4, Math.min(18, slotW * 0.2));
  const barW = Math.max(6, slotW - barPad * 2);
  const connectorParts: string[] = [];
  const barParts: string[] = [];
  const valueParts: string[] = [];
  const xTicks: { label: string; x: number }[] = [];

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    const bx = plotBox.x + i * slotW + barPad;
    const cx = bx + barW / 2;
    xTicks.push({ label: s.label, x: cx });

    const yTop = yMap(Math.max(s.start, s.end));
    const yBot = yMap(Math.min(s.start, s.end));
    const barH = Math.max(1.5, yBot - yTop);

    const fill =
      s.role === "total"
        ? theme.ink
        : s.role === "start" || s.role === "subtotal"
          ? theme.accent
          : s.value >= 0
            ? theme.positive
            : theme.negative;

    const valFormatted =
      s.role === "delta"
        ? formatValue(s.value, spec.yAxis?.format ?? "auto", {
            prefix: spec.yAxis?.prefix,
            suffix: spec.yAxis?.suffix,
            unicodeMinus: true,
            explicitSign: true,
          })
        : formatV(s.value);

    const tip = `${s.label} (${s.role})\nValue: ${valFormatted}\nEnd: ${formatV(s.end)}`;

    // Dashed connector to next step
    if (i < steps.length - 1) {
      const nextBx = plotBox.x + (i + 1) * slotW + barPad;
      const levelY = yMap(s.end);
      connectorParts.push(
        el("line", {
          x1: fmtCoord(bx + barW),
          y1: fmtCoord(levelY),
          x2: fmtCoord(nextBx),
          y2: fmtCoord(levelY),
          stroke: theme.ruleStrong,
          "stroke-width": 1,
          "stroke-dasharray": "3 3",
          opacity: 0.75,
        }),
      );
    }

    barParts.push(
      el("rect", {
        x: fmtCoord(bx),
        y: fmtCoord(yTop),
        width: fmtCoord(barW),
        height: fmtCoord(barH),
        rx: theme.supportsHatch ? 0 : 1.5,
        fill,
        stroke: theme.supportsHatch ? theme.ink : theme.paper,
        "stroke-width": theme.supportsHatch ? 0.9 : 0.6,
        ...tipAttrs(tip, i),
      }),
    );

    if (spec.showValues !== false) {
      const isUp = s.end >= s.start;
      const ly = isUp
        ? Math.max(plotBox.y + 10, yTop - 5)
        : Math.min(plotBox.y + plotBox.height - 4, yBot + 11);
      valueParts.push(
        text(valFormatted, {
          x: fmtCoord(cx),
          y: fmtCoord(ly),
          "text-anchor": "middle",
          "font-family": theme.fontMono,
          "font-size": 9.5,
          "font-weight": 600,
          fill: s.role === "total" ? theme.ink : fill,
          ...haloAttrs(theme, 2.4),
        }),
      );
    }
  }

  const dec = decimateXTicks(xTicks, {
    fontSize: 10.5,
    fontKind: theme.bodyFontKind,
    minGap: 6,
  });
  const axisParts: string[] = [];
  const maxTickW = Math.max(40, plotBox.width / Math.max(1, dec.ticks.length) - 4);
  for (let i = 0; i < dec.ticks.length; i++) {
    const tk = dec.ticks[i]!;
    const trunc = truncateText(tk.label, maxTickW, 10.5, { fontKind: theme.bodyFontKind });
    axisParts.push(
      text(trunc.text, {
        x: fmtCoord(tk.x),
        y: fmtCoord(plotBox.y + plotBox.height + 16),
        "text-anchor": "middle",
        "font-family": theme.fontBody,
        "font-size": 10.5,
        fill: theme.secondary,
        class: "pp-secondary",
      }),
    );
  }
  if (spec.xAxis?.label) {
    axisParts.push(
      text(spec.xAxis.label, {
        x: fmtCoord(plotBox.x + plotBox.width / 2),
        y: fmtCoord(plotBox.y + plotBox.height + 34),
        "text-anchor": "middle",
        "font-family": theme.fontBody,
        "font-size": 10.5,
        fill: theme.secondary,
        class: "pp-secondary",
      }),
    );
  }

  bodyParts.push(el("g", { class: "pp-connectors" }, connectorParts));
  bodyParts.push(el("g", { class: "pp-waterfall-bars" }, barParts));
  bodyParts.push(el("g", { class: "pp-axis" }, axisParts));
  if (valueParts.length > 0) bodyParts.push(el("g", { class: "pp-values" }, valueParts));

  const telemetry: RenderTelemetry = {
    width: frame.boxes.width,
    height: frame.boxes.height,
    seriesCount: 1,
    pointCount: steps.length,
    rowCount: spec.data.length,
    droppedLabels: 0,
    demotedLegend: false,
    layoutPasses: 1,
    truncatedTexts: 0,
  };

  return {
    svg: assembleSvg(frame, bodyParts.join(compact ? "" : "\n"), compact),
    width: frame.boxes.width,
    height: frame.boxes.height,
    theme: theme.id,
    adaptiveDark: resolved.adaptiveDark,
    idPrefix: frame.idPrefix,
    telemetry,
    findings: finalizeFindings(spec, telemetry, findings, dec.decimatedRatio),
    decimatedRatio: dec.decimatedRatio,
  };
}
