import { describe, expect, it } from "vitest";
import {
  computeNiceScale,
  detectTimeColumn,
  encodeUtf8,
  escapeAttr,
  fmtCoord,
  formatDelta,
  formatTimeTick,
  formatValue,
  hashSpec,
  histogramKde,
  isSafeHexColor,
  isSafeInternalFragment,
  linearRegression,
  linearScale,
  measureText,
  niceCeil,
  niceFloor,
  normalizeZero,
  parseBooleanFlag,
  parseIsoTime,
  parseStrictNumber,
  quantile,
  sanitizeXmlText,
  splitGraphemes,
  truncateText,
  visualTextLength,
  wrapText,
} from "../src/utils/index.js";

describe("escape", () => {
  it("strips disallowed C0 controls, XML non-characters, and escapes entities", () => {
    const raw = "A\u0000B\u0007C\tD\nE\rF\u000BG\uFFFEH\uFFFFI<script>&\"'";
    expect(sanitizeXmlText(raw)).toBe(
      "ABC\tD\nE\rFGHI&lt;script&gt;&amp;&quot;&apos;",
    );
    expect(escapeAttr('<img src="x" onerror=\'1\'>')).toBe(
      "&lt;img src=&quot;x&quot; onerror=&apos;1&apos;&gt;",
    );
  });

  it("replaces lone UTF-16 surrogates with U+FFFD while preserving valid pairs", () => {
    const loneHigh = `a${String.fromCharCode(0xd83d)}b`;
    const loneLow = `c${String.fromCharCode(0xde00)}d`;
    const validPair = "🚀";
    expect(sanitizeXmlText(loneHigh)).toBe("a\uFFFDb");
    expect(sanitizeXmlText(loneLow)).toBe("c\uFFFDd");
    expect(sanitizeXmlText(validPair)).toBe("🚀");
  });

  it("validates strict hex colors and internal fragment IDs", () => {
    expect(isSafeHexColor("#abc")).toBe(true);
    expect(isSafeHexColor("#1A2b3C")).toBe(true);
    expect(isSafeHexColor("#12345")).toBe(false);
    expect(isSafeHexColor("red")).toBe(false);
    expect(isSafeHexColor("url(#x)")).toBe(false);

    expect(isSafeInternalFragment("#pp-a1b2c3d4-arc-0")).toBe(true);
    expect(isSafeInternalFragment("#other-id")).toBe(false);
    expect(isSafeInternalFragment("https://evil.example/#pp-1")).toBe(false);
    expect(isSafeInternalFragment("#pp-bad\"onclick=x")).toBe(false);
  });
});

describe("hash", () => {
  it("produces deterministic 8-char hex hashes independent of key order and -0", () => {
    const h1 = hashSpec({ b: 2, a: -0, c: "中文🚀" });
    const h2 = hashSpec({ a: 0, c: "中文🚀", b: 2 });
    const h3 = hashSpec({ a: 1, c: "中文🚀", b: 2 });
    expect(h1).toMatch(/^[0-9a-f]{8}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("encodes UTF-8 properly without TextEncoder (including surrogate pairs and lone surrogates)", () => {
    expect(encodeUtf8("A")).toEqual([0x41]);
    expect(encodeUtf8("中")).toEqual([0xe4, 0xb8, 0xad]);
    expect(encodeUtf8("🚀")).toEqual([0xf0, 0x9f, 0x9a, 0x80]);
    expect(encodeUtf8(String.fromCharCode(0xd800))).toEqual([0xef, 0xbf, 0xbd]);
  });
});

describe("time (pure UTC)", () => {
  it("parses strict ISO-8601 forms and normalizes RFC 3339 offsets to UTC", () => {
    const y = parseIsoTime("2026");
    expect(y?.granularity).toBe("year");
    expect(y?.ms).toBe(Date.UTC(2026, 0, 1));

    const q = parseIsoTime("2026-Q2");
    expect(q?.granularity).toBe("quarter");
    expect(formatTimeTick(q!.ms, q!.granularity)).toBe("Q2 2026");

    const m = parseIsoTime("2026-03");
    expect(m?.granularity).toBe("month");
    expect(formatTimeTick(m!.ms, m!.granularity)).toBe("Mar 2026");

    const d = parseIsoTime("2026-03-14");
    expect(d?.granularity).toBe("day");
    expect(formatTimeTick(d!.ms, d!.granularity)).toBe("Mar 14");

    const z = parseIsoTime("2026-03-14T14:30:00Z");
    const plus8 = parseIsoTime("2026-03-14T22:30:00+08:00");
    expect(z?.ms).toBe(plus8?.ms);
    expect(formatTimeTick(plus8!.ms, "datetime")).toBe("14:30 UTC");
  });

  it("rejects ambiguous local date strings and impossible dates", () => {
    expect(parseIsoTime("03/04/2025")).toBeNull();
    expect(parseIsoTime("2025-03-01 00:00:00")).toBeNull();
    expect(parseIsoTime("2025-02-30")).toBeNull();
    expect(parseIsoTime("Mar 2025")).toBeNull();
    expect(parseIsoTime("2025-Q5")).toBeNull();
    expect(detectTimeColumn(["2024-01", "2024-02", "2024-03"]).isTime).toBe(true);
    expect(detectTimeColumn(["2024-01", "03/04/2025"]).isTime).toBe(false);
  });
});

describe("number-format", () => {
  it("normalizes -0 and formats coordinates cleanly", () => {
    expect(Object.is(normalizeZero(-0), 0)).toBe(true);
    expect(fmtCoord(-0)).toBe("0");
    expect(fmtCoord(12.3)).toBe("12.3");
    expect(fmtCoord(12.004)).toBe("12");
    expect(fmtCoord(12.345)).toBe("12.35");
  });

  it("strictly validates numbers and boolean flags", () => {
    expect(parseStrictNumber(42)).toBe(42);
    expect(parseStrictNumber(" -3.5e2 ")).toBe(-350);
    expect(parseStrictNumber(-0)).toBe(0);
    expect(Object.is(parseStrictNumber("-0"), 0)).toBe(true);

    expect(parseStrictNumber(true)).toBeNull();
    expect(parseStrictNumber(false)).toBeNull();
    expect(parseStrictNumber("")).toBeNull();
    expect(parseStrictNumber("   ")).toBeNull();
    expect(parseStrictNumber(Number.NaN)).toBeNull();
    expect(parseStrictNumber(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseStrictNumber("12px")).toBeNull();
    expect(parseStrictNumber("0x10")).toBeNull();

    expect(parseBooleanFlag(true)).toBe(true);
    expect(parseBooleanFlag(false)).toBe(false);
    expect(parseBooleanFlag(1)).toBe(true);
    expect(parseBooleanFlag(0)).toBe(false);
    expect(parseBooleanFlag("true")).toBe(true);
    expect(parseBooleanFlag("false")).toBe(false);
    expect(parseBooleanFlag("1")).toBe(true);
    expect(parseBooleanFlag("0")).toBe(false);
    expect(parseBooleanFlag("yes")).toBeNull();
    expect(parseBooleanFlag(2)).toBeNull();
    expect(parseBooleanFlag("")).toBeNull();
  });

  it("formats all supported AxisFormat variants deterministically", () => {
    expect(formatValue(1234567, "compact")).toBe("1.2M");
    expect(formatValue(42.5, "percent")).toBe("42.5%");
    expect(formatValue(1250, "currency-usd")).toBe("$1,250");
    expect(formatValue(99.5, "currency-eur")).toBe("€99.50");
    expect(formatValue(8800, "currency-cny")).toBe("¥8,800");
    expect(formatValue(12.3, "ms")).toBe("12ms");
    expect(formatValue(3.456, "seconds")).toBe("3.46s");
    expect(formatValue(2048, "bytes")).toBe("2 KB");
    expect(formatValue(1234.6, "integer")).toBe("1,235");
    expect(formatValue(-42, "number", { unicodeMinus: true })).toBe("\u221242");
    expect(formatDelta(4.2, { format: "percent" })).toBe("+4.2pp");
    expect(formatDelta(-12, { format: "number", unicodeMinus: true })).toBe(
      "\u221212",
    );
  });
});

describe("nice-scale", () => {
  it("handles constant domains safely (zero, positive, negative)", () => {
    const sZero = computeNiceScale(0, 0, { includeZero: true });
    expect(sZero.min).toBe(0);
    expect(sZero.max).toBeGreaterThan(0);
    expect(sZero.ticks.length).toBeGreaterThanOrEqual(2);

    const sPos = computeNiceScale(50, 50, { includeZero: true });
    expect(sPos.min).toBe(0);
    expect(sPos.max).toBeGreaterThanOrEqual(50);

    const sNeg = computeNiceScale(-40, -40, { includeZero: true });
    expect(sNeg.max).toBe(0);
    expect(sNeg.min).toBeLessThanOrEqual(-40);

    expect(niceCeil(12)).toBe(20);
    expect(niceFloor(-12)).toBe(-20);
    expect(linearScale(5, 5, 10, 90)(5)).toBe(50);
  });
});

describe("text-metrics", () => {
  it("estimates proportional widths with 1.08x margin and fontKind differences", () => {
    const wSans = measureText("Hello", 12, { fontKind: "sans" });
    const wRaw = measureText("Hello", 12, {
      fontKind: "sans",
      includeSafetyMargin: false,
    });
    expect(wSans).toBeCloseTo(wRaw * 1.08, 4);
    expect(measureText("中文", 12)).toBeGreaterThan(measureText("ab", 12));
    expect(measureText("iiii", 12, { fontKind: "mono" })).toBeCloseTo(
      measureText("WWWW", 12, { fontKind: "mono" }),
      4,
    );
    expect(visualTextLength("延迟骤降")).toBe(8);
  });

  it("never splits surrogate pairs or ZWJ emoji when truncating or wrapping", () => {
    const zwj = "👨‍👩‍👧‍👦";
    const clusters = splitGraphemes(`A${zwj}B🚀`);
    expect(clusters).toEqual(["A", zwj, "B", "🚀"]);

    const truncated = truncateText(`Hello ${zwj} 🚀 World`, 60, 12);
    expect(truncated.truncated).toBe(true);
    // Ensure no unpaired UTF-16 surrogates remain
    for (let i = 0; i < truncated.text.length; i++) {
      const code = truncated.text.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = truncated.text.charCodeAt(i + 1);
        expect(next).toBeGreaterThanOrEqual(0xdc00);
        expect(next).toBeLessThanOrEqual(0xdfff);
        i++;
      } else {
        expect(code < 0xdc00 || code > 0xdfff).toBe(true);
      }
    }
  });

  it("applies CJK kinsoku so closing punctuation does not start a new line", () => {
    const wrapped = wrapText("这是一段用于测试禁则处理的中文句子，确保逗号不会出现在行首。", 120, 12);
    expect(wrapped.lines.length).toBeGreaterThan(1);
    for (let i = 1; i < wrapped.lines.length; i++) {
      expect(/^[，。、！？：；）》」』】]/.test(wrapped.lines[i]!)).toBe(false);
    }
  });
});

describe("stats", () => {
  it("guards OLS regression and computes exact linear fit", () => {
    expect(linearRegression([1], [2])).toBeNull();
    expect(linearRegression([3, 3, 3], [1, 2, 3])).toBeNull();
    const fit = linearRegression([1, 2, 3, 4], [3, 5, 7, 9]);
    expect(fit).not.toBeNull();
    expect(fit!.slope).toBeCloseTo(2, 6);
    expect(fit!.intercept).toBeCloseTo(1, 6);
    expect(fit!.r2).toBeCloseTo(1, 6);
  });

  it("computes quantiles and handles degenerate KDE cases cleanly", () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(quantile([10, 20, 30, 40], 0.95)).toBeCloseTo(38.5, 5);

    const impulse = histogramKde([50]);
    expect(impulse.isImpulse).toBe(true);
    expect(impulse.maxDensity).toBeGreaterThan(0);

    const constant = histogramKde([10, 10, 10, 10]);
    expect(constant.maxDensity).toBeGreaterThan(0);
    expect(constant.min).toBeLessThan(10);
    expect(constant.max).toBeGreaterThan(10);
  });

  it("runs 256-bin KDE over 10,000 rows in under 50ms", () => {
    const vals: number[] = new Array<number>(10_000);
    let seed = 123456789;
    for (let i = 0; i < 10_000; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      vals[i] = (seed / 0xffffffff) * 100;
    }
    const t0 = performance.now();
    const kde = histogramKde(vals);
    const elapsed = performance.now() - t0;

    expect(kde.grid.length).toBe(96);
    expect(kde.density.length).toBe(96);
    expect(kde.maxDensity).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(50);
  });
});
