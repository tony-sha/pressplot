import type {
  ChartType,
  ConcreteThemeId,
  LintReport,
  LocaleOption,
  RenderTelemetry,
  ThemeId,
} from "../types/index.js";
import {
  formatNoteText,
  formatSourceText,
  getPressPlotLabels,
  resolveChartLocale,
} from "../utils/locale.js";
import {
  STRICT_HTML_CSP,
  buildSafeFilename,
  buildSharedSvgInteractionScript,
  escapeHtml,
  safeJsonForScript,
  sanitizeSvgForEmbed,
} from "./html-shared.js";

export { STRICT_HTML_CSP, escapeHtml, safeJsonForScript };

export interface HtmlThemeVariant {
  id: ThemeId;
  label: string;
  isDark: boolean;
  svg: string;
}

export interface HtmlWrapperInput {
  svg: string;
  title: string;
  subtitle?: string;
  source?: string;
  note?: string;
  caption?: string;
  theme: ConcreteThemeId;
  chartType: ChartType;
  width: number;
  height: number;
  adaptiveDark?: boolean;
  idPrefix: string;
  lint?: LintReport;
  telemetry?: RenderTelemetry;
  themeVariants?: readonly HtmlThemeVariant[];
  data?: unknown;
  lang?: LocaleOption;
}

const VIEWER_CSS = `
:root {
  color-scheme: light dark;
  --pp-bg: #f3f1ec;
  --pp-surface: #ffffff;
  --pp-ink: #1a1917;
  --pp-muted: #5c5750;
  --pp-border: rgba(26, 25, 23, 0.14);
  --pp-accent: #b42318;
  --pp-tip-bg: #171614;
  --pp-tip-fg: #f8f6f2;
  --pp-canvas-light: #ffffff;
  --pp-canvas-dark: #0d1117;
}
body[data-canvas="dark"] {
  --pp-bg: #0d1117;
  --pp-surface: #161b22;
  --pp-ink: #e6edf3;
  --pp-muted: #9aa5b1;
  --pp-border: rgba(230, 237, 243, 0.16);
  --pp-accent: #58a6ff;
  --pp-tip-bg: #f0f6fc;
  --pp-tip-fg: #0d1117;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--pp-bg);
  color: var(--pp-ink);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Noto Sans CJK SC", sans-serif;
  line-height: 1.45;
}
.pp-shell {
  max-width: 1280px;
  margin: 0 auto;
  padding: 20px 20px 36px;
}
.pp-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 14px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--pp-border);
}
.pp-meta {
  min-width: 220px;
  flex: 1 1 320px;
}
.pp-page-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.pp-page-sub {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--pp-muted);
}
.pp-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.pp-btn, .pp-select {
  appearance: none;
  background: var(--pp-surface);
  color: var(--pp-ink);
  border: 1px solid var(--pp-border);
  border-radius: 6px;
  padding: 6px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.pp-btn:hover, .pp-select:hover {
  border-color: var(--pp-accent);
}
.pp-btn[aria-pressed="true"] {
  background: var(--pp-ink);
  color: var(--pp-surface);
  border-color: var(--pp-ink);
}
.pp-btn-primary {
  background: var(--pp-accent);
  color: #ffffff;
  border-color: var(--pp-accent);
}
.pp-btn-primary:hover {
  opacity: 0.92;
}
.pp-stage {
  position: relative;
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
}
.pp-stage.pp-compare {
  grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
}
.pp-card {
  position: relative;
  background: var(--pp-surface);
  border: 1px solid var(--pp-border);
  border-radius: 8px;
  padding: 12px;
  overflow: hidden;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
}
.pp-card[hidden] {
  display: none;
}
.pp-card-badge {
  display: inline-block;
  margin-bottom: 8px;
  font-size: 11px;
  font-weight: 600;
  color: var(--pp-muted);
  text-transform: uppercase;
  letter-spacing: 0.08em;
}
.pp-card svg {
  display: block;
  width: 100%;
  height: auto;
  max-width: 100%;
}
.pp-card svg [data-interactive]:not([data-interactive=""]) {
  cursor: crosshair;
  transition: opacity 120ms ease;
}
.pp-card.pp-focusing svg [data-interactive]:not([data-interactive=""]).pp-dim {
  opacity: 0.22;
}
.pp-crosshair-v,
.pp-crosshair-h {
  position: absolute;
  pointer-events: none;
  background: var(--pp-accent);
  opacity: 0;
  transition: opacity 80ms ease;
}
.pp-crosshair-v {
  top: 0;
  bottom: 0;
  width: 1px;
}
.pp-crosshair-h {
  left: 0;
  right: 0;
  height: 1px;
}
.pp-tooltip {
  position: fixed;
  z-index: 9999;
  pointer-events: none;
  max-width: 300px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--pp-tip-bg);
  color: var(--pp-tip-fg);
  font-size: 12px;
  line-height: 1.38;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
  white-space: pre-line;
  opacity: 0;
  transform: translate3d(0, 0, 0);
  transition: opacity 80ms ease;
}
.pp-tooltip.pp-visible {
  opacity: 1;
}
.pp-foot {
  margin-top: 14px;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--pp-muted);
}
`;

/**
 * Builds the pure textContent/createTextNode interactive viewer script
 * reusing the shared interaction primitives from `html-shared.ts`.
 * Zero innerHTML, zero eval, zero inline event handlers.
 */
function buildViewerJs(): string {
  return `
(function () {
${buildSharedSvgInteractionScript()}
  var dataEl = document.getElementById("pp-data");
  var payload = {};
  if (dataEl && dataEl.textContent) {
    try {
      payload = JSON.parse(dataEl.textContent);
    } catch (_e) {
      payload = {};
    }
  }

  var stage = document.getElementById("pp-stage");
  var tooltip = document.getElementById("pp-tooltip");
  var cards = Array.prototype.slice.call(document.querySelectorAll(".pp-card"));
  var themeSelect = document.getElementById("pp-theme-select");
  var compareBtn = document.getElementById("pp-compare-btn");
  var canvasBtn = document.getElementById("pp-canvas-btn");
  var downloadBtn = document.getElementById("pp-download-btn");
  var activeTheme = payload.theme || "";
  var compareMode = false;

  function setCanvas(mode) {
    document.body.setAttribute("data-canvas", mode);
    if (canvasBtn) {
      var labels = payload.labels || {};
      canvasBtn.setAttribute("aria-pressed", mode === "dark" ? "true" : "false");
      canvasBtn.textContent = mode === "dark"
        ? (labels.lightCanvas || "Light Canvas")
        : (labels.darkCanvas || "Dark Canvas");
    }
  }

  function applyView() {
    if (!stage) return;
    if (compareMode && cards.length > 1) {
      stage.classList.add("pp-compare");
      cards.forEach(function (card) {
        card.hidden = false;
      });
    } else {
      stage.classList.remove("pp-compare");
      var shown = false;
      cards.forEach(function (card, idx) {
        var cid = card.getAttribute("data-theme-id") || "";
        var match = activeTheme ? cid === activeTheme : idx === 0;
        if (match && !shown) {
          card.hidden = false;
          shown = true;
        } else {
          card.hidden = true;
        }
      });
      if (!shown && cards.length > 0) {
        cards[0].hidden = false;
      }
    }
  }

  if (themeSelect) {
    themeSelect.addEventListener("change", function () {
      activeTheme = themeSelect.value;
      compareMode = false;
      if (compareBtn) compareBtn.setAttribute("aria-pressed", "false");
      applyView();
    });
  }

  if (compareBtn) {
    compareBtn.addEventListener("click", function () {
      compareMode = !compareMode;
      compareBtn.setAttribute("aria-pressed", compareMode ? "true" : "false");
      applyView();
    });
  }

  if (canvasBtn) {
    canvasBtn.addEventListener("click", function () {
      var cur = document.body.getAttribute("data-canvas") === "dark" ? "light" : "dark";
      setCanvas(cur);
    });
  }

  if (downloadBtn) {
    downloadBtn.addEventListener("click", function () {
      var visibleCard = cards.find(function (c) { return !c.hidden; }) || cards[0];
      if (!visibleCard) return;
      var svg = visibleCard.querySelector("svg");
      ppDownloadSvg(svg, payload.filename || "pressplot-chart.svg");
    });
  }

  cards.forEach(function (card) {
    ppBindSvgCard(card, tooltip);
  });

  var initialCanvas = payload.isDark ? "dark" : "light";
  setCanvas(initialCanvas);
  applyView();
})();
`;
}

const VIEWER_JS = buildViewerJs();

/**
 * Wraps PressPlot SVG output into a self-contained, CSP-hardened interactive HTML document.
 *
 * Security invariants:
 * - Strict CSP meta tag (`default-src 'none'; ...`)
 * - All titles, metadata, and `data-*` attributes strictly escaped
 * - Embedded JSON serialized with `<`, `>`, `&`, U+2028, U+2029 escaped inside `<script type="application/json">`
 * - Inline JS uses `textContent` / `createTextNode` only (zero `innerHTML`, `eval`, or inline `onclick=`)
 */
export function wrapInteractiveHtml(input: HtmlWrapperInput): string {
  const variants: readonly HtmlThemeVariant[] =
    input.themeVariants && input.themeVariants.length > 0
      ? input.themeVariants
      : [
          {
            id: input.theme,
            label: input.theme,
            isDark:
              input.theme === "blueprint" ||
              input.theme === "instrument" ||
              input.theme === "phosphor",
            svg: input.svg,
          },
        ];

  const activeVariant =
    variants.find((v) => v.id === input.theme) ?? variants[0]!;
  const locale = resolveChartLocale(
    {
      title: input.title,
      subtitle: input.subtitle,
      source: input.source,
      note: input.note,
      caption: input.caption,
    },
    input.lang,
  );
  const labels = getPressPlotLabels(locale);

  const safeTitle = escapeHtml(input.title);
  const safeSubtitle = input.subtitle ? escapeHtml(input.subtitle) : "";
  const safeSource = input.source ? escapeHtml(formatSourceText(input.source, locale)) : "";
  const safeNote = input.note ? escapeHtml(formatNoteText(input.note, locale)) : "";
  const safeCaption = input.caption ? escapeHtml(input.caption) : "";
  const safeTheme = escapeHtml(input.theme);
  const safeChartType = escapeHtml(input.chartType);
  const safeIdPrefix = escapeHtml(input.idPrefix);

  const metaParts: string[] = [];
  if (safeCaption) metaParts.push(safeCaption);
  if (safeNote) metaParts.push(safeNote);
  if (safeSource) metaParts.push(safeSource);

  const optionsHtml =
    variants.length > 1
      ? `<select id="pp-theme-select" class="pp-select" aria-label="${escapeHtml(labels.themeSelectAria)}">` +
        variants
          .map((v) => {
            const selected = v.id === activeVariant.id ? " selected" : "";
            return `<option value="${escapeHtml(v.id)}"${selected}>${escapeHtml(v.label)}</option>`;
          })
          .join("") +
        `</select>` +
        `<button type="button" id="pp-compare-btn" class="pp-btn" aria-pressed="false">${escapeHtml(labels.compare)}</button>`
      : "";

  const cardsHtml = variants
    .map((v) => {
      const hiddenAttr = v.id === activeVariant.id ? "" : " hidden";
      const badgeHtml =
        variants.length > 1
          ? `<div class="pp-card-badge">${escapeHtml(v.label)}</div>`
          : "";
      return [
        `<section class="pp-card" data-theme-id="${escapeHtml(v.id)}" data-is-dark="${v.isDark ? "true" : "false"}"${hiddenAttr}>`,
        badgeHtml,
        `<div class="pp-crosshair-v" aria-hidden="true"></div>`,
        `<div class="pp-crosshair-h" aria-hidden="true"></div>`,
        sanitizeSvgForEmbed(v.svg),
        `</section>`,
      ].join("");
    })
    .join("");

  const scoreText =
    input.lint !== undefined
      ? labels.lintScore(Math.round(input.lint.score))
      : "";

  const embeddedPayload = {
    theme: activeVariant.id,
    isDark: activeVariant.isDark,
    chartType: input.chartType,
    title: input.title,
    filename: buildSafeFilename(input.title),
    width: input.width,
    height: input.height,
    adaptiveDark: Boolean(input.adaptiveDark),
    idPrefix: input.idPrefix,
    labels: {
      lightCanvas: labels.lightCanvas,
      darkCanvas: labels.darkCanvas,
      compare: labels.compare,
      downloadSvg: labels.downloadSvg,
    },
    lint: input.lint
      ? {
          score: input.lint.score,
          passed: input.lint.passed,
          errorCount: input.lint.errorCount,
          warningCount: input.lint.warningCount,
          infoCount: input.lint.infoCount,
        }
      : undefined,
    telemetry: input.telemetry,
    data: input.data ?? null,
  };

  const jsonScript = safeJsonForScript(embeddedPayload);

  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(STRICT_HTML_CSP)}">
<title>${safeTitle}</title>
<style>${VIEWER_CSS}</style>
</head>
<body data-canvas="${activeVariant.isDark ? "dark" : "light"}" data-chart-type="${safeChartType}" data-theme="${safeTheme}" data-id-prefix="${safeIdPrefix}">
<div class="pp-shell">
<header class="pp-toolbar">
<div class="pp-meta">
<h1 class="pp-page-title">${safeTitle}</h1>
${safeSubtitle ? `<p class="pp-page-sub">${safeSubtitle}</p>` : ""}
</div>
<div class="pp-controls">
${optionsHtml}
<button type="button" id="pp-canvas-btn" class="pp-btn" aria-pressed="${activeVariant.isDark ? "true" : "false"}">${escapeHtml(activeVariant.isDark ? labels.lightCanvas : labels.darkCanvas)}</button>
<button type="button" id="pp-download-btn" class="pp-btn pp-btn-primary">${escapeHtml(labels.downloadSvg)}</button>
</div>
</header>
<main id="pp-stage" class="pp-stage">
${cardsHtml}
</main>
<footer class="pp-foot">
<span>${metaParts.join(" · ")}</span>
<span>${escapeHtml(scoreText)}</span>
</footer>
</div>
<div id="pp-tooltip" class="pp-tooltip" role="status" aria-live="polite"></div>
<script type="application/json" id="pp-data">${jsonScript}</script>
<script>${VIEWER_JS}</script>
</body>
</html>`;
}
