import type { ReportLocale, ThemeFrameResult, ThemeTokens } from "../types/index.js";
import { buildAdaptiveDarkCss } from "../themes/index.js";
import { hashSpec } from "../utils/hash.js";
import { fmtCoord } from "../utils/number-format.js";
import { computeEditorialFrame } from "../layout/frame.js";
import { el, text, type SvgAttrs } from "./svg-builder.js";

export interface BuildThemeFrameOptions {
  width: number;
  height?: number;
  theme: ThemeTokens;
  adaptiveDark?: boolean;
  darkTheme?: ThemeTokens;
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
  isDualSideLabels?: boolean;
  leftGutterWidth?: number;
  rightGutterWidth?: number;
  sidebarWidth?: number;
  bottomAxisHeight?: number;
  minPlotHeight?: number;
  outerPad?: number;
  hashSeed?: string;
  compact?: boolean;
}

/**
 * Returns the deterministic hatch pattern IDs generated for `architect`.
 */
export function architectHatchIds(idPrefix: string): string[] {
  return [0, 1, 2, 3, 4].map((i) => `${idPrefix}-hatch-${i}`);
}

/**
 * Returns a series fill string for the active theme.
 * On `architect`, maps indices to the 5 SVG `<pattern>` hatch/dot/crosshatch fills
 * (with vermilion spotlight reserved for index 0 when requested).
 */
export function seriesFill(
  theme: ThemeTokens,
  index: number,
  idPrefix: string,
  opts?: { spotlightAccent?: boolean },
): string {
  if (theme.supportsHatch) {
    if (opts?.spotlightAccent && index === 0) {
      return theme.accent;
    }
    const idx = ((index % 5) + 5) % 5;
    return `url(#${idPrefix}-hatch-${idx})`;
  }
  const pal = theme.palette;
  const idx = ((index % pal.length) + pal.length) % pal.length;
  return pal[idx]!;
}

/**
 * Returns stroke-halo presentation attributes so labels remain crisp over
 * hatch patterns, ribbons, or dense geometry (`paint-order: stroke`).
 */
export function haloAttrs(theme: ThemeTokens, strokeWidth = 3.2): SvgAttrs {
  return {
    "paint-order": "stroke",
    stroke: theme.paper,
    "stroke-width": strokeWidth,
    "stroke-linejoin": "round",
    class: "pp-halo",
  };
}

/**
 * Returns container isolation attributes for `risograph` multiply overprinting.
 */
export function risographContainerAttrs(): SvgAttrs {
  return { style: "isolation: isolate;" };
}

/**
 * Returns blend-mode attributes with static `fill-opacity="0.85"` fallback
 * for viewers that do not support CSS `mix-blend-mode`.
 */
export function risographOverprintAttrs(): SvgAttrs {
  return {
    style: "mix-blend-mode: multiply;",
    "fill-opacity": 0.85,
  };
}

function buildGrainFilterDef(idPrefix: string, width: number, height: number): string {
  const filterId = `${idPrefix}-grain`;
  return el(
    "filter",
    {
      id: filterId,
      filterUnits: "userSpaceOnUse",
      x: 0,
      y: 0,
      width,
      height,
      "color-interpolation-filters": "sRGB",
    },
    [
      el("feTurbulence", {
        type: "fractalNoise",
        baseFrequency: "0.78",
        numOctaves: 2,
        seed: 42,
        stitchTiles: "stitch",
        result: "noise",
      }),
      el("feColorMatrix", {
        type: "saturate",
        values: 0,
        in: "noise",
        result: "gray",
      }),
      el(
        "feComponentTransfer",
        { in: "gray" },
        el("feFuncA", {
          type: "linear",
          slope: 0.06,
          intercept: 0,
        }),
      ),
    ],
  );
}

function buildGlowFilterDef(
  idPrefix: string,
  width: number,
  height: number,
  stdDev: number,
): string {
  const filterId = `${idPrefix}-glow`;
  // userSpaceOnUse prevents 0-height horizontal lines from being clipped
  return el(
    "filter",
    {
      id: filterId,
      filterUnits: "userSpaceOnUse",
      x: -40,
      y: -40,
      width: width + 80,
      height: height + 80,
      "color-interpolation-filters": "sRGB",
    },
    [
      el("feGaussianBlur", {
        stdDeviation: stdDev,
        result: "blur",
      }),
      el("feMerge", {}, [
        el("feMergeNode", { in: "blur" }),
        el("feMergeNode", { in: "SourceGraphic" }),
      ]),
    ],
  );
}

function buildArchitectHatchDefs(idPrefix: string, theme: ThemeTokens): string[] {
  const paper = theme.paper;
  const ink = theme.ink;
  const accent = theme.accent;

  return [
    // 0: 45-degree fine vermilion diagonal hatch
    el(
      "pattern",
      {
        id: `${idPrefix}-hatch-0`,
        patternUnits: "userSpaceOnUse",
        width: 8,
        height: 8,
      },
      [
        el("rect", { x: 0, y: 0, width: 8, height: 8, fill: paper }),
        el("path", {
          d: "M -2 6 L 6 -2 M 2 10 L 10 2",
          stroke: accent,
          "stroke-width": 1.25,
        }),
      ],
    ),
    // 1: -45-degree ink hatch
    el(
      "pattern",
      {
        id: `${idPrefix}-hatch-1`,
        patternUnits: "userSpaceOnUse",
        width: 8,
        height: 8,
      },
      [
        el("rect", { x: 0, y: 0, width: 8, height: 8, fill: paper }),
        el("path", {
          d: "M -2 2 L 6 10 M 2 -2 L 10 6",
          stroke: ink,
          "stroke-width": 1.1,
        }),
      ],
    ),
    // 2: stipple dot grid
    el(
      "pattern",
      {
        id: `${idPrefix}-hatch-2`,
        patternUnits: "userSpaceOnUse",
        width: 6,
        height: 6,
      },
      [
        el("rect", { x: 0, y: 0, width: 6, height: 6, fill: paper }),
        el("circle", { cx: 1.5, cy: 1.5, r: 0.9, fill: ink }),
        el("circle", { cx: 4.5, cy: 4.5, r: 0.9, fill: ink }),
      ],
    ),
    // 3: architectural crosshatch
    el(
      "pattern",
      {
        id: `${idPrefix}-hatch-3`,
        patternUnits: "userSpaceOnUse",
        width: 8,
        height: 8,
      },
      [
        el("rect", { x: 0, y: 0, width: 8, height: 8, fill: paper }),
        el("path", {
          d: "M 0 0 L 8 8 M 8 0 L 0 8",
          stroke: theme.secondary,
          "stroke-width": 0.9,
        }),
      ],
    ),
    // 4: fine horizontal drafting lines
    el(
      "pattern",
      {
        id: `${idPrefix}-hatch-4`,
        patternUnits: "userSpaceOnUse",
        width: 6,
        height: 6,
      },
      [
        el("rect", { x: 0, y: 0, width: 6, height: 6, fill: paper }),
        el("line", {
          x1: 0,
          y1: 3,
          x2: 6,
          y2: 3,
          stroke: theme.muted,
          "stroke-width": 1,
        }),
      ],
    ),
  ];
}

function buildBlueprintGridDef(idPrefix: string): string {
  return el(
    "pattern",
    {
      id: `${idPrefix}-bp-grid`,
      patternUnits: "userSpaceOnUse",
      width: 60,
      height: 60,
    },
    [
      el("path", {
        d: "M 12 0 V 60 M 24 0 V 60 M 36 0 V 60 M 48 0 V 60 M 0 12 H 60 M 0 24 H 60 M 0 36 H 60 M 0 48 H 60",
        fill: "none",
        stroke: "#1B467C",
        "stroke-width": 0.6,
        opacity: 0.7,
      }),
      el("path", {
        d: "M 60 0 V 60 M 0 60 H 60",
        fill: "none",
        stroke: "#2E64A6",
        "stroke-width": 1,
        opacity: 0.8,
      }),
    ],
  );
}

function buildInstrumentDefs(idPrefix: string): string[] {
  return [
    el(
      "radialGradient",
      {
        id: `${idPrefix}-inst-bg`,
        cx: "50%",
        cy: "30%",
        r: "80%",
      },
      [
        el("stop", { offset: "0%", "stop-color": "#142038" }),
        el("stop", { offset: "100%", "stop-color": "#070B13" }),
      ],
    ),
    el(
      "pattern",
      {
        id: `${idPrefix}-inst-dots`,
        patternUnits: "userSpaceOnUse",
        width: 24,
        height: 24,
      },
      el("circle", { cx: 12, cy: 12, r: 0.85, fill: "#283C5E", opacity: 0.75 }),
    ),
  ];
}

function buildPhosphorScanlineDef(idPrefix: string): string {
  return el(
    "pattern",
    {
      id: `${idPrefix}-scanlines`,
      patternUnits: "userSpaceOnUse",
      width: 4,
      height: 4,
    },
    el("rect", { x: 0, y: 0, width: 4, height: 1, fill: "#1B3324", opacity: 0.35 }),
  );
}

function cornerBrackets(
  x: number,
  y: number,
  w: number,
  h: number,
  arm: number,
  stroke: string,
  strokeWidth = 1.4,
): string {
  const x2 = x + w;
  const y2 = y + h;
  const d = [
    `M ${fmtCoord(x)} ${fmtCoord(y + arm)} V ${fmtCoord(y)} H ${fmtCoord(x + arm)}`,
    `M ${fmtCoord(x2 - arm)} ${fmtCoord(y)} H ${fmtCoord(x2)} V ${fmtCoord(y + arm)}`,
    `M ${fmtCoord(x)} ${fmtCoord(y2 - arm)} V ${fmtCoord(y2)} H ${fmtCoord(x + arm)}`,
    `M ${fmtCoord(x2 - arm)} ${fmtCoord(y2)} H ${fmtCoord(x2)} V ${fmtCoord(y2 - arm)}`,
  ].join(" ");
  return el("path", {
    d,
    fill: "none",
    stroke,
    "stroke-width": strokeWidth,
    class: "pp-accent-stroke",
  });
}

/**
 * Builds the complete art-directed theme `<defs>`, backdrop, chrome frame,
 * editorial header, footer, scoped adaptive-dark `<style>`, and bounded 2-pass boxes
 * for any of the 9 PressPlot design systems.
 */
export function buildThemeFrame(opts: BuildThemeFrameOptions): ThemeFrameResult {
  const theme = opts.theme;
  const adaptiveDark = Boolean(opts.adaptiveDark && opts.darkTheme);
  const frame = computeEditorialFrame({
    width: opts.width,
    height: opts.height,
    theme,
    kicker: opts.kicker,
    kickerTransform: opts.kickerTransform,
    title: opts.title,
    subtitle: opts.subtitle,
    source: opts.source,
    note: opts.note,
    caption: opts.caption,
    plate: opts.plate,
    locale: opts.locale,
    legendItems: opts.legendItems,
    legendMode: opts.legendMode,
    directLabels: opts.directLabels,
    directLabelCount: opts.directLabelCount,
    directLabelMaxWidth: opts.directLabelMaxWidth,
    directLabelHeights: opts.directLabelHeights,
    isDualSideLabels: opts.isDualSideLabels,
    leftGutterWidth: opts.leftGutterWidth,
    rightGutterWidth: opts.rightGutterWidth,
    sidebarWidth: opts.sidebarWidth,
    bottomAxisHeight: opts.bottomAxisHeight,
    minPlotHeight: opts.minPlotHeight,
    outerPad: opts.outerPad,
  });

  const { boxes } = frame;
  const W = boxes.width;
  const H = boxes.height;
  const pad = boxes.outerPad;
  const hash8 = hashSpec({
    seed: opts.hashSeed ?? "",
    theme: theme.id,
    w: W,
    h: H,
    t: opts.title,
    k: opts.kicker ?? "",
  });
  const idPrefix = `pp-${hash8}`;
  const rootClass = idPrefix;

  // 1. Build <defs>
  const defItems: string[] = [
    el(
      "clipPath",
      { id: `${idPrefix}-plot-clip` },
      el("rect", {
        x: boxes.plotBox.x,
        y: boxes.plotBox.y,
        width: boxes.plotBox.width,
        height: boxes.plotBox.height,
      }),
    ),
  ];

  if (theme.supportsGrain) {
    defItems.push(buildGrainFilterDef(idPrefix, W, H));
  }
  if (theme.supportsGlow) {
    defItems.push(
      buildGlowFilterDef(idPrefix, W, H, theme.styleKind === "phosphor" ? 2.6 : 3.2),
    );
  }
  if (theme.supportsHatch) {
    defItems.push(...buildArchitectHatchDefs(idPrefix, theme));
  }
  if (theme.styleKind === "blueprint") {
    defItems.push(buildBlueprintGridDef(idPrefix));
  }
  if (theme.styleKind === "instrument") {
    defItems.push(...buildInstrumentDefs(idPrefix));
  }
  if (theme.styleKind === "phosphor") {
    defItems.push(buildPhosphorScanlineDef(idPrefix));
  }

  const defsSvg = el("defs", {}, defItems);

  // 2. Backdrop (paper rect + optional surface texture, never applied to text!)
  const backdropParts: string[] = [
    el("rect", {
      x: 0,
      y: 0,
      width: W,
      height: H,
      fill: theme.paper,
      class: "pp-paper",
    }),
  ];

  if (theme.styleKind === "instrument") {
    backdropParts.push(
      el("rect", { x: 0, y: 0, width: W, height: H, fill: `url(#${idPrefix}-inst-bg)` }),
      el("rect", { x: 0, y: 0, width: W, height: H, fill: `url(#${idPrefix}-inst-dots)` }),
    );
  } else if (theme.styleKind === "blueprint") {
    backdropParts.push(
      el("rect", { x: 0, y: 0, width: W, height: H, fill: `url(#${idPrefix}-bp-grid)` }),
    );
  } else if (theme.styleKind === "phosphor") {
    backdropParts.push(
      el("rect", { x: 0, y: 0, width: W, height: H, fill: `url(#${idPrefix}-scanlines)` }),
    );
  }

  if (theme.supportsGrain) {
    // Dedicated paper grain overlay rect — NEVER wraps text or data geometry
    backdropParts.push(
      el("rect", {
        x: 0,
        y: 0,
        width: W,
        height: H,
        fill: theme.paper,
        filter: `url(#${idPrefix}-grain)`,
        class: "pp-grain-overlay",
        "pointer-events": "none",
      }),
    );
  }

  const backdropSvg = backdropParts.join("");

  // 3. Art-directed chrome frame (top rule, borders, seals, title blocks, corner brackets)
  const chromeParts: string[] = [];
  const plateText = opts.plate ?? `${theme.defaultPlatePrefix ?? "FIG"} 01`;

  switch (theme.styleKind) {
    case "editorial": {
      chromeParts.push(
        el("line", {
          x1: pad,
          y1: boxes.topRule.y,
          x2: W - pad,
          y2: boxes.topRule.y,
          stroke: theme.ruleStrong,
          "stroke-width": 1,
          class: "pp-rule-strong",
        }),
        el("rect", {
          x: pad,
          y: boxes.topRule.y,
          width: 44,
          height: 5,
          fill: theme.accent,
          class: "pp-accent",
        }),
      );
      break;
    }
    case "woodblock": {
      // Double indigo top rule + vermilion hanko seal
      chromeParts.push(
        el("line", {
          x1: pad,
          y1: boxes.topRule.y,
          x2: W - pad,
          y2: boxes.topRule.y,
          stroke: theme.ruleStrong,
          "stroke-width": 2,
          class: "pp-rule-strong",
        }),
        el("line", {
          x1: pad,
          y1: boxes.topRule.y + 4.5,
          x2: W - pad,
          y2: boxes.topRule.y + 4.5,
          stroke: theme.ruleStrong,
          "stroke-width": 0.8,
          class: "pp-rule-strong",
        }),
        el("g", {}, [
          el("rect", {
            x: W - pad - 34,
            y: boxes.topRule.y + 12,
            width: 34,
            height: 22,
            rx: 2,
            fill: "none",
            stroke: theme.accent,
            "stroke-width": 1.6,
            class: "pp-accent-stroke",
          }),
          text("図譜", {
            x: W - pad - 17,
            y: boxes.topRule.y + 27,
            "text-anchor": "middle",
            "font-family": theme.fontDisplay,
            "font-size": 10.5,
            "font-weight": 700,
            fill: theme.accent,
            class: "pp-accent",
          }),
        ]),
      );
      break;
    }
    case "monograph": {
      // Ultra-thin 0.8px warm-gold top rule
      chromeParts.push(
        el("line", {
          x1: pad,
          y1: boxes.topRule.y,
          x2: W - pad,
          y2: boxes.topRule.y,
          stroke: "#A88647",
          "stroke-width": 0.8,
        }),
        el("line", {
          x1: pad,
          y1: boxes.footerBox.y - 6,
          x2: W - pad,
          y2: boxes.footerBox.y - 6,
          stroke: "#A88647",
          "stroke-width": 0.6,
        }),
      );
      break;
    }
    case "risograph": {
      // Bold Swiss black top rule + solid black PLATE badge
      const badgeW = Math.max(66, plateText.length * 7.5 + 16);
      chromeParts.push(
        el("rect", {
          x: pad,
          y: boxes.topRule.y,
          width: W - pad * 2,
          height: 4,
          fill: theme.ink,
          class: "pp-ink",
        }),
        el("rect", {
          x: W - pad - badgeW,
          y: boxes.topRule.y + 12,
          width: badgeW,
          height: 20,
          fill: theme.ink,
          class: "pp-ink",
        }),
        text(plateText.toUpperCase(), {
          x: W - pad - badgeW / 2,
          y: boxes.topRule.y + 26,
          "text-anchor": "middle",
          "font-family": theme.fontMono,
          "font-size": 9.5,
          "font-weight": 700,
          "letter-spacing": "0.1em",
          fill: theme.paper,
          class: "pp-paper",
        }),
      );
      break;
    }
    case "drafting": {
      // Full drafted sheet border + top-right SPEC SHEET / SCALE 1:1 title block
      const inset = 12;
      const tbW = 148;
      const tbH = 30;
      chromeParts.push(
        el("rect", {
          x: inset,
          y: inset,
          width: W - inset * 2,
          height: H - inset * 2,
          fill: "none",
          stroke: theme.ruleStrong,
          "stroke-width": 1.2,
          class: "pp-rule-strong",
        }),
        el("rect", {
          x: W - inset - tbW,
          y: inset,
          width: tbW,
          height: tbH,
          fill: theme.paper,
          stroke: theme.ruleStrong,
          "stroke-width": 1,
          class: "pp-paper",
        }),
        text("SPEC SHEET · SCALE 1:1", {
          x: W - inset - tbW / 2,
          y: inset + 12,
          "text-anchor": "middle",
          "font-family": theme.fontMono,
          "font-size": 8,
          "font-weight": 700,
          "letter-spacing": "0.08em",
          fill: theme.ink,
          class: "pp-ink",
        }),
        text(plateText.toUpperCase(), {
          x: W - inset - tbW / 2,
          y: inset + 24,
          "text-anchor": "middle",
          "font-family": theme.fontMono,
          "font-size": 8,
          fill: theme.accent,
          class: "pp-accent",
        }),
      );
      break;
    }
    case "copperplate": {
      // Double hairline copperplate border + italic PLATE badge
      chromeParts.push(
        el("rect", {
          x: 11,
          y: 11,
          width: W - 22,
          height: H - 22,
          fill: "none",
          stroke: theme.ruleStrong,
          "stroke-width": 1.2,
          class: "pp-rule-strong",
        }),
        el("rect", {
          x: 15,
          y: 15,
          width: W - 30,
          height: H - 30,
          fill: "none",
          stroke: theme.rule,
          "stroke-width": 0.7,
          class: "pp-rule",
        }),
        text(plateText.toUpperCase(), {
          x: W - pad,
          y: boxes.topRule.y + 18,
          "text-anchor": "end",
          "font-family": theme.fontDisplay,
          "font-size": 11,
          "font-style": "italic",
          "letter-spacing": "0.14em",
          fill: theme.accent,
          class: "pp-accent",
        }),
      );
      break;
    }
    case "blueprint": {
      // Double cyan drafting border + engineering DWG title block
      const dwgW = 112;
      chromeParts.push(
        el("rect", {
          x: 10,
          y: 10,
          width: W - 20,
          height: H - 20,
          fill: "none",
          stroke: theme.ruleStrong,
          "stroke-width": 1.2,
          class: "pp-rule-strong",
        }),
        el("rect", {
          x: 14,
          y: 14,
          width: W - 28,
          height: H - 28,
          fill: "none",
          stroke: theme.rule,
          "stroke-width": 0.7,
          class: "pp-rule",
        }),
        el("rect", {
          x: W - 14 - dwgW,
          y: 14,
          width: dwgW,
          height: 22,
          fill: theme.paper2,
          stroke: theme.ruleStrong,
          "stroke-width": 0.9,
          class: "pp-paper2",
        }),
        text(`${plateText.toUpperCase()} · REV A`, {
          x: W - 14 - dwgW / 2,
          y: 28,
          "text-anchor": "middle",
          "font-family": theme.fontMono,
          "font-size": 8.5,
          "font-weight": 600,
          "letter-spacing": "0.08em",
          fill: theme.accent,
          class: "pp-accent",
        }),
      );
      break;
    }
    case "instrument": {
      // 4 corner registration brackets
      chromeParts.push(
        cornerBrackets(14, 14, W - 28, H - 28, 16, theme.accent, 1.4),
        el("line", {
          x1: pad,
          y1: boxes.topRule.y,
          x2: W - pad,
          y2: boxes.topRule.y,
          stroke: theme.rule,
          "stroke-width": 0.8,
          class: "pp-rule",
        }),
      );
      break;
    }
    case "phosphor": {
      // Flight-instrument corner brackets + SYS.XX // NOMINAL header
      const statusText = `${plateText.toUpperCase()} // NOMINAL`;
      chromeParts.push(
        cornerBrackets(14, 14, W - 28, H - 28, 18, theme.positive, 1.3),
        text(statusText, {
          x: W - pad,
          y: boxes.topRule.y + 16,
          "text-anchor": "end",
          "font-family": theme.fontMono,
          "font-size": 9.5,
          "font-weight": 600,
          "letter-spacing": "0.1em",
          fill: theme.positive,
        }),
      );
      break;
    }
  }

  const chromeFrontSvg = chromeParts.join("");

  // 4. Editorial Header (kicker, title, subtitle)
  const headerParts: string[] = [];
  let curY = boxes.headerBox.y;

  if (frame.kickerLines.length > 0) {
    const kickerSpacing = theme.styleKind === "monograph" ? "0.2em" : "0.12em";
    for (let i = 0; i < frame.kickerLines.length; i++) {
      headerParts.push(
        text(frame.kickerLines[i]!, {
          x: pad,
          y: curY + 10,
          "font-family": theme.fontBody,
          "font-size": 10.5,
          "font-weight": 600,
          "letter-spacing": kickerSpacing,
          fill: theme.accent,
          class: "pp-accent",
        }),
      );
      curY += 14;
    }
    curY += 4;
  }

  const titleSize = W >= 640 ? 22 : 19;
  const titleLH = Math.round(titleSize * 1.32);
  for (let i = 0; i < frame.titleLines.length; i++) {
    headerParts.push(
      text(frame.titleLines[i]!, {
        x: pad,
        y: curY + titleSize * 0.88,
        "font-family": theme.fontDisplay,
        "font-size": titleSize,
        "font-weight": 700,
        fill: theme.ink,
        class: "pp-ink",
      }),
    );
    curY += titleLH;
  }

  if (frame.subtitleLines.length > 0) {
    curY += 6;
    const subLH = Math.round(13 * 1.38);
    for (let i = 0; i < frame.subtitleLines.length; i++) {
      headerParts.push(
        text(frame.subtitleLines[i]!, {
          x: pad,
          y: curY + 11,
          "font-family": theme.fontBody,
          "font-size": 13,
          "font-style": theme.styleKind === "copperplate" ? "italic" : undefined,
          fill: theme.secondary,
          class: "pp-secondary",
        }),
      );
      curY += subLH;
    }
  }

  const headerSvg = headerParts.join("");

  // 5. Editorial Footer (source / note / caption)
  const footerParts: string[] = [];
  if (frame.footerLines.length > 0) {
    footerParts.push(
      el("line", {
        x1: pad,
        y1: boxes.footerBox.y,
        x2: W - pad,
        y2: boxes.footerBox.y,
        stroke: theme.rule,
        "stroke-width": 0.75,
        class: "pp-rule",
      }),
    );
    for (let i = 0; i < frame.footerLines.length; i++) {
      footerParts.push(
        text(frame.footerLines[i]!, {
          x: pad,
          y: boxes.footerBox.y + 15 + i * 15,
          "font-family": theme.fontBody,
          "font-size": 10.5,
          fill: theme.muted,
          class: "pp-muted",
        }),
      );
    }
  }
  const footerSvg = footerParts.join("");

  // 6. Scoped adaptive dark CSS (zero var() in XML presentation attributes)
  const styleCss =
    adaptiveDark && opts.darkTheme
      ? buildAdaptiveDarkCss(rootClass, opts.darkTheme)
      : "";

  const svgPrefix = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmtCoord(W)} ${fmtCoord(H)}" width="${fmtCoord(W)}" height="${fmtCoord(H)}" role="img" class="${rootClass}">`;

  return {
    svgPrefix,
    defsSvg,
    backdropSvg,
    chromeFrontSvg,
    headerSvg,
    footerSvg,
    styleCss,
    rootClass,
    idPrefix,
    boxes,
    theme,
    adaptiveDark,
    darkTheme: opts.darkTheme,
    legendMode: frame.legendMode,
  };
}
