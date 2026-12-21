const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const INTERNAL_FRAGMENT_RE = /^#pp-[a-zA-Z0-9_-]+$/;

/**
 * Sanitizes text for safe inclusion in XML 1.0 text nodes and attribute values.
 *
 * 1. Strips C0 control characters except tab (0x09), LF (0x0A), and CR (0x0D).
 * 2. Strips XML 1.0 non-characters U+FFFE and U+FFFF.
 * 3. Replaces unpaired UTF-16 surrogates (U+D800-U+DFFF) with U+FFFD while
 *    preserving valid surrogate pairs.
 * 4. Escapes &, <, >, ", and ' to XML entities.
 */
export function sanitizeXmlText(input: string): string {
  const str = String(input);
  let out = "";
  const len = str.length;

  for (let i = 0; i < len; i++) {
    const code = str.charCodeAt(i);

    // Strip disallowed C0 control characters (keep \t=9, \n=10, \r=13)
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      continue;
    }

    // Strip XML 1.0 non-characters U+FFFE and U+FFFF
    if (code === 0xfffe || code === 0xffff) {
      continue;
    }

    // High surrogate
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < len) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          // Valid surrogate pair
          out += str.charAt(i) + str.charAt(i + 1);
          i++;
          continue;
        }
      }
      // Unpaired high surrogate
      out += "\uFFFD";
      continue;
    }

    // Unpaired low surrogate
    if (code >= 0xdc00 && code <= 0xdfff) {
      out += "\uFFFD";
      continue;
    }

    switch (code) {
      case 0x26: // &
        out += "&amp;";
        break;
      case 0x3c: // <
        out += "&lt;";
        break;
      case 0x3e: // >
        out += "&gt;";
        break;
      case 0x22: // "
        out += "&quot;";
        break;
      case 0x27: // '
        out += "&apos;";
        break;
      default:
        out += str.charAt(i);
        break;
    }
  }

  return out;
}

/**
 * Escapes an XML 1.0 attribute value.
 * Identical strict sanitization pipeline as `sanitizeXmlText`.
 */
export function escapeAttr(input: string): string {
  return sanitizeXmlText(input);
}

/**
 * Validates strict 3- or 6-digit hex color strings (e.g. `#fff`, `#1A2b3C`).
 */
export function isSafeHexColor(value: string): boolean {
  return HEX_COLOR_RE.test(value);
}

/**
 * Validates internal PressPlot fragment references (e.g. `#pp-a1b2c3d4-arc-0`),
 * used by `<textPath href="#pp-...">` in sunburst charts.
 */
export function isSafeInternalFragment(value: string): boolean {
  return INTERNAL_FRAGMENT_RE.test(value);
}

/**
 * Expands `#rgb` to lowercase `#rrggbb`. Returns null for invalid hex colors.
 */
export function normalizeHex6(value: string): string | null {
  if (!HEX_COLOR_RE.test(value)) {
    return null;
  }
  const lower = value.toLowerCase();
  if (lower.length === 7) {
    return lower;
  }
  const r = lower.charAt(1);
  const g = lower.charAt(2);
  const b = lower.charAt(3);
  return `#${r}${r}${g}${g}${b}${b}`;
}
