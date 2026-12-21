/**
 * Pure-JS UTF-8 encoder (zero TextEncoder / Buffer dependency).
 * Replaces unpaired UTF-16 surrogates with U+FFFD (EF BF BD).
 */
export function encodeUtf8(input: string): number[] {
  const bytes: number[] = [];
  const len = input.length;

  for (let i = 0; i < len; i++) {
    let code = input.charCodeAt(i);

    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < len) {
        const next = input.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
          i++;
        } else {
          code = 0xfffd;
        }
      } else {
        code = 0xfffd;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = 0xfffd;
    }

    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }

  return bytes;
}

function stableSerialize(value: unknown, seen: WeakSet<object>): string {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "undefined") return "undefined";
  if (t === "boolean") return value ? "true" : "false";
  if (t === "number") {
    const n = value as number;
    if (Number.isNaN(n)) return "NaN";
    if (!Number.isFinite(n)) return n > 0 ? "Inf" : "-Inf";
    if (Object.is(n, -0)) return "0";
    return String(n);
  }
  if (t === "string") return JSON.stringify(value);
  if (t === "bigint") return `${String(value)}n`;
  if (t === "symbol" || t === "function") return t;

  const obj = value as object;
  if (seen.has(obj)) return "[Circular]";
  seen.add(obj);

  try {
    if (Array.isArray(obj)) {
      let out = "[";
      for (let i = 0; i < obj.length; i++) {
        if (i > 0) out += ",";
        out += stableSerialize(obj[i], seen);
      }
      return `${out}]`;
    }

    if (obj instanceof Map) {
      const entries: Array<[string, string]> = [];
      for (const [k, v] of obj.entries()) {
        entries.push([stableSerialize(k, seen), stableSerialize(v, seen)]);
      }
      entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      return `Map{${entries.map(([k, v]) => `${k}=>${v}`).join(",")}}`;
    }

    if (obj instanceof Set) {
      const items: string[] = [];
      for (const v of obj.values()) {
        items.push(stableSerialize(v, seen));
      }
      items.sort();
      return `Set{${items.join(",")}}`;
    }

    if (obj instanceof Date) {
      const ms = obj.getTime();
      return Number.isFinite(ms) ? `Date(${ms})` : "Date(Invalid)";
    }

    const keys = Object.keys(obj).sort();
    const record = obj as Record<string, unknown>;
    let out = "{";
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!;
      if (i > 0) out += ",";
      out += `${JSON.stringify(k)}:${stableSerialize(record[k], seen)}`;
    }
    return `${out}}`;
  } finally {
    seen.delete(obj);
  }
}

/**
 * Deterministic 32-bit FNV-1a hash with avalanche finalizer mixer.
 * Always returns an 8-character lowercase hexadecimal string.
 * Zero TextEncoder, zero Math.random, zero Date.now.
 */
export function hashSpec(value: unknown): string {
  const serialized =
    typeof value === "string" ? value : stableSerialize(value, new WeakSet());
  const bytes = encodeUtf8(serialized);

  // FNV-1a 32-bit offset basis
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 0x01000193);
  }

  // Murmur3-style 32-bit finalizer for strong bit dispersion
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;

  return (h >>> 0).toString(16).padStart(8, "0");
}
