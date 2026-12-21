import type {
  ChartType,
  ConcreteThemeId,
  LintReport,
  RenderTelemetry,
  ThemeId,
} from "../types/index.js";
import { sanitizeXmlText } from "../utils/escape.js";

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
}

export const STRICT_HTML_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src blob: data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none';";

/**
 * Replaces unpaired UTF-16 surrogates with U+FFFD without XML-escaping characters.
 */
function replaceLoneSurrogates(input: string): string {
  const str = String(input);
  let out = "";
  const len = str.length;
  for (let i = 0; i < len; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < len) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          out += str.charAt(i) + str.charAt(i + 1);
          i++;
          continue;
        }
      }
      out += "\uFFFD";
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      out += "\uFFFD";
      continue;
    }
    out += str.charAt(i);
  }
  return out;
}

/**
 * Strictly escapes HTML text and attribute content (reusing XML sanitizer
 * to strip C0 controls, non-characters, and lone surrogates).
 */
export function escapeHtml(input: string): string {
  return sanitizeXmlText(input)
    .replace(/\u2028/g, "&#x2028;")
    .replace(/\u2029/g, "&#x2029;");
}

/**
 * Serializes arbitrary data safely for embedding inside `<script type="application/json">`.
 * Escapes `<`, `>`, `&`, U+2028, and U+2029 so `</script>`, `<!--`, `-->`, and
 * JS line-terminator hazards can never break out of the JSON script block.
 */
export function safeJsonForScript(value: unknown): string {
  const raw = JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === "string") {
      return replaceLoneSurrogates(v);
    }
    if (typeof v === "number" && !Number.isFinite(v)) {
      return null;
    }
    return v;
  });
  const json = raw === undefined ? "null" : raw;
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function buildSafeFilename(title: string): string {
  const cleaned = replaceLoneSurrogates(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned.length > 0 ? `${cleaned}.svg` : "pressplot-chart.svg";
}

function sanitizeSvgWrapper(svg: string): string {
  // Defense-in-depth: normalize lone surrogates, line separators, and any accidental script closer
  return replaceLoneSurrogates(svg)
    .replace(/\u2028/g, "&#x2028;")
    .replace(/\u2029/g, "&#x2029;")
    .replace(/<\/script/gi, "<\\/script");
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
 * Pure textContent/createTextNode interactive viewer script.
 * Zero innerHTML, zero eval, zero inline event handlers.
 */
const VIEWER_JS = `
(function () {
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
      canvasBtn.setAttribute("aria-pressed", mode === "dark" ? "true" : "false");
      canvasBtn.textContent = mode === "dark" ? "Light Canvas" : "Dark Canvas";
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
      if (!svg) return;
      var serializer = new XMLSerializer();
      var source = serializer.serializeToString(svg);
      if (source.indexOf("xmlns=") === -1) {
        source = source.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
      }
      var blob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.setAttribute("href", url);
      a.setAttribute("download", payload.filename || "pressplot-chart.svg");
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
  }

  function clearTooltip(card) {
    if (tooltip) {
      tooltip.classList.remove("pp-visible");
      tooltip.textContent = "";
    }
    if (card) {
      card.classList.remove("pp-focusing");
      var dimmed = card.querySelectorAll(".pp-dim");
      dimmed.forEach(function (n) { n.classList.remove("pp-dim"); });
      var chv = card.querySelector(".pp-crosshair-v");
      var chh = card.querySelector(".pp-crosshair-h");
      if (chv) chv.style.opacity = "0";
      if (chh) chh.style.opacity = "0";
    }
  }

  function showTooltipText(text) {
    if (!tooltip) return;
    while (tooltip.firstChild) {
      tooltip.removeChild(tooltip.firstChild);
    }
    var lines = String(text || "").split("\\n");
    for (var i = 0; i < lines.length; i++) {
      if (i > 0) tooltip.appendChild(document.createElement("br"));
      tooltip.appendChild(document.createTextNode(lines[i]));
    }
  }

  function moveTooltip(clientX, clientY) {
    if (!tooltip) return;
    var pad = 14;
    var rect = tooltip.getBoundingClientRect();
    var x = clientX + pad;
    var y = clientY + pad;
    if (x + rect.width > window.innerWidth - 8) {
      x = Math.max(8, clientX - rect.width - pad);
    }
    if (y + rect.height > window.innerHeight - 8) {
      y = Math.max(8, clientY - rect.height - pad);
    }
    tooltip.style.left = Math.round(x) + "px";
    tooltip.style.top = Math.round(y) + "px";
  }

  cards.forEach(function (card) {
    var chv = card.querySelector(".pp-crosshair-v");
    var chh = card.querySelector(".pp-crosshair-h");

    card.addEventListener("pointermove", function (evt) {
      var rect = card.getBoundingClientRect();
      var lx = evt.clientX - rect.left;
      var ly = evt.clientY - rect.top;
      if (chv) {
        chv.style.left = Math.round(lx) + "px";
        chv.style.opacity = "0.28";
      }
      if (chh) {
        chh.style.top = Math.round(ly) + "px";
        chh.style.opacity = "0.2";
      }

      var target = evt.target && evt.target.closest ? evt.target.closest('[data-interactive]:not([data-interactive=""])') : null;
      if (!target || !card.contains(target)) {
        if (tooltip) tooltip.classList.remove("pp-visible");
        card.classList.remove("pp-focusing");
        card.querySelectorAll(".pp-dim").forEach(function (n) { n.classList.remove("pp-dim"); });
        return;
      }

      var tip = target.getAttribute("data-tip") || "";
      if (tip) {
        showTooltipText(tip);
        tooltip.classList.add("pp-visible");
        moveTooltip(evt.clientX, evt.clientY);
      }

      var splitTokens = function (raw) {
        if (!raw) return [];
        return raw.split(/[\\s,]+/).filter(function (t) { return t.length > 0; });
      };

      var sIdx = target.getAttribute("data-series-idx");
      var grp = target.getAttribute("data-group");
      var nodeId = target.getAttribute("data-node");
      var nodeList = splitTokens(target.getAttribute("data-nodes"));

      var hasKey =
        (sIdx !== null && sIdx !== "") ||
        (grp !== null && grp !== "") ||
        (nodeId !== null && nodeId !== "") ||
        nodeList.length > 0;

      if (hasKey) {
        card.classList.add("pp-focusing");
        var marks = card.querySelectorAll('[data-interactive]:not([data-interactive=""])');
        marks.forEach(function (m) {
          var active = m === target;
          if (!active && sIdx !== null && sIdx !== "") {
            active = m.getAttribute("data-series-idx") === sIdx;
          }
          if (!active && (nodeId || nodeList.length > 0)) {
            var mNode = m.getAttribute("data-node");
            var mNodes = splitTokens(m.getAttribute("data-nodes"));
            if (nodeId) {
              if (mNode === nodeId || mNodes.indexOf(nodeId) !== -1) {
                active = true;
              }
            }
            if (!active && nodeList.length > 0) {
              if (mNode && nodeList.indexOf(mNode) !== -1) {
                active = true;
              } else {
                for (var ni = 0; ni < nodeList.length; ni++) {
                  if (mNodes.indexOf(nodeList[ni]) !== -1) {
                    active = true;
                    break;
                  }
                }
              }
            }
          }
          if (!active && grp !== null && grp !== "") {
            active = m.getAttribute("data-group") === grp;
          }
          if (active) {
            m.classList.remove("pp-dim");
          } else {
            m.classList.add("pp-dim");
          }
        });
      }
    });

    card.addEventListener("pointerleave", function () {
      clearTooltip(card);
    });
  });

  var initialCanvas = payload.isDark ? "dark" : "light";
  setCanvas(initialCanvas);
  applyView();
})();
`;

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
  const safeTitle = escapeHtml(input.title);
  const safeSubtitle = input.subtitle ? escapeHtml(input.subtitle) : "";
  const safeSource = input.source ? escapeHtml(input.source) : "";
  const safeNote = input.note ? escapeHtml(input.note) : "";
  const safeCaption = input.caption ? escapeHtml(input.caption) : "";
  const safeTheme = escapeHtml(input.theme);
  const safeChartType = escapeHtml(input.chartType);
  const safeIdPrefix = escapeHtml(input.idPrefix);

  const metaParts: string[] = [];
  if (safeCaption) metaParts.push(safeCaption);
  if (safeNote) metaParts.push(`Note: ${safeNote}`);
  if (safeSource) metaParts.push(`Source: ${safeSource}`);

  const optionsHtml =
    variants.length > 1
      ? `<select id="pp-theme-select" class="pp-select" aria-label="Theme">` +
        variants
          .map((v) => {
            const selected = v.id === activeVariant.id ? " selected" : "";
            return `<option value="${escapeHtml(v.id)}"${selected}>${escapeHtml(v.label)}</option>`;
          })
          .join("") +
        `</select>` +
        `<button type="button" id="pp-compare-btn" class="pp-btn" aria-pressed="false">Compare</button>`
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
        sanitizeSvgWrapper(v.svg),
        `</section>`,
      ].join("");
    })
    .join("");

  const scoreText =
    input.lint !== undefined
      ? `Lint score: ${Math.round(input.lint.score)}/100`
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
<html lang="en">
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
<button type="button" id="pp-canvas-btn" class="pp-btn" aria-pressed="${activeVariant.isDark ? "true" : "false"}">${activeVariant.isDark ? "Light Canvas" : "Dark Canvas"}</button>
<button type="button" id="pp-download-btn" class="pp-btn pp-btn-primary">Download SVG</button>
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
