import type { FontKind, WrappedText } from "../types/index.js";

const SAFETY_MARGIN = 1.08;
const BOLD_MULTIPLIER = 1.06;

const NO_LINE_START = new Set([
  "。", "，", "、", "！", "？", "：", "；", "）", "》", "」", "』", "】", "〉", "〕", "］", "｝",
  ".", ",", "!", "?", ":", ";", ")", "]", "}", "%", "—", "…",
]);

const NO_LINE_END = new Set([
  "（", "《", "「", "『", "【", "〈", "〔", "［", "｛", "(", "[", "{", "$", "€", "£", "¥",
]);

interface SegmenterLike {
  segment(input: string): Iterable<{ segment: string }>;
}

interface IntlWithSegmenter {
  Segmenter?: new (
    locales?: string | string[],
    options?: { granularity: "grapheme" },
  ) => SegmenterLike;
}

let cachedSegmenter: SegmenterLike | null | undefined;

function getSegmenter(): SegmenterLike | null {
  if (cachedSegmenter !== undefined) return cachedSegmenter;
  const intlObj = Intl as unknown as IntlWithSegmenter;
  if (typeof intlObj.Segmenter === "function") {
    try {
      cachedSegmenter = new intlObj.Segmenter("en", { granularity: "grapheme" });
      return cachedSegmenter;
    } catch {
      cachedSegmenter = null;
      return null;
    }
  }
  cachedSegmenter = null;
  return null;
}

/**
 * Splits a string into user-perceived grapheme clusters.
 * Uses `Intl.Segmenter` when available, with a surrogate-pair and ZWJ-safe fallback.
 */
export function splitGraphemes(text: string): string[] {
  if (text.length === 0) return [];
  const seg = getSegmenter();
  if (seg) {
    const out: string[] = [];
    for (const part of seg.segment(text)) {
      out.push(part.segment);
    }
    return out;
  }

  // Fallback: keep surrogate pairs, combining marks, variation selectors, and ZWJ sequences intact
  const out: string[] = [];
  const len = text.length;
  let i = 0;

  while (i < len) {
    let cluster = "";
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < len) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cluster = text.slice(i, i + 2);
        i += 2;
      } else {
        cluster = text.charAt(i);
        i++;
      }
    } else {
      cluster = text.charAt(i);
      i++;
    }

    // Attach trailing combining marks, variation selectors, skin-tone modifiers, and ZWJ extensions
    while (i < len) {
      const cp = text.codePointAt(i)!;
      const step = cp > 0xffff ? 2 : 1;
      const isCombining =
        (cp >= 0x0300 && cp <= 0x036f) ||
        (cp >= 0x1ab0 && cp <= 0x1aff) ||
        (cp >= 0x1dc0 && cp <= 0x1dff) ||
        (cp >= 0x20d0 && cp <= 0x20ff) ||
        (cp >= 0xfe20 && cp <= 0xfe2f) ||
        (cp >= 0xfe00 && cp <= 0xfe0f) ||
        (cp >= 0x1f3fb && cp <= 0x1f3ff);

      if (cp === 0x200d) {
        // ZWJ: attach ZWJ and the following code point
        cluster += text.slice(i, i + step);
        i += step;
        if (i < len) {
          const nextCp = text.codePointAt(i)!;
          const nextStep = nextCp > 0xffff ? 2 : 1;
          cluster += text.slice(i, i + nextStep);
          i += nextStep;
        }
        continue;
      }

      if (isCombining) {
        cluster += text.slice(i, i + step);
        i += step;
        continue;
      }

      break;
    }

    out.push(cluster);
  }

  return out;
}

/**
 * Returns `true` if a Unicode code point falls in a CJK, Hangul, Kana, or fullwidth range.
 */
export function isCjkOrFullwidth(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0x3100 && cp <= 0x32ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x2fffd) ||
    (cp >= 0x30000 && cp <= 0x3fffd)
  );
}

function isEmojiGrapheme(grapheme: string, firstCp: number): boolean {
  if (grapheme.includes("\u200d")) return true;
  if (grapheme.includes("\ufe0f") && firstCp >= 0x2190) return true;
  return (
    (firstCp >= 0x1f300 && firstCp <= 0x1faff) ||
    (firstCp >= 0x2600 && firstCp <= 0x27bf) ||
    (firstCp >= 0x1f1e6 && firstCp <= 0x1f1ff)
  );
}

function graphemeEmWidth(grapheme: string, fontKind: FontKind): number {
  const cp = grapheme.codePointAt(0);
  if (cp === undefined) return 0;

  // Combining mark alone
  if (cp >= 0x0300 && cp <= 0x036f) return 0;

  if (isEmojiGrapheme(grapheme, cp)) {
    return 1.2;
  }

  if (isCjkOrFullwidth(cp)) {
    return 1.02;
  }

  if (fontKind === "mono") {
    return 0.6;
  }

  const ch = grapheme;
  const serifLower = fontKind === "serif" ? 0.98 : 1;
  const serifUpper = fontKind === "serif" ? 1.03 : 1;

  // Space / NBSP
  if (ch === " " || ch === "\u00a0" || ch === "\t") return 0.28;
  // Digits (tabular)
  if (cp >= 0x30 && cp <= 0x39) return 0.58;
  // Currency symbols
  if (ch === "$" || ch === "€" || ch === "£" || ch === "¥") return 0.62;
  // Unicode minus, dashes, ellipsis
  if (ch === "\u2212") return 0.58;
  if (ch === "–") return 0.56;
  if (ch === "—" || ch === "…") return 1.0;

  // Narrow punctuation / letters
  if ("ilIjtf r!|.,:;'`".includes(ch) && ch !== " ") return 0.3;
  // Wide lowercase
  if (ch === "m" || ch === "w") return 0.86 * serifLower;
  // Fuller lowercase
  if ("bdghpqy".includes(ch)) return 0.58 * serifLower;
  // Medium lowercase and common ASCII symbols
  if (cp >= 0x61 && cp <= 0x7a) return 0.54 * serifLower;
  if ("-/()[]{}\\".includes(ch)) return 0.42;
  if ("_+=<>~^#*?\"@&%".includes(ch)) return 0.68;

  // Uppercase Latin
  if (ch === "I" || ch === "J") return 0.34 * serifUpper;
  if (ch === "M" || ch === "W") return 0.9 * serifUpper;
  if ("EFLPSTZ".includes(ch)) return 0.64 * serifUpper;
  if (cp >= 0x41 && cp <= 0x5a) return 0.74 * serifUpper;

  return 0.58;
}

export interface MeasureTextOptions {
  weight?: number;
  fontWeight?: number;
  fontKind?: FontKind;
  letterSpacing?: number;
  includeSafetyMargin?: boolean;
}

/**
 * Estimates rendered text width in SVG pixels using calibrated Latin, CJK,
 * currency, Unicode-minus, and emoji grapheme tables with a 1.08× safety margin.
 */
export function measureText(
  text: string,
  fontSize: number,
  opts?: MeasureTextOptions,
): number {
  if (!text || fontSize <= 0) return 0;
  const fontKind = opts?.fontKind ?? "sans";
  const weight = opts?.fontWeight ?? opts?.weight ?? 400;
  const letterSpacing = opts?.letterSpacing ?? 0;
  const includeMargin = opts?.includeSafetyMargin ?? true;

  const graphemes = splitGraphemes(text);
  let emSum = 0;
  for (let i = 0; i < graphemes.length; i++) {
    emSum += graphemeEmWidth(graphemes[i]!, fontKind);
  }

  let px = emSum * fontSize;
  if (letterSpacing > 0 && graphemes.length > 1) {
    px += letterSpacing * (graphemes.length - 1);
  }
  if (weight >= 600) {
    px *= BOLD_MULTIPLIER;
  }
  if (includeMargin) {
    px *= SAFETY_MARGIN;
  }
  return px;
}

/**
 * Computes CJK-weighted visual length (CJK/fullwidth ideographs count as 2).
 */
export function visualTextLength(text: string): number {
  const graphemes = splitGraphemes(text);
  let len = 0;
  for (let i = 0; i < graphemes.length; i++) {
    const g = graphemes[i]!;
    const cp = g.codePointAt(0);
    if (cp === undefined) continue;
    if (isCjkOrFullwidth(cp) || isEmojiGrapheme(g, cp)) {
      len += 2;
    } else if (g.trim().length > 0) {
      len += 1;
    }
  }
  return len;
}

/**
 * Grapheme-safe truncation with ellipsis (`…`).
 * Never splits UTF-16 surrogate pairs or ZWJ emoji sequences.
 */
export function truncateText(
  text: string,
  maxWidth: number,
  fontSize: number,
  opts?: MeasureTextOptions & { ellipsis?: string },
): { text: string; truncated: boolean; width: number } {
  if (!text) return { text: "", truncated: false, width: 0 };
  const fullWidth = measureText(text, fontSize, opts);
  if (fullWidth <= maxWidth) {
    return { text, truncated: false, width: fullWidth };
  }

  const ellipsis = opts?.ellipsis ?? "…";
  const ellipsisWidth = measureText(ellipsis, fontSize, opts);
  if (maxWidth <= ellipsisWidth) {
    return { text: ellipsis, truncated: true, width: ellipsisWidth };
  }

  const graphemes = splitGraphemes(text);
  let lo = 0;
  let hi = graphemes.length;
  let best = "";
  let bestWidth = ellipsisWidth;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = `${graphemes.slice(0, mid).join("").trimEnd()}${ellipsis}`;
    const w = measureText(candidate, fontSize, opts);
    if (w <= maxWidth) {
      best = candidate;
      bestWidth = w;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return {
    text: best || ellipsis,
    truncated: true,
    width: bestWidth,
  };
}

export interface WrapTextOptions extends MeasureTextOptions {
  lineHeight?: number;
  maxLines?: number;
  balanceOrphan?: boolean;
  hardMaxWidth?: number;
}

function isCjkGrapheme(g: string): boolean {
  const cp = g.codePointAt(0);
  return cp !== undefined && isCjkOrFullwidth(cp);
}

function tokenizeForWrap(paragraph: string): string[] {
  const graphemes = splitGraphemes(paragraph);
  const tokens: string[] = [];
  let current = "";

  for (let i = 0; i < graphemes.length; i++) {
    const g = graphemes[i]!;
    if (g === " " || g === "\t") {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      tokens.push(" ");
    } else if (isCjkGrapheme(g) || NO_LINE_START.has(g) || NO_LINE_END.has(g)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      tokens.push(g);
    } else {
      current += g;
    }
  }

  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

/**
 * Wraps text into lines within `maxWidth`, with CJK kinsoku (禁则处理),
 * grapheme-safe hard breaking for long unbroken tokens, and optional `maxLines`.
 */
export function wrapText(
  text: string,
  maxWidth: number,
  fontSize: number,
  opts?: WrapTextOptions,
): WrappedText {
  const lineHeight = opts?.lineHeight ?? Math.round(fontSize * 1.32);
  if (!text) {
    return { lines: [], width: 0, height: 0, lineHeight, truncated: false };
  }

  const safeMax = Math.max(fontSize, maxWidth);
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (let p = 0; p < paragraphs.length; p++) {
    const para = paragraphs[p]!;
    if (para.trim().length === 0) {
      lines.push("");
      continue;
    }

    const tokens = tokenizeForWrap(para);
    let current = "";

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token === " ") {
        if (current.length === 0) continue;
        const withSpace = `${current} `;
        if (measureText(withSpace, fontSize, opts) <= safeMax) {
          current = withSpace;
        }
        continue;
      }

      const candidate = current + token;
      if (measureText(candidate, fontSize, opts) <= safeMax) {
        current = candidate;
        continue;
      }

      // Overflowed line: apply kinsoku rules
      if (NO_LINE_START.has(token) && current.length > 0) {
        // Keep closing punctuation attached to the end of the current line
        current += token;
        continue;
      }

      if (current.length > 0) {
        const curGraphemes = splitGraphemes(current.trimEnd());
        const lastG = curGraphemes[curGraphemes.length - 1];
        if (lastG !== undefined && NO_LINE_END.has(lastG) && curGraphemes.length > 1) {
          // Pull opening bracket to the next line with its following character
          curGraphemes.pop();
          lines.push(curGraphemes.join("").trimEnd());
          current = lastG + token;
          continue;
        }

        lines.push(current.trimEnd());
        current = "";
      }

      // Single token wider than safeMax -> hard-break grapheme-safely
      if (measureText(token, fontSize, opts) > safeMax) {
        const gs = splitGraphemes(token);
        let chunk = "";
        for (let j = 0; j < gs.length; j++) {
          const g = gs[j]!;
          const nextChunk = chunk + g;
          if (chunk.length > 0 && measureText(nextChunk, fontSize, opts) > safeMax) {
            lines.push(chunk);
            chunk = g;
          } else {
            chunk = nextChunk;
          }
        }
        current = chunk;
      } else {
        current = token;
      }
    }

    if (current.trimEnd().length > 0) {
      lines.push(current.trimEnd());
    }
  }

  let truncated = false;
  if (opts?.maxLines !== undefined && opts.maxLines > 0 && lines.length > opts.maxLines) {
    lines.length = opts.maxLines;
    const lastIdx = lines.length - 1;
    const lastLine = lines[lastIdx]!;
    const trunc = truncateText(`${lastLine}…`, safeMax, fontSize, opts);
    lines[lastIdx] = trunc.text;
    truncated = true;
  }

  // Safe CJK/Latin orphan prevention (only when explicitly enabled and not truncated)
  if (opts?.balanceOrphan && !truncated && lines.length >= 2) {
    const lastIdx = lines.length - 1;
    const prevIdx = lastIdx - 1;
    const prevLine = lines[prevIdx]!;
    const lastLine = lines[lastIdx]!;
    if (lastLine.trim().length > 0 && prevLine.trim().length > 0 && visualTextLength(lastLine) <= 4) {
      const prevGs = splitGraphemes(prevLine);
      const lastGs = splitGraphemes(lastLine);
      const prevEnd = prevGs[prevGs.length - 1] ?? "";
      const lastStart = lastGs[0] ?? "";
      const needsSpace =
        prevEnd.length > 0 &&
        lastStart.length > 0 &&
        !isCjkGrapheme(prevEnd) &&
        !isCjkGrapheme(lastStart) &&
        !NO_LINE_END.has(prevEnd) &&
        !NO_LINE_START.has(lastStart);
      const joined = needsSpace ? `${prevLine} ${lastLine}` : `${prevLine}${lastLine}`;
      const hardLimit = opts.hardMaxWidth ?? safeMax;
      const joinedRawW = measureText(joined, fontSize, { ...opts, includeSafetyMargin: false });
      const joinedSafeW = measureText(joined, fontSize, { ...opts, includeSafetyMargin: true });

      if (joinedRawW <= safeMax && joinedSafeW <= hardLimit) {
        lines[prevIdx] = joined;
        lines.pop();
      } else {
        // Rebalance by moving 2–3 CJK chars or 1–2 Latin words while enforcing kinsoku rules
        const prevTokens = tokenizeForWrap(prevLine);
        const nonSpaceIndices: number[] = [];
        for (let ti = 0; ti < prevTokens.length; ti++) {
          if (prevTokens[ti] !== " ") nonSpaceIndices.push(ti);
        }

        let bestPair: [string, string] | null = null;
        for (let moveCount = 1; moveCount <= Math.min(4, nonSpaceIndices.length - 1); moveCount++) {
          const splitTokenIdx = nonSpaceIndices[nonSpaceIndices.length - moveCount]!;
          const newPrev = prevTokens.slice(0, splitTokenIdx).join("").trimEnd();
          const moved = prevTokens.slice(splitTokenIdx).join("").trimStart();
          if (!newPrev || !moved) continue;
          // Do not leave a 1-char CJK orphan or empty stub on penultimate line
          if (visualTextLength(newPrev) <= 2) continue;

          const movedGs = splitGraphemes(moved);
          const movedEnd = movedGs[movedGs.length - 1] ?? "";
          const sepBetween =
            movedEnd.length > 0 &&
            lastStart.length > 0 &&
            !isCjkGrapheme(movedEnd) &&
            !isCjkGrapheme(lastStart) &&
            !NO_LINE_END.has(movedEnd) &&
            !NO_LINE_START.has(lastStart)
              ? " "
              : "";
          const newLast = `${moved}${sepBetween}${lastLine}`;

          const npGs = splitGraphemes(newPrev);
          const nlGs = splitGraphemes(newLast);
          const npEnd = npGs[npGs.length - 1] ?? "";
          const nlStart = nlGs[0] ?? "";
          if (NO_LINE_END.has(npEnd) || NO_LINE_START.has(nlStart)) continue;

          const newPrevW = measureText(newPrev, fontSize, opts);
          const newLastW = measureText(newLast, fontSize, opts);
          if (newPrevW > safeMax || newLastW > safeMax) continue;

          const newLastVis = visualTextLength(newLast);
          if (newLastVis >= 5 && newLastVis <= visualTextLength(newPrev) + 2) {
            bestPair = [newPrev, newLast];
            break;
          }
          if (!bestPair && newLastVis > visualTextLength(lastLine)) {
            bestPair = [newPrev, newLast];
          }
        }

        if (bestPair) {
          lines[prevIdx] = bestPair[0];
          lines[lastIdx] = bestPair[1];
        }
      }
    }
  }

  let maxLineW = 0;
  for (let i = 0; i < lines.length; i++) {
    const w = measureText(lines[i]!, fontSize, opts);
    if (w > maxLineW) maxLineW = w;
  }

  return {
    lines,
    width: maxLineW,
    height: lines.length * lineHeight,
    lineHeight,
    truncated,
  };
}
