import {
  CONCRETE_THEME_IDS,
  PressPlotError,
  REPORT_MAX_CHARTS,
  REPORT_MAX_KPIS,
  REPORT_MAX_META_ITEMS,
  REPORT_MAX_SECTIONS,
  REPORT_MAX_SPEC_BYTES,
  type ConcreteThemeId,
  type ReportChartLintEntry,
  type ReportLayoutMode,
  type ReportLintSummary,
  type ReportResult,
  type ReportSectionSpec,
  type ReportSpec,
  type ReportThemeSwitchMode,
  type ThemeTokens,
} from "../types/index.js";
import { getTheme, resolveTheme } from "../themes/index.js";
import { isCjkOrFullwidth } from "../utils/text-metrics.js";
import {
  STRICT_HTML_CSP,
  buildSafeFilename,
  buildSharedSvgInteractionScript,
  escapeHtml,
  safeJsonForScript,
  sanitizeSvgForEmbed,
  utf8ByteLength,
} from "./html-shared.js";
import { renderChart } from "./index.js";

const VALID_SECTION_ID = /^[a-zA-Z0-9_-]+$/;
const VALID_THEME_SWITCH_MODES: ReadonlySet<string> = new Set([
  "pair",
  "none",
  "all",
]);
const VALID_LAYOUT_MODES: ReadonlySet<string> = new Set(["tabs", "scroll"]);

interface ResolvedSection {
  id: string;
  spec: ReportSectionSpec;
  index: number;
}

interface RenderedPlateVariant {
  themeId: ConcreteThemeId;
  svg: string;
  idPrefix: string;
}

interface RenderedPlate {
  globalIndex: number;
  plateCode: string;
  title: string;
  downloadFilename: string;
  variants: RenderedPlateVariant[];
}

interface RenderedSection {
  id: string;
  index: number;
  spec: ReportSectionSpec;
  plates: RenderedPlate[];
}

function hasCjkText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i);
    if (cp === undefined) continue;
    if (cp > 0xffff) i++;
    if (isCjkOrFullwidth(cp)) return true;
  }
  return false;
}

function padTwo(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validateAndSerializeReportSpec(spec: ReportSpec): void {
  if (!isPlainObject(spec)) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "ReportSpec must be a non-null object.",
      { field: "spec" },
    );
  }

  let serialized: string;
  try {
    const raw = JSON.stringify(spec);
    if (typeof raw !== "string") {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        "ReportSpec could not be serialized to JSON.",
        { field: "spec" },
      );
    }
    serialized = raw;
  } catch (err) {
    if (err instanceof PressPlotError) throw err;
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "ReportSpec must be JSON-serializable (no circular references or BigInts).",
      { field: "spec", cause: err },
    );
  }

  const specBytes = utf8ByteLength(serialized);
  if (specBytes > REPORT_MAX_SPEC_BYTES) {
    throw new PressPlotError(
      "PAYLOAD_TOO_LARGE",
      `ReportSpec exceeds maximum allowed size of ${REPORT_MAX_SPEC_BYTES} bytes (got ${specBytes} bytes).`,
      { field: "spec", details: { bytes: specBytes, maxBytes: REPORT_MAX_SPEC_BYTES } },
    );
  }

  if (typeof spec.title !== "string" || spec.title.trim().length === 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "ReportSpec requires a non-empty title.",
      { field: "title" },
    );
  }

  const themeSwitch = spec.themeSwitch ?? "pair";
  if (typeof themeSwitch !== "string" || !VALID_THEME_SWITCH_MODES.has(themeSwitch)) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Invalid themeSwitch mode "${String(themeSwitch)}". Expected "pair", "none", or "all".`,
      { field: "themeSwitch" },
    );
  }

  const layout = spec.layout ?? "tabs";
  if (typeof layout !== "string" || !VALID_LAYOUT_MODES.has(layout)) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `Invalid layout mode "${String(layout)}". Expected "tabs" or "scroll".`,
      { field: "layout" },
    );
  }

  if (spec.kpis !== undefined) {
    if (!Array.isArray(spec.kpis)) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        "ReportSpec.kpis must be an array.",
        { field: "kpis" },
      );
    }
    if (spec.kpis.length > REPORT_MAX_KPIS) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `ReportSpec supports at most ${REPORT_MAX_KPIS} KPI items (got ${spec.kpis.length}).`,
        { field: "kpis", details: { count: spec.kpis.length, max: REPORT_MAX_KPIS } },
      );
    }
  }

  if (spec.meta !== undefined) {
    if (!Array.isArray(spec.meta)) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        "ReportSpec.meta must be an array.",
        { field: "meta" },
      );
    }
    if (spec.meta.length > REPORT_MAX_META_ITEMS) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `ReportSpec supports at most ${REPORT_MAX_META_ITEMS} metadata items (got ${spec.meta.length}).`,
        { field: "meta", details: { count: spec.meta.length, max: REPORT_MAX_META_ITEMS } },
      );
    }
  }

  if (!Array.isArray(spec.sections)) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "ReportSpec.sections must be a non-empty array.",
      { field: "sections" },
    );
  }

  if (spec.sections.length === 0) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      "ReportSpec requires at least 1 section.",
      { field: "sections" },
    );
  }

  if (spec.sections.length > REPORT_MAX_SECTIONS) {
    throw new PressPlotError(
      "VALIDATION_ERROR",
      `ReportSpec supports at most ${REPORT_MAX_SECTIONS} sections (got ${spec.sections.length}).`,
      { field: "sections", details: { count: spec.sections.length, max: REPORT_MAX_SECTIONS } },
    );
  }

  let totalCharts = 0;
  for (let si = 0; si < spec.sections.length; si++) {
    const sec = spec.sections[si];
    if (!isPlainObject(sec)) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Section ${si} must be a non-null object.`,
        { field: `sections[${si}]` },
      );
    }
    if (typeof sec.title !== "string" || sec.title.trim().length === 0) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Section ${si} requires a non-empty title.`,
        { field: `sections[${si}].title` },
      );
    }
    if (!Array.isArray(sec.charts) || sec.charts.length === 0) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `Section ${si} must contain at least 1 chart (empty charts array rejected).`,
        { field: `sections[${si}].charts` },
      );
    }
    totalCharts += sec.charts.length;
    if (totalCharts > REPORT_MAX_CHARTS) {
      throw new PressPlotError(
        "VALIDATION_ERROR",
        `ReportSpec supports at most ${REPORT_MAX_CHARTS} total charts across all sections.`,
        { field: "sections", details: { max: REPORT_MAX_CHARTS } },
      );
    }
  }
}

function resolveSections(sections: readonly ReportSectionSpec[]): ResolvedSection[] {
  const usedIds = new Set<string>();
  return sections.map((sec, index) => {
    const rawId = typeof sec.id === "string" ? sec.id.trim() : "";
    const baseId = VALID_SECTION_ID.test(rawId) ? rawId : `sec-${index}`;
    let candidate = baseId;
    let suffix = 2;
    while (usedIds.has(candidate)) {
      candidate = `${baseId}-${suffix}`;
      suffix++;
    }
    usedIds.add(candidate);
    return { id: candidate, spec: sec, index };
  });
}

function resolveVariantThemes(
  primary: ThemeTokens,
  mode: ReportThemeSwitchMode,
): ConcreteThemeId[] {
  if (mode === "none") {
    return [primary.id];
  }
  if (mode === "pair") {
    const pairId = primary.isDark ? primary.defaultLightPair : primary.defaultDarkPair;
    return pairId === primary.id ? [primary.id] : [primary.id, pairId];
  }
  // "all": primary first, then remaining 8 concrete art-directed systems
  const list: ConcreteThemeId[] = [primary.id];
  for (let i = 0; i < CONCRETE_THEME_IDS.length; i++) {
    const id = CONCRETE_THEME_IDS[i]!;
    if (id !== primary.id) {
      list.push(id);
    }
  }
  return list;
}

function buildThemeCssVars(theme: ThemeTokens): string {
  const tipBg = theme.ink;
  const tipFg = theme.paper;
  const colorScheme = theme.isDark ? "dark" : "light";
  const plateBg = theme.paper;
  const mastheadSealBg = theme.isDark ? theme.paper2 : theme.paper;
  return [
    `color-scheme: ${colorScheme};`,
    `--pp-paper: ${theme.paper};`,
    `--pp-paper2: ${theme.paper2};`,
    `--pp-plate-bg: ${plateBg};`,
    `--pp-seal-bg: ${mastheadSealBg};`,
    `--pp-ink: ${theme.ink};`,
    `--pp-secondary: ${theme.secondary};`,
    `--pp-muted: ${theme.muted};`,
    `--pp-rule: ${theme.rule};`,
    `--pp-rule-strong: ${theme.ruleStrong};`,
    `--pp-grid: ${theme.grid};`,
    `--pp-accent: ${theme.accent};`,
    `--pp-positive: ${theme.positive};`,
    `--pp-negative: ${theme.negative};`,
    `--pp-neutral: ${theme.neutral};`,
    `--pp-font-display: ${theme.fontDisplay};`,
    `--pp-font-body: ${theme.fontBody};`,
    `--pp-font-mono: ${theme.fontMono};`,
    `--pp-tip-bg: ${tipBg};`,
    `--pp-tip-fg: ${tipFg};`,
  ].join(" ");
}

function buildReportCss(
  primaryTheme: ThemeTokens,
  variantThemes: readonly ThemeTokens[],
): string {
  const themeBlocks = variantThemes
    .map(
      (t) =>
        `body[data-report-theme="${t.id}"] { ${buildThemeCssVars(t)} }`,
    )
    .join("\n");

  return `
:root { ${buildThemeCssVars(primaryTheme)} }
${themeBlocks}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background-color: var(--pp-paper);
  color: var(--pp-ink);
  font-family: var(--pp-font-body);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
/* Theme-native paper textures (pure CSS gradients, zero external requests) */
body[data-style-kind="blueprint"] {
  background-image:
    linear-gradient(to right, rgba(46, 100, 166, 0.22) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(46, 100, 166, 0.22) 1px, transparent 1px);
  background-size: 48px 48px;
}
body[data-style-kind="instrument"] {
  background-image: radial-gradient(rgba(90, 209, 255, 0.11) 1px, transparent 1px);
  background-size: 24px 24px;
}
body[data-style-kind="phosphor"] {
  background-image: repeating-linear-gradient(
    to bottom,
    rgba(27, 51, 36, 0.2) 0px,
    rgba(27, 51, 36, 0.2) 1px,
    transparent 1px,
    transparent 4px
  );
}
.pp-report-shell {
  max-width: 1180px;
  margin: 0 auto;
  padding: 28px 32px 56px;
}
body[data-style-kind="drafting"] .pp-report-shell {
  border-left: 1px solid var(--pp-rule-strong);
  border-right: 1px solid var(--pp-rule-strong);
  margin-top: 16px;
  margin-bottom: 16px;
}
body[data-style-kind="copperplate"] .pp-report-shell {
  border: 1px solid var(--pp-rule-strong);
  outline: 1px solid var(--pp-rule);
  outline-offset: -6px;
  margin-top: 16px;
  margin-bottom: 16px;
}

/* Publication Masthead */
.pp-masthead {
  position: relative;
  padding-top: 16px;
  padding-bottom: 18px;
  margin-bottom: 20px;
  border-top: 1px solid var(--pp-rule-strong);
  border-bottom: 1px solid var(--pp-rule-strong);
}
body[data-style-kind="editorial"] .pp-masthead::before {
  content: "";
  position: absolute;
  top: -1px;
  left: 0;
  width: 64px;
  height: 5px;
  background: var(--pp-accent);
}
body[data-style-kind="woodblock"] .pp-masthead {
  border-top: 3px double var(--pp-rule-strong);
}
body[data-style-kind="monograph"] .pp-masthead {
  border-top: 1px solid var(--pp-accent);
  border-bottom: 1px solid var(--pp-accent);
}
body[data-style-kind="risograph"] .pp-masthead {
  border-top: 5px solid var(--pp-ink);
}
body[data-style-kind="blueprint"] .pp-masthead {
  border-top: 3px double var(--pp-rule-strong);
}
.pp-masthead-top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.pp-masthead-copy {
  flex: 1 1 520px;
  min-width: 0;
}
.pp-masthead-kicker {
  margin: 0 0 8px;
  font-family: var(--pp-font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--pp-accent);
}
body[data-style-kind="monograph"] .pp-masthead-kicker {
  letter-spacing: 0.22em;
}
.pp-masthead-title {
  margin: 0;
  font-family: var(--pp-font-display);
  font-size: clamp(26px, 3.6vw, 40px);
  font-weight: 700;
  line-height: 1.16;
  letter-spacing: -0.015em;
  color: var(--pp-ink);
}
body[data-style-kind="drafting"] .pp-masthead-title,
body[data-style-kind="blueprint"] .pp-masthead-title,
body[data-style-kind="phosphor"] .pp-masthead-title {
  letter-spacing: -0.02em;
  font-size: clamp(22px, 3vw, 32px);
}
.pp-masthead-subtitle {
  margin: 10px 0 0;
  max-width: 68ch;
  font-size: 15px;
  line-height: 1.48;
  color: var(--pp-secondary);
}
body[data-style-kind="copperplate"] .pp-masthead-subtitle {
  font-family: var(--pp-font-display);
  font-style: italic;
}
.pp-masthead-aside {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  flex: 0 0 auto;
}
.pp-masthead-seal {
  display: inline-block;
  padding: 3px 8px;
  font-family: var(--pp-font-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
  border: 1.5px solid var(--pp-accent);
  color: var(--pp-accent);
  background: var(--pp-seal-bg);
}
body[data-style-kind="risograph"] .pp-masthead-seal {
  background: var(--pp-ink);
  color: var(--pp-paper);
  border-color: var(--pp-ink);
}
body[data-style-kind="phosphor"] .pp-masthead-seal {
  border-color: var(--pp-positive);
  color: var(--pp-positive);
}
.pp-theme-switch {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
}
.pp-theme-btn {
  appearance: none;
  background: transparent;
  color: var(--pp-secondary);
  border: 1px solid var(--pp-rule);
  padding: 4px 9px;
  font-family: var(--pp-font-mono);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  cursor: pointer;
  transition: border-color 120ms ease, color 120ms ease, background-color 120ms ease;
}
.pp-theme-btn:hover {
  border-color: var(--pp-ink);
  color: var(--pp-ink);
}
.pp-theme-btn[aria-pressed="true"] {
  background: var(--pp-ink);
  border-color: var(--pp-ink);
  color: var(--pp-paper);
}
.pp-theme-btn:focus-visible,
.pp-tab-btn:focus-visible,
.pp-action-btn:focus-visible,
.pp-plate-download:focus-visible {
  outline: 2px solid var(--pp-accent);
  outline-offset: 2px;
}

/* Hairline Metadata Strip */
.pp-meta-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 28px;
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--pp-rule);
  font-size: 12px;
}
.pp-meta-item {
  display: inline-flex;
  align-items: baseline;
  gap: 7px;
}
.pp-meta-label {
  font-family: var(--pp-font-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--pp-muted);
}
.pp-meta-value {
  color: var(--pp-ink);
  font-weight: 500;
}

/* Borderless Hairline Editorial KPI Strip */
.pp-kpi-strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  border-top: 1px solid var(--pp-rule);
  border-bottom: 1px solid var(--pp-rule-strong);
  margin-bottom: 24px;
  padding: 2px 0;
}
.pp-kpi-item {
  padding: 14px 18px;
  border-left: 1px solid var(--pp-rule);
  min-width: 0;
}
.pp-kpi-item:first-child {
  border-left: none;
  padding-left: 0;
}
.pp-kpi-label {
  font-family: var(--pp-font-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--pp-muted);
  margin-bottom: 6px;
}
.pp-kpi-value-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
}
.pp-kpi-value {
  font-family: var(--pp-font-display);
  font-size: clamp(22px, 2.4vw, 30px);
  font-weight: 700;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  color: var(--pp-ink);
}
.pp-kpi-delta {
  font-family: var(--pp-font-mono);
  font-size: 11.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--pp-neutral);
}
.pp-kpi-delta[data-trend="positive"] { color: var(--pp-positive); }
.pp-kpi-delta[data-trend="negative"] { color: var(--pp-negative); }
.pp-kpi-note {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--pp-muted);
  line-height: 1.35;
}

/* Magazine Underline Tab Bar & Actions */
.pp-nav-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--pp-rule);
  margin-bottom: 28px;
}
.pp-report-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 24px;
  margin-bottom: -1px;
}
.pp-tab-btn {
  appearance: none;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 10px 2px 11px;
  font-family: var(--pp-font-body);
  font-size: 13.5px;
  font-weight: 600;
  color: var(--pp-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: baseline;
  gap: 7px;
  transition: color 120ms ease, border-color 120ms ease;
}
.pp-tab-num {
  font-family: var(--pp-font-mono);
  font-size: 10.5px;
  color: var(--pp-muted);
  font-variant-numeric: tabular-nums;
}
.pp-tab-btn:hover {
  color: var(--pp-ink);
}
.pp-tab-btn[aria-selected="true"] {
  color: var(--pp-ink);
  border-bottom-color: var(--pp-accent);
}
.pp-tab-btn[aria-selected="true"] .pp-tab-num {
  color: var(--pp-accent);
}
.pp-report-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 8px;
}
.pp-action-btn {
  appearance: none;
  background: transparent;
  color: var(--pp-secondary);
  border: 1px solid var(--pp-rule);
  padding: 4px 10px;
  font-family: var(--pp-font-mono);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  cursor: pointer;
}
.pp-action-btn:hover {
  border-color: var(--pp-ink);
  color: var(--pp-ink);
}
.pp-action-btn[aria-pressed="true"] {
  background: var(--pp-accent);
  border-color: var(--pp-accent);
  color: var(--pp-paper);
}

/* Report Sections */
.pp-report-section {
  padding-bottom: 36px;
  margin-bottom: 36px;
  border-bottom: 1px solid var(--pp-rule);
}
.pp-report-section:last-child {
  border-bottom: none;
  margin-bottom: 16px;
}
.pp-report-section[hidden] {
  display: none;
}
.pp-section-header {
  margin-bottom: 18px;
}
.pp-section-kicker {
  margin: 0 0 4px;
  font-family: var(--pp-font-mono);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--pp-accent);
}
.pp-section-title {
  margin: 0;
  font-family: var(--pp-font-display);
  font-size: clamp(20px, 2.3vw, 26px);
  font-weight: 700;
  line-height: 1.24;
  color: var(--pp-ink);
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.pp-section-num {
  font-family: var(--pp-font-mono);
  font-size: 12px;
  font-weight: 700;
  color: var(--pp-accent);
  font-variant-numeric: tabular-nums;
}
.pp-section-summary {
  margin: 8px 0 0;
  max-width: 72ch;
  font-size: 14px;
  line-height: 1.55;
  color: var(--pp-secondary);
}

/* Plate Grid & Borderless Hairline Plates */
.pp-plate-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 24px;
}
.pp-plate-grid[data-columns="2"] {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.pp-plate {
  min-width: 0;
  padding-top: 10px;
  border-top: 1px solid var(--pp-rule);
}
.pp-plate-bar {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.pp-plate-caption {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  font-size: 12.5px;
  color: var(--pp-secondary);
}
.pp-plate-code {
  font-family: var(--pp-font-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: var(--pp-accent);
  white-space: nowrap;
}
.pp-plate-title {
  font-weight: 600;
  color: var(--pp-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pp-plate-download {
  appearance: none;
  flex: 0 0 auto;
  background: transparent;
  color: var(--pp-muted);
  border: 1px solid var(--pp-rule);
  padding: 2px 8px;
  font-family: var(--pp-font-mono);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  cursor: pointer;
}
.pp-plate-download:hover {
  color: var(--pp-ink);
  border-color: var(--pp-ink);
}
.pp-plate-stage {
  position: relative;
  background: var(--pp-plate-bg);
  border: 1px solid var(--pp-rule);
  overflow: hidden;
}
.pp-plate-variant[hidden] {
  display: none;
}
.pp-plate-variant svg {
  display: block;
  width: 100%;
  height: auto;
  max-width: 100%;
}
.pp-plate-stage svg [data-interactive]:not([data-interactive=""]) {
  cursor: crosshair;
  transition: opacity 120ms ease;
}
.pp-plate-stage.pp-focusing svg [data-interactive]:not([data-interactive=""]).pp-dim {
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

/* Editorial Callout */
.pp-callout {
  margin-top: 22px;
  padding: 14px 18px;
  border-left: 3px solid var(--pp-accent);
  background: var(--pp-paper2);
  max-width: 78ch;
}
.pp-callout[data-emphasis="muted"] {
  border-left-color: var(--pp-muted);
}
.pp-callout[data-emphasis="alert"] {
  border-left-color: var(--pp-negative);
}
.pp-callout-title {
  margin: 0 0 4px;
  font-family: var(--pp-font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--pp-ink);
}
.pp-callout-body {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.52;
  color: var(--pp-secondary);
}

/* Shared Zero-innerHTML Tooltip */
.pp-tooltip {
  position: fixed;
  z-index: 9999;
  pointer-events: none;
  max-width: 300px;
  padding: 8px 10px;
  background: var(--pp-tip-bg);
  color: var(--pp-tip-fg);
  font-size: 12px;
  line-height: 1.38;
  white-space: pre-line;
  opacity: 0;
  transform: translate3d(0, 0, 0);
  transition: opacity 80ms ease;
  border: 1px solid var(--pp-rule-strong);
}
.pp-tooltip.pp-visible {
  opacity: 1;
}

/* Publication Footer */
.pp-report-footer {
  margin-top: 24px;
  padding-top: 14px;
  border-top: 1px solid var(--pp-rule-strong);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px 24px;
  font-size: 12px;
  color: var(--pp-muted);
}
.pp-report-footer-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
}
.pp-report-footer-stats {
  font-family: var(--pp-font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Responsive */
@media (max-width: 820px) {
  .pp-report-shell {
    padding: 20px 16px 40px;
  }
  .pp-masthead-aside {
    align-items: flex-start;
  }
  .pp-theme-switch {
    justify-content: flex-start;
  }
  .pp-plate-grid[data-columns="2"] {
    grid-template-columns: 1fr;
  }
  .pp-kpi-item {
    border-left: none;
    border-top: 1px solid var(--pp-rule);
    padding-left: 0;
    padding-right: 0;
  }
  .pp-kpi-item:first-child {
    border-top: none;
  }
}

/* High-Resolution Print / PDF Layout */
@media print {
  html, body {
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
    background-image: none !important;
  }
  .pp-report-shell {
    max-width: none;
    padding: 0;
    margin: 0;
    border: none !important;
    outline: none !important;
  }
  .pp-nav-bar,
  .pp-report-tabs,
  .pp-theme-switch,
  .pp-report-actions,
  .pp-plate-download,
  .pp-tooltip,
  .pp-crosshair-v,
  .pp-crosshair-h {
    display: none !important;
  }
  .pp-report-section[hidden], .pp-report-section {
    display: block !important;
    page-break-inside: auto;
    break-inside: auto;
  }
  .pp-plate-variant[hidden] {
    display: none !important;
  }
  .pp-plate,
  .pp-kpi-strip,
  .pp-callout {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .pp-section-header {
    break-after: avoid;
    page-break-after: avoid;
  }
}
`;
}

function buildReportJs(): string {
  return `
(function () {
${buildSharedSvgInteractionScript()}
  var dataEl = document.getElementById("pp-report-data");
  var cfg = {};
  if (dataEl && dataEl.textContent) {
    try {
      cfg = JSON.parse(dataEl.textContent);
    } catch (_e) {
      cfg = {};
    }
  }

  var shell = document.querySelector(".pp-report-shell");
  var tooltip = document.getElementById("pp-tooltip");
  var sealEl = document.getElementById("pp-masthead-seal");
  var themeButtons = Array.prototype.slice.call(document.querySelectorAll(".pp-theme-btn"));
  var tabButtons = Array.prototype.slice.call(document.querySelectorAll(".pp-tab-btn"));
  var sections = Array.prototype.slice.call(document.querySelectorAll(".pp-report-section"));
  var plateStages = Array.prototype.slice.call(document.querySelectorAll(".pp-plate-stage"));
  var expandBtn = document.getElementById("pp-expand-btn");
  var printBtn = document.getElementById("pp-print-btn");
  var tablist = document.querySelector('[role="tablist"]');

  var expandedAll = false;
  var activeTabIndex = 0;

  function applyTheme(themeId) {
    var meta = cfg.themes && cfg.themes[themeId];
    if (!meta) return;
    document.body.setAttribute("data-report-theme", themeId);
    document.body.setAttribute("data-style-kind", meta.styleKind);
    document.body.setAttribute("data-is-dark", meta.isDark ? "true" : "false");
    if (sealEl && meta.seal) {
      sealEl.textContent = meta.seal;
    }

    for (var i = 0; i < themeButtons.length; i++) {
      var btn = themeButtons[i];
      var match = btn.getAttribute("data-target-theme") === themeId;
      btn.setAttribute("aria-pressed", match ? "true" : "false");
    }

    var variants = document.querySelectorAll(".pp-plate-variant");
    for (var j = 0; j < variants.length; j++) {
      var v = variants[j];
      var vTheme = v.getAttribute("data-theme-id");
      v.hidden = vTheme !== themeId;
    }

    for (var k = 0; k < plateStages.length; k++) {
      ppClearTooltip(plateStages[k], tooltip);
    }
  }

  function applyTab(index, moveFocus) {
    if (sections.length === 0) return;
    var next = ((index % sections.length) + sections.length) % sections.length;
    activeTabIndex = next;
    expandedAll = false;
    if (shell) shell.setAttribute("data-expanded", "false");
    if (expandBtn) {
      expandBtn.setAttribute("aria-pressed", "false");
      expandBtn.textContent = (cfg.labels && cfg.labels.expandAll) || "All Plates";
    }

    for (var i = 0; i < tabButtons.length; i++) {
      var btn = tabButtons[i];
      var isSelected = i === next;
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");
      btn.setAttribute("tabindex", isSelected ? "0" : "-1");
      if (isSelected && moveFocus && btn.focus) {
        btn.focus();
      }
    }

    for (var j = 0; j < sections.length; j++) {
      sections[j].hidden = j !== next;
    }
  }

  function toggleExpandAll() {
    expandedAll = !expandedAll;
    if (shell) shell.setAttribute("data-expanded", expandedAll ? "true" : "false");
    if (expandBtn) {
      expandBtn.setAttribute("aria-pressed", expandedAll ? "true" : "false");
      expandBtn.textContent = expandedAll
        ? ((cfg.labels && cfg.labels.tabsView) || "Tabs View")
        : ((cfg.labels && cfg.labels.expandAll) || "All Plates");
    }
    if (expandedAll) {
      for (var i = 0; i < sections.length; i++) {
        sections[i].hidden = false;
      }
    } else {
      applyTab(activeTabIndex, false);
    }
  }

  for (var t = 0; t < themeButtons.length; t++) {
    themeButtons[t].addEventListener("click", function () {
      var target = this.getAttribute("data-target-theme");
      if (target) applyTheme(target);
    });
  }

  if (tabButtons.length > 0 && cfg.layout === "tabs") {
    for (var b = 0; b < tabButtons.length; b++) {
      (function (idx) {
        tabButtons[idx].addEventListener("click", function () {
          applyTab(idx, false);
        });
      })(b);
    }

    if (tablist) {
      tablist.addEventListener("keydown", function (evt) {
        var key = evt.key;
        var current = tabButtons.indexOf(document.activeElement);
        if (current < 0) current = activeTabIndex;
        if (key === "ArrowRight") {
          evt.preventDefault();
          applyTab(current + 1, true);
        } else if (key === "ArrowLeft") {
          evt.preventDefault();
          applyTab(current - 1, true);
        } else if (key === "Home") {
          evt.preventDefault();
          applyTab(0, true);
        } else if (key === "End") {
          evt.preventDefault();
          applyTab(tabButtons.length - 1, true);
        }
      });
    }
  }

  if (expandBtn) {
    expandBtn.addEventListener("click", function () {
      toggleExpandAll();
    });
  }

  if (printBtn) {
    printBtn.addEventListener("click", function () {
      if (typeof window.print === "function") {
        window.print();
      }
    });
  }

  document.addEventListener("click", function (evt) {
    var target =
      evt.target && evt.target.closest
        ? evt.target.closest('[data-action="download-svg"]')
        : null;
    if (!target) return;
    var plate = target.closest(".pp-plate");
    if (!plate) return;
    var variants = plate.querySelectorAll(".pp-plate-variant");
    var visibleSvg = null;
    for (var i = 0; i < variants.length; i++) {
      if (!variants[i].hidden) {
        visibleSvg = variants[i].querySelector("svg");
        break;
      }
    }
    if (!visibleSvg) {
      visibleSvg = plate.querySelector("svg");
    }
    var filename = target.getAttribute("data-download-filename") || "plate.svg";
    ppDownloadSvg(visibleSvg, filename);
  });

  for (var s = 0; s < plateStages.length; s++) {
    ppBindSvgCard(plateStages[s], tooltip);
  }
})();
`;
}

const REPORT_JS = buildReportJs();

function mastheadSealText(theme: ThemeTokens): string {
  switch (theme.styleKind) {
    case "woodblock":
      return "図譜";
    case "blueprint":
      return "DWG · REV A";
    case "drafting":
      return "SPEC SHEET";
    case "phosphor":
      return "SYS // NOMINAL";
    case "risograph":
      return "PLATE EDITION";
    case "monograph":
      return "MONOGRAPH";
    case "copperplate":
      return "ATLAS";
    case "instrument":
      return "TELEMETRY";
    case "editorial":
    default:
      return "REPORT";
  }
}

function renderMastheadSeal(theme: ThemeTokens): string {
  return `<span id="pp-masthead-seal" class="pp-masthead-seal" aria-hidden="true">${escapeHtml(mastheadSealText(theme))}</span>`;
}

/**
 * Renders a self-contained, CSP-hardened, zero-dependency multi-chart
 * publication HTML report (`ReportSpec` -> `ReportResult`).
 *
 * Security & browser-isolation guarantees:
 * - Zero `node:*`, `Buffer`, `process`, or module-level DOM globals
 * - Strict `STRICT_HTML_CSP` meta header, zero external fonts/requests
 * - Strict `escapeHtml` on every text field and `safeJsonForScript` on embedded JSON
 * - Zero `innerHTML`, `eval`, `new Function`, or inline `on*=` attributes
 * - Guaranteed zero duplicate XML `id`s across all rendered plates via per-plate `hashSeed`
 */
export function renderReport(spec: ReportSpec): ReportResult {
  validateAndSerializeReportSpec(spec);

  const requestedTheme = spec.theme ?? "editorial";
  const resolved = resolveTheme(requestedTheme);
  const primaryTheme = resolved.theme;
  const themeSwitch: ReportThemeSwitchMode = spec.themeSwitch ?? "pair";
  const layout: ReportLayoutMode = spec.layout ?? "tabs";

  const variantThemeIds = resolveVariantThemes(primaryTheme, themeSwitch);
  const variantThemes = variantThemeIds.map((id) => getTheme(id));

  const isCjk = hasCjkText(spec.title);
  const labels = isCjk
    ? {
        expandAll: "全部图版",
        tabsView: "分栏视图",
        printPdf: "打印 / PDF",
        downloadSvg: "下载 SVG",
        sectionsAria: "报告章节",
        themeAria: "主题切换",
      }
    : {
        expandAll: "All Plates",
        tabsView: "Tabs View",
        printPdf: "Print / PDF",
        downloadSvg: "Download SVG",
        sectionsAria: "Report sections",
        themeAria: "Theme switcher",
      };

  const resolvedSections = resolveSections(spec.sections);
  const seenIdPrefixes = new Set<string>();
  const lintEntries: ReportChartLintEntry[] = [];
  let globalPlateIndex = 0;
  let scoreSum = 0;
  let minScore = 100;
  let totalErrors = 0;
  let totalWarnings = 0;

  const renderedSections: RenderedSection[] = resolvedSections.map((rs) => {
    const plates: RenderedPlate[] = rs.spec.charts.map((chartSpec, ci) => {
      globalPlateIndex += 1;
      const plateNum = padTwo(globalPlateIndex);
      const plateCode = `PLATE ${plateNum}`;
      const plateTitle =
        typeof chartSpec?.title === "string" && chartSpec.title.trim().length > 0
          ? chartSpec.title
          : `Plate ${plateNum}`;
      const downloadFilename = `plate-${plateNum}-${buildSafeFilename(plateTitle, "chart.svg")}`;

      const variants: RenderedPlateVariant[] = [];

      for (let vi = 0; vi < variantThemeIds.length; vi++) {
        const variantThemeId = variantThemeIds[vi]!;
        const isPrimaryVariant = vi === 0;
        const effectiveTheme =
          isPrimaryVariant && chartSpec?.theme && chartSpec.theme !== "auto"
            ? chartSpec.theme
            : variantThemeId;
        const enableAdaptive =
          isPrimaryVariant &&
          requestedTheme === "auto" &&
          themeSwitch === "none" &&
          !chartSpec?.theme;

        let seed = `report-p${globalPlateIndex}-${variantThemeId}`;
        let result = renderChart(chartSpec, {
          theme: effectiveTheme,
          adaptiveDark: enableAdaptive,
          format: "svg",
          hashSeed: seed,
        });

        let retry = 1;
        while (seenIdPrefixes.has(result.idPrefix)) {
          seed = `report-p${globalPlateIndex}-${variantThemeId}-r${retry}`;
          retry++;
          result = renderChart(chartSpec, {
            theme: effectiveTheme,
            adaptiveDark: enableAdaptive,
            format: "svg",
            hashSeed: seed,
          });
        }
        seenIdPrefixes.add(result.idPrefix);

        if (isPrimaryVariant) {
          scoreSum += result.lint.score;
          if (result.lint.score < minScore) {
            minScore = result.lint.score;
          }
          totalErrors += result.lint.errorCount;
          totalWarnings += result.lint.warningCount;
          lintEntries.push({
            sectionIndex: rs.index,
            chartIndex: ci,
            title: plateTitle,
            score: result.lint.score,
            findings: result.lint.findings,
          });
        }

        variants.push({
          themeId: variantThemeId,
          svg: sanitizeSvgForEmbed(result.svg),
          idPrefix: result.idPrefix,
        });
      }

      return {
        globalIndex: globalPlateIndex,
        plateCode,
        title: plateTitle,
        downloadFilename,
        variants,
      };
    });

    return {
      id: rs.id,
      index: rs.index,
      spec: rs.spec,
      plates,
    };
  });

  const chartCount = globalPlateIndex;
  const lintSummary: ReportLintSummary = {
    averageScore:
      chartCount > 0 ? Math.round((scoreSum / chartCount) * 10) / 10 : 100,
    minScore: chartCount > 0 ? minScore : 100,
    errors: totalErrors,
    warnings: totalWarnings,
    charts: lintEntries,
  };

  // Build Masthead HTML
  const kickerHtml = spec.kicker
    ? `<p class="pp-masthead-kicker">${escapeHtml(spec.kicker)}</p>`
    : "";
  const subtitleHtml = spec.subtitle
    ? `<p class="pp-masthead-subtitle">${escapeHtml(spec.subtitle)}</p>`
    : "";

  const themeSwitchHtml =
    variantThemes.length > 1
      ? `<div class="pp-theme-switch" role="group" aria-label="${escapeHtml(labels.themeAria)}">` +
        variantThemes
          .map((t) => {
            const pressed = t.id === primaryTheme.id ? "true" : "false";
            return `<button type="button" class="pp-theme-btn" data-target-theme="${escapeHtml(t.id)}" aria-pressed="${pressed}">${escapeHtml(t.name)}</button>`;
          })
          .join("") +
        `</div>`
      : "";

  const metaHtml =
    spec.meta && spec.meta.length > 0
      ? `<div class="pp-meta-strip">` +
        spec.meta
          .map(
            (m) =>
              `<div class="pp-meta-item"><span class="pp-meta-label">${escapeHtml(m.label)}</span><span class="pp-meta-value">${escapeHtml(m.value)}</span></div>`,
          )
          .join("") +
        `</div>`
      : "";

  const kpiHtml =
    spec.kpis && spec.kpis.length > 0
      ? `<section class="pp-kpi-strip" aria-label="Key metrics">` +
        spec.kpis
          .map((k) => {
            const trend =
              k.trend === "positive" || k.trend === "negative" || k.trend === "neutral"
                ? k.trend
                : "neutral";
            const deltaHtml = k.delta
              ? `<span class="pp-kpi-delta" data-trend="${trend}">${escapeHtml(k.delta)}</span>`
              : "";
            const noteHtml = k.note
              ? `<div class="pp-kpi-note">${escapeHtml(k.note)}</div>`
              : "";
            return [
              `<div class="pp-kpi-item">`,
              `<div class="pp-kpi-label">${escapeHtml(k.label)}</div>`,
              `<div class="pp-kpi-value-row"><span class="pp-kpi-value">${escapeHtml(k.value)}</span>${deltaHtml}</div>`,
              noteHtml,
              `</div>`,
            ].join("");
          })
          .join("") +
        `</section>`
      : "";

  const showTabBar = layout === "tabs";
  const navBarHtml = showTabBar
    ? `<nav class="pp-nav-bar" aria-label="${escapeHtml(labels.sectionsAria)}">` +
      `<div class="pp-report-tabs" role="tablist" aria-label="${escapeHtml(labels.sectionsAria)}">` +
      renderedSections
        .map((rs, idx) => {
          const isSelected = idx === 0;
          const safeId = escapeHtml(rs.id);
          return `<button type="button" role="tab" class="pp-tab-btn" id="pp-tab-${safeId}" aria-controls="pp-panel-${safeId}" aria-selected="${isSelected ? "true" : "false"}" tabindex="${isSelected ? "0" : "-1"}"><span class="pp-tab-num">${padTwo(idx + 1)}</span><span>${escapeHtml(rs.spec.title)}</span></button>`;
        })
        .join("") +
      `</div>` +
      `<div class="pp-report-actions">` +
      (renderedSections.length > 1
        ? `<button type="button" id="pp-expand-btn" class="pp-action-btn" data-action="expand-all" aria-pressed="false">${escapeHtml(labels.expandAll)}</button>`
        : "") +
      `<button type="button" id="pp-print-btn" class="pp-action-btn">${escapeHtml(labels.printPdf)}</button>` +
      `</div>` +
      `</nav>`
    : "";

  const sectionsHtml = renderedSections
    .map((rs, idx) => {
      const safeId = escapeHtml(rs.id);
      const isHidden = layout === "tabs" && idx !== 0;
      const tabpanelAttrs =
        layout === "tabs"
          ? ` role="tabpanel" aria-labelledby="pp-tab-${safeId}"`
          : "";
      const hiddenAttr = isHidden ? " hidden" : "";
      const cols = rs.spec.columns === 2 ? "2" : "1";
      const secKickerHtml = rs.spec.kicker
        ? `<p class="pp-section-kicker">${escapeHtml(rs.spec.kicker)}</p>`
        : "";
      const secSummaryHtml = rs.spec.summary
        ? `<p class="pp-section-summary">${escapeHtml(rs.spec.summary)}</p>`
        : "";

      const platesHtml = rs.plates
        .map((plate) => {
          const variantsHtml = plate.variants
            .map((v, vi) => {
              const vHidden = vi === 0 ? "" : " hidden";
              return `<div class="pp-plate-variant" data-theme-id="${escapeHtml(v.themeId)}"${vHidden}>${v.svg}</div>`;
            })
            .join("");

          return [
            `<figure class="pp-plate" data-plate-index="${plate.globalIndex}">`,
            `<figcaption class="pp-plate-bar">`,
            `<span class="pp-plate-caption"><span class="pp-plate-code">${escapeHtml(plate.plateCode)}</span><span class="pp-plate-title">${escapeHtml(plate.title)}</span></span>`,
            `<button type="button" class="pp-plate-download" data-action="download-svg" data-download-filename="${escapeHtml(plate.downloadFilename)}">${escapeHtml(labels.downloadSvg)}</button>`,
            `</figcaption>`,
            `<div class="pp-plate-stage">`,
            `<div class="pp-crosshair-v" aria-hidden="true"></div>`,
            `<div class="pp-crosshair-h" aria-hidden="true"></div>`,
            variantsHtml,
            `</div>`,
            `</figure>`,
          ].join("");
        })
        .join("");

      const calloutHtml = rs.spec.callout
        ? `<aside class="pp-callout" data-emphasis="${
            rs.spec.callout.emphasis === "muted" ||
            rs.spec.callout.emphasis === "alert"
              ? rs.spec.callout.emphasis
              : "accent"
          }">` +
          (rs.spec.callout.title
            ? `<h3 class="pp-callout-title">${escapeHtml(rs.spec.callout.title)}</h3>`
            : "") +
          `<p class="pp-callout-body">${escapeHtml(rs.spec.callout.body)}</p>` +
          `</aside>`
        : "";

      return [
        `<section class="pp-report-section" id="pp-panel-${safeId}"${tabpanelAttrs}${hiddenAttr}>`,
        `<header class="pp-section-header">`,
        secKickerHtml,
        `<h2 class="pp-section-title"><span class="pp-section-num">${padTwo(idx + 1)}</span><span>${escapeHtml(rs.spec.title)}</span></h2>`,
        secSummaryHtml,
        `</header>`,
        `<div class="pp-plate-grid" data-columns="${cols}">`,
        platesHtml,
        `</div>`,
        calloutHtml,
        `</section>`,
      ].join("");
    })
    .join("");

  const footerMetaParts: string[] = [];
  if (spec.footer?.source) {
    footerMetaParts.push(`<span>Source: ${escapeHtml(spec.footer.source)}</span>`);
  }
  if (spec.footer?.note) {
    footerMetaParts.push(`<span>${escapeHtml(spec.footer.note)}</span>`);
  }

  const footerStats = `${chartCount} ${chartCount === 1 ? "plate" : "plates"} · avg lint ${lintSummary.averageScore}/100`;

  const themesMeta: Record<string, { styleKind: string; isDark: boolean; seal: string }> = {};
  for (const t of variantThemes) {
    themesMeta[t.id] = {
      styleKind: t.styleKind,
      isDark: t.isDark,
      seal: mastheadSealText(t),
    };
  }

  const embeddedConfig = {
    primaryTheme: primaryTheme.id,
    themeSwitch,
    layout,
    themes: themesMeta,
    labels: {
      expandAll: labels.expandAll,
      tabsView: labels.tabsView,
    },
  };

  const htmlLang = isCjk ? "zh-CN" : "en";
  const reportCss = buildReportCss(primaryTheme, variantThemes);

  const html = `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(STRICT_HTML_CSP)}">
<title>${escapeHtml(spec.title)}</title>
<style>${reportCss}</style>
</head>
<body data-report-theme="${escapeHtml(primaryTheme.id)}" data-style-kind="${escapeHtml(primaryTheme.styleKind)}" data-is-dark="${primaryTheme.isDark ? "true" : "false"}" data-layout="${escapeHtml(layout)}">
<div class="pp-report-shell" data-expanded="false">
<header class="pp-masthead">
<div class="pp-masthead-top">
<div class="pp-masthead-copy">
${kickerHtml}
<h1 class="pp-masthead-title">${escapeHtml(spec.title)}</h1>
${subtitleHtml}
</div>
<div class="pp-masthead-aside">
${renderMastheadSeal(primaryTheme)}
${themeSwitchHtml}
</div>
</div>
${metaHtml}
</header>
${kpiHtml}
${navBarHtml}
<main class="pp-report-main">
${sectionsHtml}
</main>
<footer class="pp-report-footer">
<div class="pp-report-footer-meta">${footerMetaParts.join("")}</div>
<div class="pp-report-footer-stats">${escapeHtml(footerStats)}</div>
</footer>
</div>
<div id="pp-tooltip" class="pp-tooltip" role="status" aria-live="polite"></div>
<script type="application/json" id="pp-report-data">${safeJsonForScript(embeddedConfig)}</script>
<script>${REPORT_JS}</script>
</body>
</html>`;

  return {
    html,
    bytes: utf8ByteLength(html),
    theme: primaryTheme.id,
    chartCount,
    lintSummary,
  };
}
