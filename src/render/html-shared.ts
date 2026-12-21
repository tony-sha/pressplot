import { sanitizeXmlText } from "../utils/escape.js";

/**
 * Strict Content-Security-Policy applied to all generated standalone HTML outputs
 * (single-chart viewers and multi-chart reports).
 */
export const STRICT_HTML_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src blob: data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none';";

/**
 * Pure-JS UTF-8 byte length calculation (zero Node or DOM encoding APIs).
 * Encodes lone UTF-16 surrogates as 3 bytes (matching U+FFFD replacement).
 */
export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < str.length) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Replaces unpaired UTF-16 surrogates with U+FFFD without XML-escaping characters.
 */
export function replaceLoneSurrogates(input: string): string {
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
 * to strip C0 controls, non-characters, and lone surrogates, and escaping
 * `&`, `<`, `>`, `"`, `'`, U+2028, and U+2029).
 */
export function escapeHtml(text: string): string {
  return sanitizeXmlText(text)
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

/**
 * Sanitizes an SVG fragment prior to inline HTML embedding:
 * 1. Strips disallowed C0 control characters (keeps `\t`, `\n`, `\r`) and XML non-characters (`U+FFFE`, `U+FFFF`).
 * 2. Replaces unpaired UTF-16 surrogates with `U+FFFD`.
 * 3. Neutralizes `U+2028`, `U+2029`, and any literal `</script` sequence.
 */
export function sanitizeSvgForEmbed(svg: string): string {
  const str = String(svg);
  let out = "";
  const len = str.length;
  for (let i = 0; i < len; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      continue;
    }
    if (code === 0xfffe || code === 0xffff) {
      continue;
    }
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
  return out
    .replace(/\u2028/g, "&#x2028;")
    .replace(/\u2029/g, "&#x2029;")
    .replace(/<\/script/gi, "<\\/script");
}

/**
 * Converts an arbitrary chart or plate title into a safe lowercase ASCII `.svg` filename.
 */
export function buildSafeFilename(
  title: string,
  fallback = "pressplot-chart.svg",
): string {
  const cleaned = replaceLoneSurrogates(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned.length > 0 ? `${cleaned}.svg` : fallback;
}

/**
 * Returns a pure, zero-`innerHTML`, zero-`eval`, zero-inline-handler client JS helper
 * snippet shared by both single-chart viewers and multi-chart reports.
 *
 * Provides:
 * - `ppSplitTokens(raw)`
 * - `ppShowTooltipText(tooltip, text)` (strict `createTextNode` / `createElement("br")`)
 * - `ppMoveTooltip(tooltip, clientX, clientY)`
 * - `ppClearTooltip(card, tooltip)`
 * - `ppHighlightMarks(card, target)` (`[data-interactive]`, `data-series-idx`, `data-group`,
 *   and bidirectional `data-node` / `data-nodes` focus highlighting)
 * - `ppBindSvgCard(card, tooltip)` (delegated `pointermove` / `pointerleave` + crosshair)
 * - `ppDownloadSvg(svg, filename)` (`XMLSerializer` single-SVG export)
 */
export function buildSharedSvgInteractionScript(): string {
  return `
function ppSplitTokens(raw) {
  if (!raw) return [];
  return String(raw).split(/[\\s,]+/).filter(function (t) { return t.length > 0; });
}

function ppShowTooltipText(tooltip, text) {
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

function ppMoveTooltip(tooltip, clientX, clientY) {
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

function ppClearTooltip(card, tooltip) {
  if (tooltip) {
    tooltip.classList.remove("pp-visible");
    tooltip.textContent = "";
  }
  if (card) {
    card.classList.remove("pp-focusing");
    var dimmed = card.querySelectorAll(".pp-dim");
    for (var i = 0; i < dimmed.length; i++) {
      dimmed[i].classList.remove("pp-dim");
    }
    var chv = card.querySelector(".pp-crosshair-v");
    var chh = card.querySelector(".pp-crosshair-h");
    if (chv) chv.style.opacity = "0";
    if (chh) chh.style.opacity = "0";
  }
}

function ppHighlightMarks(card, target) {
  var sIdx = target.getAttribute("data-series-idx");
  var grp = target.getAttribute("data-group");
  var nodeId = target.getAttribute("data-node");
  var nodeList = ppSplitTokens(target.getAttribute("data-nodes"));

  var hasKey =
    (sIdx !== null && sIdx !== "") ||
    (grp !== null && grp !== "") ||
    (nodeId !== null && nodeId !== "") ||
    nodeList.length > 0;

  if (!hasKey) {
    return;
  }

  card.classList.add("pp-focusing");
  var marks = card.querySelectorAll('[data-interactive]:not([data-interactive=""])');
  for (var i = 0; i < marks.length; i++) {
    var m = marks[i];
    var active = m === target;
    if (!active && sIdx !== null && sIdx !== "") {
      active = m.getAttribute("data-series-idx") === sIdx;
    }
    if (!active && (nodeId || nodeList.length > 0)) {
      var mNode = m.getAttribute("data-node");
      var mNodes = ppSplitTokens(m.getAttribute("data-nodes"));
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
  }
}

function ppBindSvgCard(card, tooltip) {
  if (!card) return;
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

    var target =
      evt.target && evt.target.closest
        ? evt.target.closest('[data-interactive]:not([data-interactive=""])')
        : null;
    if (!target || !card.contains(target)) {
      if (tooltip) tooltip.classList.remove("pp-visible");
      card.classList.remove("pp-focusing");
      var dimmed = card.querySelectorAll(".pp-dim");
      for (var i = 0; i < dimmed.length; i++) {
        dimmed[i].classList.remove("pp-dim");
      }
      return;
    }

    var tip = target.getAttribute("data-tip") || "";
    if (tip && tooltip) {
      ppShowTooltipText(tooltip, tip);
      tooltip.classList.add("pp-visible");
      ppMoveTooltip(tooltip, evt.clientX, evt.clientY);
    }

    ppHighlightMarks(card, target);
  });

  card.addEventListener("pointerleave", function () {
    ppClearTooltip(card, tooltip);
  });
}

function ppDownloadSvg(svg, filename) {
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
  a.setAttribute("download", filename || "pressplot-chart.svg");
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 1000);
}
`;
}
