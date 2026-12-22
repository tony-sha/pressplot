import {
  PressPlotError,
  type ChartSpec,
  type LocaleOption,
  type ReportLocale,
  type ReportSpec,
} from "../types/index.js";

export const LOCALE_OPTIONS = ["auto", "en", "zh-CN", "zh"] as const;

const FENCED_CODE_BLOCK_RE = /```[\s\S]*?```/g;
const INLINE_CODE_RE = /`[^`\n]*`/g;
const MARKDOWN_LINK_URL_RE = /\]\([^)]*\)/g;
const RAW_URL_RE = /https?:\/\/\S+/gi;
const YAML_KEY_PREFIX_RE = /^[ \t]*[a-zA-Z0-9_-]+:/gm;

const CJK_HAN_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/g;
const LATIN_LETTER_RE = /[A-Za-z]/g;

const SOURCE_PREFIX_RE = /^(?:source\s*[:：]|来源\s*[:：])/i;
const NOTE_PREFIX_RE = /^(?:note\s*[:：]|注\s*[:：])/i;

export type NormalizedLocaleOption = "auto" | ReportLocale;

/**
 * Normalizes a locale tag case-insensitively.
 *
 * Accepted inputs:
 * - `"auto"` -> `"auto"`
 * - `"en"`, `"en-US"`, `"en-GB"` -> `"en"`
 * - `"zh"`, `"zh-CN"`, `"zh-Hans"`, `"zh-TW"`, `"zh-HK"` -> `"zh-CN"`
 *
 * Note: Traditional Chinese tags (`zh-TW`, `zh-HK`) map to Simplified `zh-CN`
 * chrome in v0.2.x. Returns `undefined` for unsupported or non-string values.
 */
export function normalizeLocaleOption(raw: unknown): NormalizedLocaleOption | undefined {
  if (typeof raw !== "string") return undefined;
  const norm = raw.trim().toLowerCase();
  if (norm === "auto") return "auto";
  if (norm === "en" || norm === "en-us" || norm === "en-gb") return "en";
  if (
    norm === "zh" ||
    norm === "zh-cn" ||
    norm === "zh-hans" ||
    norm === "zh-tw" ||
    norm === "zh-hk"
  ) {
    return "zh-CN";
  }
  return undefined;
}

/**
 * Validates an explicit locale option, throwing `PressPlotError("VALIDATION_ERROR")`
 * when a non-undefined value is invalid.
 */
export function parseLocaleOptionOrThrow(
  raw: unknown,
  field = "lang",
): NormalizedLocaleOption | undefined {
  if (raw === undefined) return undefined;
  const normalized = normalizeLocaleOption(raw);
  if (normalized === undefined) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Invalid ${field} "${String(raw)}". Expected one of: auto, en, zh-CN, zh (also accepts en-US, en-GB, zh-Hans, zh-TW, zh-HK; zh-TW/zh-HK map to zh-CN).`,
      { field },
    );
  }
  return normalized;
}

/**
 * Strips fenced code blocks, inline backticks, Markdown link URLs, raw URLs,
 * and YAML frontmatter keys before language detection so technical markup does
 * not skew CJK/Latin character ratios.
 */
function stripNonProse(text: string): string {
  return text
    .replace(FENCED_CODE_BLOCK_RE, " ")
    .replace(INLINE_CODE_RE, " ")
    .replace(MARKDOWN_LINK_URL_RE, "]")
    .replace(RAW_URL_RE, " ")
    .replace(YAML_KEY_PREFIX_RE, " ");
}

/**
 * Pure, browser-safe locale detector (zero `process.env`, zero `Intl`).
 *
 * Returns `"zh-CN"` iff:
 * `(cjkChars >= 4 && ratio >= 0.15) || (cjkChars >= 12 && ratio >= 0.08)`
 * where `ratio = cjkChars / Math.max(1, cjkChars + latinLetters)`.
 * Otherwise returns `"en"`.
 */
export function detectLocaleFromTexts(
  texts: readonly (string | undefined | null)[],
): ReportLocale {
  let cjkChars = 0;
  let latinLetters = 0;

  for (let i = 0; i < texts.length; i++) {
    const raw = texts[i];
    if (typeof raw !== "string" || raw.length === 0) continue;
    const cleaned = stripNonProse(raw);
    const cjkMatches = cleaned.match(CJK_HAN_RE);
    if (cjkMatches) cjkChars += cjkMatches.length;
    const latinMatches = cleaned.match(LATIN_LETTER_RE);
    if (latinMatches) latinLetters += latinMatches.length;
  }

  const ratio = cjkChars / Math.max(1, cjkChars + latinLetters);
  if ((cjkChars >= 4 && ratio >= 0.15) || (cjkChars >= 12 && ratio >= 0.08)) {
    return "zh-CN";
  }
  return "en";
}

function collectChartHumanTexts(spec: Partial<ChartSpec>): (string | undefined)[] {
  const texts: (string | undefined)[] = [
    spec.title,
    spec.subtitle,
    spec.kicker,
    spec.source,
    spec.note,
    spec.caption,
    spec.xAxis?.label,
    spec.yAxis?.label,
    spec.totalLabel,
    spec.otherLabel,
  ];
  if (spec.seriesLabels && typeof spec.seriesLabels === "object") {
    for (const value of Object.values(spec.seriesLabels)) {
      if (typeof value === "string") texts.push(value);
    }
  }
  if (Array.isArray(spec.annotations)) {
    for (const ann of spec.annotations) {
      if (ann && typeof ann === "object") {
        texts.push(ann.text, ann.subtext);
      }
    }
  }
  return texts;
}

/**
 * Resolves the effective locale for a single chart:
 * `explicitLang` > `spec.lang` > `detectLocaleFromTexts(human fields)` > `"en"`.
 */
export function resolveChartLocale(
  spec: Partial<ChartSpec>,
  explicitLang?: LocaleOption | string,
): ReportLocale {
  const explicitNorm = parseLocaleOptionOrThrow(explicitLang, "lang");
  if (explicitNorm === "en" || explicitNorm === "zh-CN") {
    return explicitNorm;
  }
  if (explicitNorm !== "auto") {
    const specNorm = parseLocaleOptionOrThrow(spec.lang, "lang");
    if (specNorm === "en" || specNorm === "zh-CN") {
      return specNorm;
    }
  }
  return detectLocaleFromTexts(collectChartHumanTexts(spec));
}

/**
 * Resolves the effective locale for a multi-chart report:
 * `spec.lang` > `detectLocaleFromTexts(all report human fields)` > `"en"`.
 */
export function resolveReportLocale(spec: ReportSpec): ReportLocale {
  const explicitNorm = parseLocaleOptionOrThrow(spec.lang, "lang");
  if (explicitNorm === "en" || explicitNorm === "zh-CN") {
    return explicitNorm;
  }

  const texts: (string | undefined)[] = [
    spec.title,
    spec.subtitle,
    spec.kicker,
    spec.footer?.source,
    spec.footer?.note,
  ];

  if (Array.isArray(spec.meta)) {
    for (const m of spec.meta) {
      if (m && typeof m === "object") {
        texts.push(m.label, m.value);
      }
    }
  }

  if (Array.isArray(spec.kpis)) {
    for (const k of spec.kpis) {
      if (k && typeof k === "object") {
        texts.push(k.label, k.note);
      }
    }
  }

  if (Array.isArray(spec.sections)) {
    for (const sec of spec.sections) {
      if (!sec || typeof sec !== "object") continue;
      texts.push(sec.title, sec.kicker, sec.summary, sec.callout?.title, sec.callout?.body);
      if (Array.isArray(sec.charts)) {
        for (const ch of sec.charts) {
          if (!ch || typeof ch !== "object") continue;
          texts.push(ch.title, ch.subtitle, ch.kicker, ch.source, ch.note, ch.caption);
        }
      }
    }
  }

  return detectLocaleFromTexts(texts);
}

/** Formats a source line with a localized prefix, avoiding double prefixes. */
export function formatSourceText(source: string, locale: ReportLocale): string {
  const trimmed = source.trimStart();
  if (SOURCE_PREFIX_RE.test(trimmed)) return source;
  return locale === "zh-CN" ? `来源：${source}` : `Source: ${source}`;
}

/** Formats a note line with a localized prefix, avoiding double prefixes. */
export function formatNoteText(note: string, locale: ReportLocale): string {
  const trimmed = note.trimStart();
  if (NOTE_PREFIX_RE.test(trimmed)) return note;
  return locale === "zh-CN" ? `注：${note}` : `Note: ${note}`;
}

export interface PressPlotLabels {
  expandAll: string;
  tabsView: string;
  printPdf: string;
  downloadSvg: string;
  sectionsAria: string;
  themeAria: string;
  keyMetricsAria: string;
  platePrefix: string;
  plateFallbackPrefix: string;
  lightCanvas: string;
  darkCanvas: string;
  compare: string;
  themeSelectAria: string;
  sourcePrefix: string;
  notePrefix: string;
  total: string;
  other: string;
  footerStats(chartCount: number, averageScore: number): string;
  lintScore(score: number): string;
}

const EN_LABELS: PressPlotLabels = {
  expandAll: "All Plates",
  tabsView: "Tabs View",
  printPdf: "Print / PDF",
  downloadSvg: "Download SVG",
  sectionsAria: "Report sections",
  themeAria: "Theme switcher",
  keyMetricsAria: "Key metrics",
  platePrefix: "PLATE",
  plateFallbackPrefix: "Plate",
  lightCanvas: "Light Canvas",
  darkCanvas: "Dark Canvas",
  compare: "Compare",
  themeSelectAria: "Theme",
  sourcePrefix: "Source: ",
  notePrefix: "Note: ",
  total: "Total",
  other: "Other",
  footerStats: (chartCount, averageScore) =>
    `${chartCount} ${chartCount === 1 ? "plate" : "plates"} · avg lint ${averageScore}/100`,
  lintScore: (score) => `Lint score: ${score}/100`,
};

const ZH_CN_LABELS: PressPlotLabels = {
  expandAll: "全部图版",
  tabsView: "分栏视图",
  printPdf: "打印 / PDF",
  downloadSvg: "下载 SVG",
  sectionsAria: "报告章节",
  themeAria: "主题切换",
  keyMetricsAria: "核心指标",
  platePrefix: "图版",
  plateFallbackPrefix: "图版",
  lightCanvas: "浅色画布",
  darkCanvas: "深色画布",
  compare: "对照",
  themeSelectAria: "主题",
  sourcePrefix: "来源：",
  notePrefix: "注：",
  total: "合计",
  other: "其他",
  footerStats: (chartCount, averageScore) =>
    `${chartCount} 张图版 · 排版均分 ${averageScore}/100`,
  lintScore: (score) => `排版分：${score}/100`,
};

export function getPressPlotLabels(locale: ReportLocale): PressPlotLabels {
  return locale === "zh-CN" ? ZH_CN_LABELS : EN_LABELS;
}
