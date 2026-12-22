import type { FrameBoxes, Rect, ReportLocale, ThemeTokens } from "../types/index.js";
import { formatNoteText, formatSourceText } from "../utils/locale.js";
import { isCjkOrFullwidth, measureText, wrapText } from "../utils/text-metrics.js";
import { labels1DFit } from "./collision-1d.js";

export interface ComputeFrameInput {
  width: number;
  height?: number;
  theme: ThemeTokens;
  kicker?: string;
  kickerTransform?: "auto" | "uppercase" | "none";
  title: string;
  subtitle?: string;
  source?: string;
  note?: string;
  caption?: string;
  plate?: string;
  locale?: ReportLocale;
  legendItems?: readonly string[];
  legendMode?: "auto" | "top" | "none";
  directLabels?: boolean;
  directLabelCount?: number;
  directLabelMaxWidth?: number;
  directLabelHeights?: readonly number[];
  /** For slope charts: demotes both left & right columns symmetrically on overflow. */
  isDualSideLabels?: boolean;
  leftGutterWidth?: number;
  rightGutterWidth?: number;
  sidebarWidth?: number;
  bottomAxisHeight?: number;
  minPlotHeight?: number;
  outerPad?: number;
  minGap?: number;
}

export interface ComputedFrame {
  boxes: FrameBoxes;
  legendMode: "top" | "inline" | "none";
  demotedLegend: boolean;
  layoutPasses: number;
  legendRows: string[][];
  kickerLines: string[];
  titleLines: string[];
  subtitleLines: string[];
  footerLines: string[];
}

function packLegendRows(
  items: readonly string[],
  maxWidth: number,
  fontSize: number,
  theme: ThemeTokens,
): string[][] {
  if (items.length === 0) return [];
  const rows: string[][] = [];
  let curRow: string[] = [];
  let curW = 0;
  const itemGap = 16;
  const swatchW = 14;

  for (let i = 0; i < items.length; i++) {
    const label = items[i]!;
    const itemW = swatchW + measureText(label, fontSize, { fontKind: theme.bodyFontKind });
    const needed = curRow.length === 0 ? itemW : curW + itemGap + itemW;
    if (curRow.length > 0 && needed > maxWidth) {
      rows.push(curRow);
      curRow = [label];
      curW = itemW;
    } else {
      curRow.push(label);
      curW = needed;
    }
  }
  if (curRow.length > 0) {
    rows.push(curRow);
  }
  return rows;
}

function hasCjkOrFullwidthChar(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && isCjkOrFullwidth(cp)) return true;
  }
  return false;
}

const KICKER_TECH_TOKEN_RE =
  /[_=]|\b\d+(?:ms|ns|us|s|kb|mb|gb|tb|x)\b|\bp\d+\b|\bv\d+\.\d+\b/i;

function transformKickerText(
  kicker: string,
  mode: "auto" | "uppercase" | "none" | undefined,
): string {
  const effective = mode ?? "auto";
  if (effective === "none") return kicker;
  if (effective === "uppercase") return kicker.toUpperCase();
  if (!/[a-zA-Z]/.test(kicker)) return kicker;
  if (hasCjkOrFullwidthChar(kicker)) return kicker;
  if (KICKER_TECH_TOKEN_RE.test(kicker)) return kicker;
  return kicker.toUpperCase();
}

function topRightBadgeReserve(
  theme: ThemeTokens,
  plateText: string,
  topRuleY: number,
  outerPad: number,
  headerStartY: number,
  bandTop: number,
  bandBottom: number,
): number {
  const overlaps = (y0: number, y1: number) => bandTop < y1 && bandBottom > y0;
  switch (theme.styleKind) {
    case "editorial":
    case "monograph":
    case "instrument":
    case "blueprint":
      return 0;
    case "woodblock":
      return overlaps(topRuleY + 12, topRuleY + 34) ? 48 : 0;
    case "risograph":
      return overlaps(topRuleY + 12, topRuleY + 32)
        ? Math.ceil(Math.max(66, plateText.length * 7.5 + 16) + 14)
        : 0;
    case "copperplate":
      return overlaps(topRuleY + 7, topRuleY + 21)
        ? Math.ceil(
            measureText(plateText.toUpperCase(), 10.5, { fontKind: "serif" }) + 14,
          )
        : 0;
    case "drafting":
      return headerStartY < 42 && overlaps(12, 42)
        ? Math.ceil(Math.max(0, 148 + 12 - outerPad + 14))
        : 0;
    case "phosphor":
      return overlaps(topRuleY + 6, topRuleY + 19)
        ? Math.ceil(
            measureText(`${plateText.toUpperCase()} // NOMINAL`, 9.5, {
              fontKind: "mono",
            }) + 14,
          )
        : 0;
  }
}

function rightBorderClearance(theme: ThemeTokens): number {
  switch (theme.styleKind) {
    case "drafting":
      return 18;
    case "copperplate":
    case "blueprint":
    case "instrument":
    case "phosphor":
      return 20;
    default:
      return 12;
  }
}

/**
 * Bounded 2-pass editorial frame computation (`maxPasses = 2`, zero circular dependency).
 *
 * Pass 1 reserves a right direct-label gutter (<= 28% width) when direct labels are enabled.
 * If vertical label heights exceed `plotBox.height`, Pass 2 demotes to a wrapped top legend,
 * reclaims the right gutter (and left gutter for dual-side `slope` charts), and recomputes once.
 */
export function computeEditorialFrame(input: ComputeFrameInput): ComputedFrame {
  const width = Math.max(320, Math.min(2400, Math.round(input.width)));
  const outerPad = input.outerPad ?? Math.round(Math.max(22, Math.min(36, width * 0.036)));
  const theme = input.theme;
  const contentWidth = width - outerPad * 2;
  const bottomAxisHeight = input.bottomAxisHeight ?? 28;
  const minPlotHeight = input.minPlotHeight ?? 180;
  const minGap = input.minGap ?? 4;

  const topRuleHeight =
    theme.styleKind === "risograph"
      ? 4
      : theme.styleKind === "woodblock" || theme.styleKind === "copperplate"
        ? 4
        : theme.styleKind === "monograph"
          ? 1
          : 3;
  const topRuleY = outerPad;
  const headerStartY = topRuleY + topRuleHeight + 12;
  const plateText = input.plate ?? `${theme.defaultPlatePrefix ?? "FIG"} 01`;

  // Header typography wrapping
  const kickerSize = 10.5;
  const titleSize = width >= 640 ? 22 : 19;
  const titleLineHeight = Math.round(titleSize * 1.32);
  const subtitleSize = 13;
  const footerSize = 10.5;
  const legendFontSize = 11;

  const kickerReserve = topRightBadgeReserve(
    theme,
    plateText,
    topRuleY,
    outerPad,
    headerStartY,
    headerStartY,
    headerStartY + 14,
  );
  const kickerMaxW = Math.max(80, contentWidth - kickerReserve);
  const kickerDisplay = input.kicker
    ? transformKickerText(input.kicker, input.kickerTransform)
    : "";
  const kickerLines = kickerDisplay
    ? wrapText(kickerDisplay, kickerMaxW, kickerSize, {
        fontKind: theme.bodyFontKind,
        fontWeight: 600,
        letterSpacing: 1.2,
        maxLines: 1,
      }).lines
    : [];

  const titleStartY = headerStartY + (kickerLines.length > 0 ? kickerLines.length * 14 + 4 : 0);
  const titleReserve = topRightBadgeReserve(
    theme,
    plateText,
    topRuleY,
    outerPad,
    headerStartY,
    titleStartY,
    titleStartY + titleLineHeight,
  );
  const titleMaxW = Math.max(100, contentWidth - titleReserve);
  const borderClear = rightBorderClearance(theme);
  const titleHardMaxW = titleReserve > 0 ? titleMaxW : Math.max(titleMaxW, width - outerPad - borderClear);
  const titleWrap = wrapText(input.title, titleMaxW, titleSize, {
    fontKind: theme.displayFontKind,
    fontWeight: 700,
    lineHeight: titleLineHeight,
    maxLines: 3,
    balanceOrphan: true,
    hardMaxWidth: titleHardMaxW,
  });

  const subHardMaxW = Math.max(contentWidth, width - outerPad - borderClear);
  const subtitleWrap = input.subtitle
    ? wrapText(input.subtitle, contentWidth, subtitleSize, {
        fontKind: theme.bodyFontKind,
        lineHeight: Math.round(subtitleSize * 1.38),
        maxLines: 3,
        balanceOrphan: true,
        hardMaxWidth: subHardMaxW,
      })
    : { lines: [], width: 0, height: 0, lineHeight: 0, truncated: false };

  const locale: ReportLocale = input.locale ?? "en";
  const footerParts: string[] = [];
  if (input.caption) footerParts.push(input.caption);
  if (input.note) footerParts.push(formatNoteText(input.note, locale));
  if (input.source) footerParts.push(formatSourceText(input.source, locale));
  const footerText = footerParts.join("  ·  ");
  const footerWrap = footerText
    ? wrapText(footerText, contentWidth, footerSize, {
        fontKind: theme.bodyFontKind,
        lineHeight: 15,
        maxLines: 3,
      })
    : { lines: [], width: 0, height: 0, lineHeight: 15, truncated: false };

  const buildBoxes = (
    legendMode: "top" | "inline" | "none",
    useRightGutter: boolean,
    useDualLeftGutter: boolean,
  ): { boxes: FrameBoxes; legendRows: string[][] } => {
    const topRule: Rect = {
      x: outerPad,
      y: topRuleY,
      width: contentWidth,
      height: topRuleHeight,
    };

    let curY = headerStartY;

    if (kickerLines.length > 0) {
      curY += kickerLines.length * 14 + 4;
    }
    curY += Math.max(1, titleWrap.lines.length) * titleLineHeight;
    if (subtitleWrap.lines.length > 0) {
      curY += 6 + subtitleWrap.height;
    }
    curY += 12;

    const headerBox: Rect = {
      x: outerPad,
      y: headerStartY,
      width: contentWidth,
      height: curY - headerStartY,
    };

    const legendRows =
      legendMode === "top" && input.legendItems && input.legendItems.length > 0
        ? packLegendRows(input.legendItems, contentWidth, legendFontSize, theme)
        : [];
    const legendRowH = 18;
    const legendH = legendRows.length > 0 ? legendRows.length * legendRowH + 8 : 0;

    const legendBox: Rect = {
      x: outerPad,
      y: curY,
      width: contentWidth,
      height: legendH,
    };
    curY += legendH;

    const footerH = footerWrap.lines.length > 0 ? footerWrap.height + 16 : 12;
    const defaultHeight = Math.max(
      260,
      Math.round(curY + minPlotHeight + bottomAxisHeight + footerH + outerPad + 56),
    );
    const totalHeight =
      input.height !== undefined
        ? Math.max(220, Math.min(2400, Math.round(input.height)))
        : defaultHeight;

    const footerBox: Rect = {
      x: outerPad,
      y: totalHeight - outerPad - footerH,
      width: contentWidth,
      height: footerH,
    };

    const sidebarW = Math.min(
      Math.round(contentWidth * 0.34),
      Math.max(0, input.sidebarWidth ?? 0),
    );
    const sidebarGap = sidebarW > 0 ? 20 : 0;

    const maxGutter = Math.round(contentWidth * 0.28);
    const hasExplicitRightGutter = (input.rightGutterWidth ?? 0) > 0;
    const rightGutterW =
      useRightGutter || hasExplicitRightGutter
        ? Math.min(maxGutter, Math.max(0, input.rightGutterWidth ?? input.directLabelMaxWidth ?? 0))
        : 0;

    const baseLeft = input.leftGutterWidth ?? 52;
    const leftGutterW = useDualLeftGutter
      ? Math.min(maxGutter, Math.max(baseLeft, input.rightGutterWidth ?? input.directLabelMaxWidth ?? 0))
      : Math.min(Math.round(contentWidth * 0.3), Math.max(0, baseLeft));

    const plotTop = curY + 8;
    const plotBottom = footerBox.y - bottomAxisHeight;
    const plotHeight = Math.max(60, plotBottom - plotTop);
    const plotWidth = Math.max(
      80,
      contentWidth - leftGutterW - rightGutterW - sidebarW - sidebarGap,
    );

    const plotBox: Rect = {
      x: outerPad + leftGutterW,
      y: plotTop,
      width: plotWidth,
      height: plotHeight,
    };

    const rightGutter: Rect = {
      x: plotBox.x + plotBox.width,
      y: plotTop,
      width: rightGutterW,
      height: plotHeight,
    };

    const sidebarBox: Rect = {
      x: rightGutter.x + rightGutter.width + sidebarGap,
      y: plotTop,
      width: sidebarW,
      height: plotHeight,
    };

    const contentBox: Rect = {
      x: outerPad,
      y: headerStartY,
      width: contentWidth,
      height: Math.max(60, footerBox.y + footerBox.height - headerStartY),
    };

    return {
      boxes: {
        width,
        height: totalHeight,
        outerPad,
        topRule,
        headerBox,
        legendBox,
        plotBox,
        rightGutter,
        sidebarBox,
        footerBox,
        contentBox,
      },
      legendRows,
    };
  };

  // Decide initial Pass 1 legend mode
  const hasLegendItems = (input.legendItems?.length ?? 0) > 0;
  const wantDirect =
    input.directLabels !== false &&
    input.legendMode !== "top" &&
    input.legendMode !== "none" &&
    (input.directLabelCount ?? input.directLabelHeights?.length ?? 0) > 0;

  let legendMode: "top" | "inline" | "none" =
    input.legendMode === "none"
      ? "none"
      : input.legendMode === "top"
        ? hasLegendItems
          ? "top"
          : "none"
        : wantDirect
          ? "inline"
          : hasLegendItems
            ? "top"
            : "none";

  // Pass 1
  const pass1 = buildBoxes(
    legendMode,
    legendMode === "inline",
    Boolean(input.isDualSideLabels && legendMode === "inline"),
  );

  // Check if direct labels overflow plot height -> bounded Pass 2 demotion
  if (
    legendMode === "inline" &&
    input.directLabelHeights &&
    input.directLabelHeights.length > 0
  ) {
    const fit = labels1DFit(
      input.directLabelHeights,
      pass1.boxes.plotBox.y,
      pass1.boxes.plotBox.y + pass1.boxes.plotBox.height,
      minGap,
    );
    if (!fit.fits) {
      legendMode = hasLegendItems ? "top" : "none";
      const pass2 = buildBoxes(legendMode, (input.rightGutterWidth ?? 0) > 0, false);
      return {
        boxes: pass2.boxes,
        legendMode,
        demotedLegend: true,
        layoutPasses: 2,
        legendRows: pass2.legendRows,
        kickerLines,
        titleLines: titleWrap.lines,
        subtitleLines: subtitleWrap.lines,
        footerLines: footerWrap.lines,
      };
    }
  }

  return {
    boxes: pass1.boxes,
    legendMode,
    demotedLegend: false,
    layoutPasses: 1,
    legendRows: pass1.legendRows,
    kickerLines,
    titleLines: titleWrap.lines,
    subtitleLines: subtitleWrap.lines,
    footerLines: footerWrap.lines,
  };
}
