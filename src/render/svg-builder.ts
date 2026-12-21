import {
  escapeAttr,
  isSafeInternalFragment,
  sanitizeXmlText,
} from "../utils/escape.js";
import { normalizeZero } from "../utils/number-format.js";

export type SvgAttrValue = string | number | boolean | undefined | null;
export type SvgAttrs = Record<string, SvgAttrValue>;

const SAFE_TAG_RE = /^[a-zA-Z][a-zA-Z0-9:-]*$/;
const SAFE_ATTR_RE = /^[a-zA-Z_:][a-zA-Z0-9._:-]*$/;

function formatAttrNumber(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const norm = normalizeZero(n);
  if (Number.isInteger(norm)) return String(norm);
  return Number(norm.toFixed(4)).toString();
}

/**
 * Serializes attributes into XML-escaped `key="value"` pairs.
 * Rejects invalid attribute names and forbids `var(...)` in XML presentation attributes.
 */
export function formatAttrs(attrs?: SvgAttrs): string {
  if (!attrs) return "";
  let out = "";
  const keys = Object.keys(attrs);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (!SAFE_ATTR_RE.test(key)) {
      throw new Error(`Unsafe SVG attribute name: ${key}`);
    }
    const rawVal = attrs[key];
    if (rawVal === undefined || rawVal === null || rawVal === false) continue;

    let serialized: string;
    if (rawVal === true) {
      serialized = "true";
    } else if (typeof rawVal === "number") {
      serialized = formatAttrNumber(rawVal);
    } else {
      serialized = String(rawVal);
    }

    // Strict compatibility guard: never allow CSS var() inside XML presentation attrs
    if (/var\s*\(/i.test(serialized)) {
      throw new Error(
        `CSS var() is forbidden in SVG XML attribute "${key}" for static viewer compatibility.`,
      );
    }

    // Strict guard for href/xlink:href: only internal #pp-* fragment IDs allowed
    if ((key === "href" || key === "xlink:href") && !isSafeInternalFragment(serialized)) {
      throw new Error(
        `Unsafe fragment reference in "${key}": "${serialized}". Expected #pp-...`,
      );
    }

    out += ` ${key}="${escapeAttr(serialized)}"`;
  }
  return out;
}

/**
 * Builds a single escaped SVG XML element.
 */
export function el(
  tag: string,
  attrs?: SvgAttrs,
  children?: string | readonly string[],
): string {
  if (!SAFE_TAG_RE.test(tag)) {
    throw new Error(`Unsafe SVG tag name: ${tag}`);
  }
  const attrStr = formatAttrs(attrs);
  if (children === undefined || children === "") {
    return `<${tag}${attrStr}/>`;
  }
  const body = Array.isArray(children) ? children.join("") : (children as string);
  if (body.length === 0) {
    return `<${tag}${attrStr}/>`;
  }
  return `<${tag}${attrStr}>${body}</${tag}>`;
}

/**
 * Builds an XML-escaped `<text>` element.
 */
export function text(content: string, attrs?: SvgAttrs): string {
  return el("text", attrs, sanitizeXmlText(content));
}

/**
 * Builds an XML-escaped `<tspan>` element.
 */
export function tspan(content: string, attrs?: SvgAttrs): string {
  return el("tspan", attrs, sanitizeXmlText(content));
}

/**
 * Builds a `<textPath>` element referencing a validated `#pp-...` internal fragment.
 */
export function textPath(
  content: string,
  href: string,
  attrs?: SvgAttrs,
): string {
  if (!isSafeInternalFragment(href)) {
    throw new Error(`Unsafe textPath href: "${href}". Expected #pp-...`);
  }
  return el(
    "textPath",
    {
      ...attrs,
      href,
    },
    sanitizeXmlText(content),
  );
}

/**
 * Fluent builder for assembling deterministic, XML-safe SVG markup.
 */
export class SvgBuilder {
  private readonly parts: string[] = [];

  push(fragment: string): this {
    if (fragment.length > 0) this.parts.push(fragment);
    return this;
  }

  raw(trustedSvg: string): this {
    if (trustedSvg.length > 0) this.parts.push(trustedSvg);
    return this;
  }

  el(tag: string, attrs?: SvgAttrs, children?: string | readonly string[]): this {
    this.parts.push(el(tag, attrs, children));
    return this;
  }

  text(content: string, attrs?: SvgAttrs): this {
    this.parts.push(text(content, attrs));
    return this;
  }

  tspan(content: string, attrs?: SvgAttrs): this {
    this.parts.push(tspan(content, attrs));
    return this;
  }

  toString(compact = false): string {
    return this.parts.join(compact ? "" : "\n");
  }
}
