import type {
  ChartSpec,
  LocaleOption,
  PressPlotCore,
  RenderResult,
  ReportLayoutMode,
  ReportResult,
  ReportSpec,
  ReportThemeSwitchMode,
  ThemeId,
} from "../src/types/index.js";
import { THEME_IDS } from "../src/types/index.js";
import {
  CSV_AUTO_SAMPLE,
  PRESETS,
  REPORT_PRESET,
  THEME_CATALOG,
  type PresetEntry,
} from "./presets.js";

type UiLang = "en" | "zh";
type CanvasMode = "light" | "dark";
type EditorTab = "json" | "csv";
type WorkbenchMode = "single" | "report";

interface BundleNamespace {
  pressPlotCore?: PressPlotCore;
  PressPlotCore?: PressPlotCore;
  default?: PressPlotCore;
  version?: string;
  renderChart?: PressPlotCore["renderChart"];
  renderFromCsv?: PressPlotCore["renderFromCsv"];
  renderReport?: PressPlotCore["renderReport"];
  parseCsv?: PressPlotCore["parseCsv"];
  lintChart?: PressPlotCore["lintChart"];
  recommendChart?: PressPlotCore["recommendChart"];
  listThemes?: PressPlotCore["listThemes"];
  getTheme?: PressPlotCore["getTheme"];
  listExamples?: PressPlotCore["listExamples"];
  getExample?: PressPlotCore["getExample"];
}

interface GlobalWithCore {
  PressPlotCore?: PressPlotCore;
  pressPlotCore?: PressPlotCore;
}

const I18N: Record<UiLang, Record<string, string>> = {
  en: {
    navPlayground: "Playground",
    navThemes: "Art Systems",
    navQuickstart: "Quickstart",
    heroKicker: "ZERO-DEPENDENCY SVG & INFOGRAPHIC ENGINE",
    heroTitle:
      "Publication-grade charts your coding agent cannot accidentally break.",
    heroSubtitle:
      "Deterministic SVG and self-contained interactive HTML — 8 core publication charts and 9 bespoke infographics across 9 art-directed design systems. Zero runtime dependencies, zero headless browser, runs identically in Node.js and your browser.",
    heroCtaPlay: "Open Live Playground",
    heroCtaQuick: "4-Surface Setup →",
    statDepsLabel: "Runtime deps",
    statChartsLabel: "Chart types",
    statThemesLabel: "Art systems",
    statLicenseLabel: "License",
    playKicker: "INTERACTIVE WORKBENCH",
    playTitle: "Zero-backend live playground",
    canvasLight: "GitHub Light #FFFFFF",
    canvasDark: "GitHub Dark #0D1117",
    modeSingle: "Single Chart",
    modeReport: "Report Mode",
    reportLayoutLabel: "Layout",
    reportLayoutTabs: "Tabs",
    reportLayoutScroll: "Scroll",
    reportSwitchLabel: "Theme Switch",
    reportSwitchPair: "Pair",
    reportSwitchNone: "Single",
    actDownloadReportHtml: "Download Report HTML",
    actCopyReportJson: "Copy Report JSON",
    reportPresetBadge: "Bilingual 3-Plate Report (line · sankey · marimekko)",
    reportStandbyTitle: "Multi-chart report preview standby",
    reportStandbyBody:
      "This preview activates automatically once renderReport() is included in ./pressplot.bundle.js. You can copy the synthetic bilingual ReportSpec JSON now.",
    reportReady: "report ready",
    reportUnavailable: "renderReport() pending in bundle",
    presetLabel: "Chart preset (17 types + CJK)",
    themeLabel: "Art-directed system (9 + auto)",
    actDownloadSvg: "Download SVG",
    actDownloadHtml: "Download HTML",
    actCopyPicture: "Copy <picture> MD",
    actCopyCli: "Copy npx CLI",
    lintTitle: "Anti-Slop Linter",
    lintWaiting: "Waiting for live spec evaluation…",
    tabJson: "JSON Spec",
    tabCsv: "CSV → Auto-Chart",
    jsonHint: "Edit any ChartSpec field — renders live in-browser",
    btnFormat: "Format",
    btnLoadSample: "Load sample",
    btnAutoChart: "Paste CSV → Auto-Chart",
    themesKicker: "ART DIRECTION",
    themesTitle: "Nine distinct visual grammars — never flat color swaps",
    quickKicker: "10-SECOND SETUP",
    quickTitle: "One zero-dependency package, four agent surfaces",
    qcCliTitle: "CLI (zero install)",
    qcCliDesc:
      "Render JSON specs or CSV files straight to deterministic SVG or interactive HTML.",
    qcMcpTitle: "MCP Server (Claude / Cursor / Codex)",
    qcMcpDesc:
      "Dual-framing stdio MCP server with 7 tools (including pressplot_report) and fail-closed --output-dir write sandbox.",
    qcPiTitle: "Pi Coding Agent",
    qcPiDesc:
      "Native extension registering 5 compact tools (including sandboxed pressplot_report) plus slash commands /pressplot-themes and /pressplot-lint.",
    qcSkillTitle: "Universal Agent Skill",
    qcSkillDesc:
      "Ships skills/pressplot/SKILL.md for Claude Code, Codex, Cursor, and Pi workflows.",
    btnCopy: "Copy",
    groupBespoke: "Bespoke (9)",
    groupCore: "Core (8)",
    groupBilingual: "CJK Mix",
    bundleMissingTitle: "Engine bundle not yet built",
    bundleMissingBody:
      "PressPlot Playground loads ./pressplot.bundle.js directly in your browser with zero backend. All 17 presets and 9 art systems are ready to inspect in the JSON editor.",
    bundleMissingCmd: "npm run build:site",
    lintClean: "No issues found — publication ready.",
    copied: "Copied to clipboard",
    copyFailed: "Clipboard blocked — copy manually",
    downloaded: "Downloaded",
    nothingToExport: "Render a chart first before exporting",
    csvEmpty: "Paste CSV rows first or click Load sample.",
    csvReady: "Inferred chart from CSV",
    jsonInvalid: "Invalid JSON spec",
    renderFailed: "Render error",
    engineReady: "engine ready",
    engineStandby: "standby (bundle pending)",
  },
  zh: {
    navPlayground: "在线演练场",
    navThemes: "艺术体系",
    navQuickstart: "快速上手",
    heroKicker: "零依赖确定性 SVG 与信息图引擎",
    heroTitle: "让 AI 编码助手稳定产出出版级图表，告别排版崩坏。",
    heroSubtitle:
      "确定性纯静态 SVG 与自包含交互式 HTML —— 覆盖 8 类核心统计图与 9 类高阶信息图、9 套独立艺术设计体系。零运行时依赖、无需无头浏览器，Node.js 与浏览器输出逐字节一致。",
    heroCtaPlay: "打开在线演练场",
    heroCtaQuick: "四端快速配置 →",
    statDepsLabel: "运行时依赖",
    statChartsLabel: "图表类型",
    statThemesLabel: "艺术体系",
    statLicenseLabel: "开源协议",
    playKicker: "交互式工作台",
    playTitle: "零后端浏览器实时演练场",
    canvasLight: "GitHub 浅色 #FFFFFF",
    canvasDark: "GitHub 深色 #0D1117",
    modeSingle: "单图编辑",
    modeReport: "多图报告预览",
    reportLayoutLabel: "版式",
    reportLayoutTabs: "分栏标签",
    reportLayoutScroll: "连续长文",
    reportSwitchLabel: "主题切换",
    reportSwitchPair: "深浅配对",
    reportSwitchNone: "单主题",
    actDownloadReportHtml: "下载报告 HTML",
    actCopyReportJson: "复制报告 JSON",
    reportPresetBadge: "中英双语 3 图出版报告（line · sankey · marimekko）",
    reportStandbyTitle: "多图报告预览待命",
    reportStandbyBody:
      "当 ./pressplot.bundle.js 包含 renderReport() 时将自动激活实时安全预览；你现在即可复制完整的合成双语 ReportSpec JSON。",
    reportReady: "报告已生成",
    reportUnavailable: "引擎包暂未包含 renderReport()",
    presetLabel: "图表预设（17 类全覆盖 + 中英混排）",
    themeLabel: "艺术设计体系（9 套 + 自适应暗色）",
    actDownloadSvg: "下载 SVG",
    actDownloadHtml: "下载交互 HTML",
    actCopyPicture: "复制 <picture> MD",
    actCopyCli: "复制 npx CLI",
    lintTitle: "Anti-Slop 质量检查",
    lintWaiting: "等待实时规格评估…",
    tabJson: "JSON 规格",
    tabCsv: "CSV 自动成图",
    jsonHint: "实时修改任意 ChartSpec 字段，浏览器即时重绘",
    btnFormat: "格式化",
    btnLoadSample: "载入示例 CSV",
    btnAutoChart: "CSV → 智能推荐成图",
    themesKicker: "艺术指导体系",
    themesTitle: "九套真正独立的视觉语法，而非简单换色",
    quickKicker: "10 秒上手",
    quickTitle: "一个零依赖包，打通四大 Agent 入口",
    qcCliTitle: "CLI（免安装即用）",
    qcCliDesc: "将 JSON 规格或 CSV 直接渲染为确定性 SVG 或自包含交互 HTML。",
    qcMcpTitle: "MCP Server（Claude / Cursor / Codex）",
    qcMcpDesc: "双帧协议 stdio MCP 服务，提供 7 个工具（含 pressplot_report）与默认关闭写盘的沙箱。",
    qcPiTitle: "Pi Coding Agent",
    qcPiDesc: "原生扩展注册 5 个精简工具（含沙箱 pressplot_report）及 /pressplot-themes、/pressplot-lint 命令。",
    qcSkillTitle: "通用 Agent Skill",
    qcSkillDesc: "内置 skills/pressplot/SKILL.md，适配 Claude Code、Codex、Cursor 与 Pi。",
    btnCopy: "复制",
    groupBespoke: "高阶信息图 (9)",
    groupCore: "核心统计图 (8)",
    groupBilingual: "中英混排",
    bundleMissingTitle: "等待加载浏览器引擎包",
    bundleMissingBody:
      "演练场直接加载 ./pressplot.bundle.js 在浏览器本地渲染，无需任何后端服务。你现在可以在右侧 JSON 编辑器中查看全部 17 类预设。",
    bundleMissingCmd: "npm run build:site",
    lintClean: "未发现问题 — 达到出版级标准。",
    copied: "已复制到剪贴板",
    copyFailed: "剪贴板权限受限，请手动复制",
    downloaded: "已触发下载",
    nothingToExport: "请先成功渲染图表后再导出",
    csvEmpty: "请先粘贴 CSV 内容，或点击“载入示例 CSV”。",
    csvReady: "已从 CSV 自动推断图表",
    jsonInvalid: "JSON 规格解析失败",
    renderFailed: "渲染出错",
    engineReady: "引擎已就绪",
    engineStandby: "待构建引擎包",
  },
};

const FORBIDDEN_SVG_TAGS = new Set([
  "script",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  "meta",
  "link",
  "base",
]);

interface AppState {
  lang: UiLang;
  canvas: CanvasMode;
  mode: WorkbenchMode;
  tab: EditorTab;
  presetId: string;
  themeId: ThemeId;
  reportLayout: ReportLayoutMode;
  reportThemeSwitch: ReportThemeSwitchMode;
  core: PressPlotCore | null;
  lastSpec: ChartSpec | null;
  lastResult: RenderResult | null;
  lastHtml: string | null;
  lastReportResult: ReportResult | null;
}

const state: AppState = {
  lang: "en",
  canvas: "light",
  mode: "single",
  tab: "json",
  presetId: PRESETS[0]?.id ?? "focal-bubble",
  themeId: PRESETS[0]?.defaultTheme ?? "editorial",
  reportLayout: "tabs",
  reportThemeSwitch: "pair",
  core: null,
  lastSpec: null,
  lastResult: null,
  lastHtml: null,
  lastReportResult: null,
};

let renderTimer: number | null = null;
let toastTimer: number | null = null;

function t(key: string): string {
  const dict = I18N[state.lang];
  return dict[key] ?? I18N.en[key] ?? key;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing required element #${id}`);
  }
  return node as T;
}

function showToast(message: string): void {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("is-visible");
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toast.classList.remove("is-visible");
  }, 2200);
}

async function copyText(text: string): Promise<void> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      showToast(t("copied"));
      return;
    }
  } catch {
    // Fall through to legacy hidden textarea fallback
  }

  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "true");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    showToast(ok ? t("copied") : t("copyFailed"));
  } catch {
    showToast(t("copyFailed"));
  }
}

function triggerDownload(
  filename: string,
  content: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`${t("downloaded")}: ${filename}`);
}

function isCoreObject(value: unknown): value is PressPlotCore {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<PressPlotCore>;
  return (
    typeof candidate.renderChart === "function" &&
    typeof candidate.renderReport === "function" &&
    typeof candidate.lintChart === "function" &&
    typeof candidate.parseCsv === "function" &&
    typeof candidate.recommendChart === "function"
  );
}

function extractCore(mod: BundleNamespace): PressPlotCore | null {
  if (isCoreObject(mod.pressPlotCore)) return mod.pressPlotCore;
  if (isCoreObject(mod.PressPlotCore)) return mod.PressPlotCore;
  if (isCoreObject(mod.default)) return mod.default;
  if (
    typeof mod.renderChart === "function" &&
    typeof mod.renderReport === "function" &&
    typeof mod.lintChart === "function" &&
    typeof mod.parseCsv === "function" &&
    typeof mod.recommendChart === "function" &&
    typeof mod.renderFromCsv === "function" &&
    typeof mod.listThemes === "function" &&
    typeof mod.getTheme === "function" &&
    typeof mod.listExamples === "function" &&
    typeof mod.getExample === "function"
  ) {
    return {
      version: typeof mod.version === "string" ? mod.version : "0.2.1",
      renderChart: mod.renderChart,
      renderFromCsv: mod.renderFromCsv,
      renderReport: mod.renderReport,
      parseCsv: mod.parseCsv,
      lintChart: mod.lintChart,
      recommendChart: mod.recommendChart,
      listThemes: mod.listThemes,
      getTheme: mod.getTheme,
      listExamples: mod.listExamples,
      getExample: mod.getExample,
    };
  }
  return null;
}

async function loadCore(): Promise<PressPlotCore | null> {
  const g = globalThis as GlobalWithCore;
  if (isCoreObject(g.PressPlotCore)) return g.PressPlotCore;
  if (isCoreObject(g.pressPlotCore)) return g.pressPlotCore;

  try {
    const bundlePath = "./pressplot.bundle.js";
    const mod = (await import(bundlePath)) as BundleNamespace;
    return extractCore(mod);
  } catch {
    return null;
  }
}

function isDangerousUri(raw: string): boolean {
  const cleaned = raw.trim().toLowerCase().replace(/[\u0000-\u0020]+/g, "");
  return (
    cleaned.startsWith("javascript:") ||
    cleaned.startsWith("vbscript:") ||
    cleaned.startsWith("data:text/html") ||
    cleaned.startsWith("data:image/svg+xml")
  );
}

function sanitizeSvgNode(node: Element): void {
  const children = Array.from(node.children);
  for (const child of children) {
    const tag = child.localName.toLowerCase();
    if (FORBIDDEN_SVG_TAGS.has(tag)) {
      child.remove();
      continue;
    }
    const attrs = Array.from(child.attributes);
    for (const attr of attrs) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on")) {
        child.removeAttribute(attr.name);
        continue;
      }
      if (
        (name === "href" || name === "xlink:href") &&
        isDangerousUri(attr.value)
      ) {
        child.removeAttribute(attr.name);
      }
    }
    sanitizeSvgNode(child);
  }
}

function mountSafeSvg(svgMarkup: string): boolean {
  const mount = el<HTMLDivElement>("preview-mount");
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, "image/svg+xml");
  const parserError = doc.querySelector("parsererror");
  const root = doc.documentElement;
  if (parserError || root.localName.toLowerCase() !== "svg") {
    return false;
  }
  const rootAttrs = Array.from(root.attributes);
  for (const attr of rootAttrs) {
    const name = attr.name.toLowerCase();
    if (name.startsWith("on")) {
      root.removeAttribute(attr.name);
    }
    if (
      (name === "href" || name === "xlink:href") &&
      isDangerousUri(attr.value)
    ) {
      root.removeAttribute(attr.name);
    }
  }
  sanitizeSvgNode(root);
  const imported = document.importNode(root, true);
  mount.replaceChildren(imported);
  return true;
}

function renderStandbyState(): void {
  const mount = el<HTMLDivElement>("preview-mount");
  const box = document.createElement("div");
  box.className = "empty-state";

  const heading = document.createElement("h3");
  heading.textContent = t("bundleMissingTitle");

  const body = document.createElement("p");
  body.textContent = t("bundleMissingBody");

  const cmd = document.createElement("code");
  cmd.textContent = t("bundleMissingCmd");

  box.append(heading, body, cmd);
  mount.replaceChildren(box);

  el<HTMLSpanElement>("sim-meta").textContent = t("engineStandby");
}

function setEditorError(message: string | null): void {
  const box = el<HTMLDivElement>("editor-error");
  if (!message) {
    box.textContent = "";
    box.classList.add("is-hidden");
    return;
  }
  box.textContent = message;
  box.classList.remove("is-hidden");
}

function renderLinter(result: RenderResult | null): void {
  const scoreRing = el<HTMLDivElement>("linter-score");
  const scoreVal = scoreRing.querySelector(".score-value");
  const summary = el<HTMLParagraphElement>("linter-summary");
  const list = el<HTMLUListElement>("linter-findings");
  list.replaceChildren();
  scoreRing.classList.remove("is-good", "is-warn", "is-bad");

  if (!result) {
    if (scoreVal) scoreVal.textContent = "--";
    summary.textContent = t("lintWaiting");
    return;
  }

  const lint = result.lint;
  if (scoreVal) scoreVal.textContent = String(lint.score);
  if (lint.score >= 85 && lint.errorCount === 0) {
    scoreRing.classList.add("is-good");
  } else if (lint.score >= 60 && lint.errorCount === 0) {
    scoreRing.classList.add("is-warn");
  } else {
    scoreRing.classList.add("is-bad");
  }

  summary.textContent =
    lint.findings.length === 0
      ? t("lintClean")
      : `${lint.errorCount} error · ${lint.warningCount} warning · ${lint.infoCount} info`;

  if (lint.findings.length === 0) {
    const li = document.createElement("li");
    li.className = "finding-item";
    const badge = document.createElement("span");
    badge.className = "severity-badge severity-ok";
    badge.textContent = "PASS";
    const body = document.createElement("div");
    body.className = "finding-body";
    const msg = document.createElement("span");
    msg.textContent = t("lintClean");
    body.append(msg);
    li.append(badge, body);
    list.append(li);
    return;
  }

  for (const finding of lint.findings) {
    const li = document.createElement("li");
    li.className = "finding-item";

    const badge = document.createElement("span");
    badge.className = `severity-badge severity-${finding.severity}`;
    badge.textContent = finding.severity;

    const body = document.createElement("div");
    body.className = "finding-body";

    const rule = document.createElement("span");
    rule.className = "finding-rule";
    rule.textContent = finding.ruleId;

    const msg = document.createElement("span");
    msg.textContent = finding.message;

    body.append(rule, msg);

    if (finding.suggestion) {
      const fix = document.createElement("span");
      fix.className = "finding-fix";
      fix.textContent = `→ ${finding.suggestion}`;
      body.append(fix);
    }

    li.append(badge, body);
    list.append(li);
  }
}

function renderTelemetry(result: RenderResult | null): void {
  const row = el<HTMLDivElement>("telemetry-row");
  row.replaceChildren();
  if (!result) return;
  const tel = result.telemetry;
  const items = [
    `${result.width}×${result.height}`,
    `${result.theme}`,
    `${(result.bytes / 1024).toFixed(1)} KiB`,
    `${tel.seriesCount} series`,
    `${tel.pointCount} pts`,
    tel.renderTimeMs !== undefined
      ? `${tel.renderTimeMs.toFixed(1)} ms`
      : "deterministic",
  ];
  for (const label of items) {
    const span = document.createElement("span");
    span.textContent = label;
    row.append(span);
  }
}

function getActivePreset(): PresetEntry | undefined {
  return PRESETS.find((p) => p.id === state.presetId);
}

function updateUrlHash(): void {
  const params = new URLSearchParams();
  params.set("preset", state.presetId);
  params.set("theme", state.themeId);
  params.set("canvas", state.canvas);
  const next = `#${params.toString()}`;
  if (window.location.hash !== next) {
    window.history.replaceState(null, "", next);
  }
}

function hydrateFromHash(): void {
  const raw = window.location.hash.replace(/^#/, "");
  if (!raw) return;
  const params = new URLSearchParams(raw);
  const presetParam = params.get("preset");
  const themeParam = params.get("theme");
  const canvasParam = params.get("canvas");

  if (presetParam && PRESETS.some((p) => p.id === presetParam)) {
    const preset = PRESETS.find((p) => p.id === presetParam);
    if (preset) {
      state.presetId = preset.id;
      state.themeId = preset.defaultTheme;
    }
  }
  if (themeParam && (THEME_IDS as readonly string[]).includes(themeParam)) {
    state.themeId = themeParam as ThemeId;
  }
  if (canvasParam === "light" || canvasParam === "dark") {
    state.canvas = canvasParam;
  }
}

function buildPresetGroups(): void {
  const host = el<HTMLDivElement>("preset-groups");
  host.replaceChildren();

  const groups: Array<{
    key: "bespoke" | "core" | "bilingual";
    labelKey: string;
  }> = [
    { key: "bespoke", labelKey: "groupBespoke" },
    { key: "core", labelKey: "groupCore" },
    { key: "bilingual", labelKey: "groupBilingual" },
  ];

  for (const group of groups) {
    const row = document.createElement("div");
    row.className = "preset-row";

    const tag = document.createElement("span");
    tag.className = "preset-row-tag";
    tag.textContent = t(group.labelKey);
    row.append(tag);

    for (const preset of PRESETS) {
      if (preset.category !== group.key) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-chip";
      if (preset.id === state.presetId) btn.classList.add("is-active");
      btn.dataset.presetId = preset.id;
      btn.title = state.lang === "zh" ? preset.summaryZh : preset.summary;
      btn.textContent = state.lang === "zh" ? preset.labelZh : preset.label;
      btn.addEventListener("click", () => selectPreset(preset.id));
      row.append(btn);
    }

    host.append(row);
  }
}

function buildThemeStrip(): void {
  const strip = el<HTMLDivElement>("theme-strip");
  strip.replaceChildren();

  for (const info of THEME_CATALOG) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-pill";
    if (info.id === state.themeId) btn.classList.add("is-active");
    btn.dataset.themeId = info.id;
    btn.title = state.lang === "zh" ? info.taglineZh : info.tagline;

    const dot = document.createElement("span");
    dot.className = "theme-dot";
    dot.style.background =
      info.mode === "adaptive"
        ? `linear-gradient(135deg, ${info.paper} 50%, #0D1526 50%)`
        : info.paper;

    const accentDot = document.createElement("span");
    accentDot.className = "theme-dot-accent";
    accentDot.style.background = info.accent;
    dot.append(accentDot);

    const label = document.createElement("span");
    label.textContent = state.lang === "zh" ? info.nameZh : info.name;

    btn.append(dot, label);
    btn.addEventListener("click", () => selectTheme(info.id));
    strip.append(btn);
  }
}

function buildThemeGallery(): void {
  const grid = el<HTMLDivElement>("theme-gallery-grid");
  grid.replaceChildren();

  for (const info of THEME_CATALOG) {
    if (info.id === "auto") continue;
    const card = document.createElement("button");
    card.type = "button";
    card.className = "theme-card";
    card.style.background = info.paper;
    card.style.color = info.ink;
    card.style.borderTop = `4px solid ${info.accent}`;

    const head = document.createElement("div");
    head.className = "theme-card-head";

    const name = document.createElement("span");
    name.className = "theme-card-name";
    name.textContent = state.lang === "zh" ? info.nameZh : info.name;

    const mode = document.createElement("span");
    mode.className = "theme-card-mode";
    mode.textContent = info.mode;

    head.append(name, mode);

    const tagline = document.createElement("div");
    tagline.className = "theme-card-tagline";
    tagline.textContent = state.lang === "zh" ? info.taglineZh : info.tagline;

    const pair = document.createElement("div");
    pair.className = "theme-card-pair";
    pair.textContent = `pair ↔ ${info.pair}`;

    card.append(head, tagline, pair);
    card.addEventListener("click", () => {
      selectTheme(info.id);
      document
        .getElementById("playground")
        ?.scrollIntoView({ behavior: "smooth" });
    });
    grid.append(card);
  }
}

function applyCanvasMode(mode: CanvasMode): void {
  state.canvas = mode;
  const sim = el<HTMLDivElement>("github-simulator");
  sim.classList.toggle("is-light", mode === "light");
  sim.classList.toggle("is-dark", mode === "dark");

  const lightBtn = el<HTMLButtonElement>("canvas-light");
  const darkBtn = el<HTMLButtonElement>("canvas-dark");
  lightBtn.classList.toggle("is-active", mode === "light");
  lightBtn.setAttribute("aria-pressed", String(mode === "light"));
  darkBtn.classList.toggle("is-active", mode === "dark");
  darkBtn.setAttribute("aria-pressed", String(mode === "dark"));

  updateUrlHash();
}

function applyLanguage(lang: UiLang): void {
  state.lang = lang;
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";

  const enBtn = el<HTMLButtonElement>("lang-en");
  const zhBtn = el<HTMLButtonElement>("lang-zh");
  enBtn.classList.toggle("is-active", lang === "en");
  enBtn.setAttribute("aria-pressed", String(lang === "en"));
  zhBtn.classList.toggle("is-active", lang === "zh");
  zhBtn.setAttribute("aria-pressed", String(lang === "zh"));

  const nodes = document.querySelectorAll<HTMLElement>("[data-i18n]");
  for (const node of nodes) {
    const key = node.dataset.i18n;
    if (key) {
      node.textContent = t(key);
    }
  }

  buildPresetGroups();
  buildThemeStrip();
  buildThemeGallery();
  if (!state.core) {
    renderStandbyState();
  } else {
    el<HTMLSpanElement>("sim-meta").textContent =
      `${state.presetId} · ${state.themeId} · ${t("engineReady")}`;
  }
  renderLinter(state.lastResult);
  if (state.mode === "report") {
    renderReportPreview();
  } else if (state.core) {
    renderFromEditor();
  }
}

function currentLocaleOption(): LocaleOption {
  return state.lang === "zh" ? "zh-CN" : "en";
}

function buildActiveReportSpec(): ReportSpec {
  return {
    ...REPORT_PRESET,
    theme: state.themeId,
    layout: state.reportLayout,
    themeSwitch: state.reportThemeSwitch,
    lang: currentLocaleOption(),
  };
}

function renderReportPreview(): void {
  const frame = el<HTMLIFrameElement>("report-preview-frame");
  const standby = el<HTMLDivElement>("report-standby");
  const meta = el<HTMLSpanElement>("report-meta");
  const downloadBtn = el<HTMLButtonElement>("btn-download-report-html");

  frame.setAttribute("sandbox", "allow-scripts allow-downloads");

  if (!state.core || typeof state.core.renderReport !== "function") {
    state.lastReportResult = null;
    frame.srcdoc = "";
    frame.classList.add("is-hidden");
    standby.classList.remove("is-hidden");
    downloadBtn.disabled = true;
    meta.textContent = t("reportUnavailable");
    return;
  }

  try {
    const spec = buildActiveReportSpec();
    const result = state.core.renderReport(spec);
    state.lastReportResult = result;
    standby.classList.add("is-hidden");
    frame.classList.remove("is-hidden");
    frame.srcdoc = result.html;
    downloadBtn.disabled = false;
    meta.textContent =
      state.lang === "zh"
        ? `${result.chartCount} 张图版 · ${result.theme} · 均分 ${result.lintSummary.averageScore}/100 · ${(result.bytes / 1024).toFixed(1)} KiB · ${t("reportReady")}`
        : `${result.chartCount} plates · ${result.theme} · avg ${result.lintSummary.averageScore}/100 · ${(result.bytes / 1024).toFixed(1)} KiB · ${t("reportReady")}`;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    state.lastReportResult = null;
    frame.srcdoc = "";
    frame.classList.add("is-hidden");
    standby.classList.remove("is-hidden");
    downloadBtn.disabled = true;
    meta.textContent = `${t("renderFailed")}: ${msg}`;
  }
}

function applyWorkbenchMode(mode: WorkbenchMode): void {
  state.mode = mode;
  const isReport = mode === "report";
  const singleBtn = el<HTMLButtonElement>("mode-single");
  const reportBtn = el<HTMLButtonElement>("mode-report");
  const singleBox = el<HTMLDivElement>("single-workbench");
  const reportStage = el<HTMLDivElement>("report-stage");
  const canvasGroup = el<HTMLDivElement>("canvas-mode-group");

  singleBtn.classList.toggle("is-active", !isReport);
  singleBtn.setAttribute("aria-pressed", String(!isReport));
  reportBtn.classList.toggle("is-active", isReport);
  reportBtn.setAttribute("aria-pressed", String(isReport));
  singleBox.classList.toggle("is-hidden", isReport);
  reportStage.classList.toggle("is-hidden", !isReport);
  canvasGroup.classList.toggle("is-hidden", isReport);

  if (isReport) {
    renderReportPreview();
  }
}

function applyReportLayout(layout: ReportLayoutMode): void {
  state.reportLayout = layout;
  const tabsBtn = el<HTMLButtonElement>("report-layout-tabs");
  const scrollBtn = el<HTMLButtonElement>("report-layout-scroll");
  tabsBtn.classList.toggle("is-active", layout === "tabs");
  tabsBtn.setAttribute("aria-pressed", String(layout === "tabs"));
  scrollBtn.classList.toggle("is-active", layout === "scroll");
  scrollBtn.setAttribute("aria-pressed", String(layout === "scroll"));
  if (state.mode === "report") {
    renderReportPreview();
  }
}

function applyReportThemeSwitch(mode: ReportThemeSwitchMode): void {
  state.reportThemeSwitch = mode;
  const pairBtn = el<HTMLButtonElement>("report-switch-pair");
  const noneBtn = el<HTMLButtonElement>("report-switch-none");
  pairBtn.classList.toggle("is-active", mode === "pair");
  pairBtn.setAttribute("aria-pressed", String(mode === "pair"));
  noneBtn.classList.toggle("is-active", mode === "none");
  noneBtn.setAttribute("aria-pressed", String(mode === "none"));
  if (state.mode === "report") {
    renderReportPreview();
  }
}

function switchTab(tab: EditorTab): void {
  state.tab = tab;
  const tabJson = el<HTMLButtonElement>("tab-json");
  const tabCsv = el<HTMLButtonElement>("tab-csv");
  const panelJson = el<HTMLDivElement>("panel-json");
  const panelCsv = el<HTMLDivElement>("panel-csv");

  const isJson = tab === "json";
  tabJson.classList.toggle("is-active", isJson);
  tabJson.setAttribute("aria-selected", String(isJson));
  tabCsv.classList.toggle("is-active", !isJson);
  tabCsv.setAttribute("aria-selected", String(!isJson));
  panelJson.classList.toggle("is-hidden", !isJson);
  panelCsv.classList.toggle("is-hidden", isJson);
}

function renderFromEditor(): void {
  const raw = el<HTMLTextAreaElement>("json-editor").value;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setEditorError(`${t("jsonInvalid")}: ${msg}`);
    return;
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    setEditorError(`${t("jsonInvalid")}: root must be a ChartSpec object.`);
    return;
  }

  const spec: ChartSpec = {
    ...(parsed as ChartSpec),
    theme: state.themeId,
    adaptiveDark: state.themeId === "auto" ? true : undefined,
  };
  state.lastSpec = spec;
  setEditorError(null);

  if (!state.core) {
    state.lastResult = null;
    state.lastHtml = null;
    renderStandbyState();
    renderLinter(null);
    renderTelemetry(null);
    return;
  }

  try {
    const result = state.core.renderChart(spec, {
      format: "svg",
      theme: state.themeId,
      adaptiveDark: state.themeId === "auto",
      lang: currentLocaleOption(),
    });
    const ok = mountSafeSvg(result.svg);
    if (!ok) {
      setEditorError(`${t("renderFailed")}: invalid SVG output`);
      return;
    }
    state.lastResult = result;
    state.lastHtml = null;
    el<HTMLSpanElement>("sim-meta").textContent =
      `${result.chartType} · ${result.theme} · ${result.width}×${result.height}`;
    renderLinter(result);
    renderTelemetry(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setEditorError(`${t("renderFailed")}: ${msg}`);
    state.lastResult = null;
    state.lastHtml = null;
    renderLinter(null);
    renderTelemetry(null);
  }
}

function scheduleRender(): void {
  if (renderTimer !== null) {
    window.clearTimeout(renderTimer);
  }
  renderTimer = window.setTimeout(() => {
    renderFromEditor();
  }, 140);
}

function selectPreset(id: string): void {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) return;
  state.presetId = preset.id;
  state.themeId = preset.defaultTheme;

  const editor = el<HTMLTextAreaElement>("json-editor");
  editor.value = JSON.stringify(
    { ...preset.spec, theme: state.themeId },
    null,
    2,
  );
  buildPresetGroups();
  buildThemeStrip();
  switchTab("json");
  updateUrlHash();
  renderFromEditor();
}

function selectTheme(themeId: ThemeId): void {
  state.themeId = themeId;
  const editor = el<HTMLTextAreaElement>("json-editor");
  try {
    const parsed = JSON.parse(editor.value) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      parsed.theme = themeId;
      editor.value = JSON.stringify(parsed, null, 2);
    }
  } catch {
    // Keep user's in-progress JSON untouched
  }
  buildThemeStrip();
  updateUrlHash();
  renderFromEditor();
}

function handleAutoChartFromCsv(): void {
  const csvText = el<HTMLTextAreaElement>("csv-editor").value.trim();
  const intent = el<HTMLInputElement>("csv-intent").value.trim() || undefined;
  const status = el<HTMLSpanElement>("csv-status");
  const recBox = el<HTMLDivElement>("recommend-box");

  if (!csvText) {
    setEditorError(t("csvEmpty"));
    return;
  }
  if (!state.core) {
    setEditorError(t("bundleMissingTitle"));
    return;
  }

  try {
    const parsed = state.core.parseCsv(csvText);
    const rec = state.core.recommendChart(parsed.rows, intent);
    const top = rec.recommendations[0];
    if (!top) {
      setEditorError("No chart recommendation returned for CSV input.");
      return;
    }

    const nextSpec: ChartSpec = {
      ...top.spec,
      theme: state.themeId,
    };
    el<HTMLTextAreaElement>("json-editor").value = JSON.stringify(
      nextSpec,
      null,
      2,
    );
    status.textContent = `${t("csvReady")}: ${top.type} (${parsed.rowCount} rows)`;

    recBox.replaceChildren();
    const strong = document.createElement("strong");
    strong.textContent = `${top.type} (${top.score}/100): `;
    const text = document.createTextNode(top.rationale);
    recBox.append(strong, text);
    recBox.classList.remove("is-hidden");

    setEditorError(null);
    renderFromEditor();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setEditorError(`${t("renderFailed")}: ${msg}`);
  }
}

function buildPictureMarkdown(): string {
  const preset = getActivePreset();
  const baseName = preset ? preset.id : state.lastSpec?.type ?? "chart";
  const alt = state.lastSpec?.title ?? `${baseName} chart rendered by PressPlot`;
  const lightPath = `docs/assets/${baseName}-light.svg`;
  const darkPath = `docs/assets/${baseName}-dark.svg`;
  return [
    "<picture>",
    `  <source media="(prefers-color-scheme: dark)" srcset="${darkPath}">`,
    `  <img alt="${alt.replace(/"/g, "&quot;")}" src="${lightPath}" width="100%">`,
    "</picture>",
  ].join("\n");
}

function buildCliCommand(): string {
  const preset = getActivePreset();
  const slug = preset ? preset.id : "chart";
  return `npx pressplot render ${slug}.spec.json --theme ${state.themeId} -o ${slug}.svg`;
}

function bindEvents(): void {
  el<HTMLButtonElement>("lang-en").addEventListener("click", () =>
    applyLanguage("en"),
  );
  el<HTMLButtonElement>("lang-zh").addEventListener("click", () =>
    applyLanguage("zh"),
  );

  el<HTMLButtonElement>("canvas-light").addEventListener("click", () =>
    applyCanvasMode("light"),
  );
  el<HTMLButtonElement>("canvas-dark").addEventListener("click", () =>
    applyCanvasMode("dark"),
  );

  el<HTMLButtonElement>("mode-single").addEventListener("click", () =>
    applyWorkbenchMode("single"),
  );
  el<HTMLButtonElement>("mode-report").addEventListener("click", () =>
    applyWorkbenchMode("report"),
  );
  el<HTMLButtonElement>("report-layout-tabs").addEventListener("click", () =>
    applyReportLayout("tabs"),
  );
  el<HTMLButtonElement>("report-layout-scroll").addEventListener("click", () =>
    applyReportLayout("scroll"),
  );
  el<HTMLButtonElement>("report-switch-pair").addEventListener("click", () =>
    applyReportThemeSwitch("pair"),
  );
  el<HTMLButtonElement>("report-switch-none").addEventListener("click", () =>
    applyReportThemeSwitch("none"),
  );
  el<HTMLButtonElement>("btn-download-report-html").addEventListener("click", () => {
    if (!state.lastReportResult) {
      showToast(t("nothingToExport"));
      return;
    }
    triggerDownload(
      `pressplot-report-${state.lastReportResult.theme}.html`,
      state.lastReportResult.html,
      "text/html;charset=utf-8",
    );
  });
  el<HTMLButtonElement>("btn-copy-report-json").addEventListener("click", () => {
    void copyText(JSON.stringify(buildActiveReportSpec(), null, 2));
  });

  el<HTMLButtonElement>("tab-json").addEventListener("click", () =>
    switchTab("json"),
  );
  el<HTMLButtonElement>("tab-csv").addEventListener("click", () =>
    switchTab("csv"),
  );

  el<HTMLTextAreaElement>("json-editor").addEventListener(
    "input",
    scheduleRender,
  );

  el<HTMLButtonElement>("btn-format-json").addEventListener("click", () => {
    const editor = el<HTMLTextAreaElement>("json-editor");
    try {
      const parsed = JSON.parse(editor.value);
      editor.value = JSON.stringify(parsed, null, 2);
      setEditorError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEditorError(`${t("jsonInvalid")}: ${msg}`);
    }
  });

  el<HTMLButtonElement>("btn-load-csv-sample").addEventListener("click", () => {
    el<HTMLTextAreaElement>("csv-editor").value = CSV_AUTO_SAMPLE;
    if (state.core) {
      handleAutoChartFromCsv();
    }
  });

  el<HTMLButtonElement>("btn-auto-chart").addEventListener(
    "click",
    handleAutoChartFromCsv,
  );

  el<HTMLButtonElement>("btn-download-svg").addEventListener("click", () => {
    if (!state.lastResult) {
      showToast(t("nothingToExport"));
      return;
    }
    const preset = getActivePreset();
    const slug = preset ? preset.id : state.lastResult.chartType;
    triggerDownload(
      `pressplot-${slug}-${state.lastResult.theme}.svg`,
      state.lastResult.svg,
      "image/svg+xml;charset=utf-8",
    );
  });

  el<HTMLButtonElement>("btn-download-html").addEventListener("click", () => {
    if (!state.core || !state.lastSpec) {
      showToast(t("nothingToExport"));
      return;
    }
    try {
      const res = state.core.renderChart(state.lastSpec, {
        format: "html",
        theme: state.themeId,
        adaptiveDark: state.themeId === "auto",
        lang: currentLocaleOption(),
      });
      const html = res.html ?? res.content;
      state.lastHtml = html;
      const preset = getActivePreset();
      const slug = preset ? preset.id : res.chartType;
      triggerDownload(
        `pressplot-${slug}-${res.theme}.html`,
        html,
        "text/html;charset=utf-8",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEditorError(`${t("renderFailed")}: ${msg}`);
    }
  });

  el<HTMLButtonElement>("btn-copy-picture").addEventListener("click", () => {
    void copyText(buildPictureMarkdown());
  });

  el<HTMLButtonElement>("btn-copy-cli").addEventListener("click", () => {
    void copyText(buildCliCommand());
  });

  el<HTMLButtonElement>("hero-copy-npx").addEventListener("click", () => {
    void copyText("npx -y pressplot mcp");
  });

  const copyButtons = document.querySelectorAll<HTMLButtonElement>("[data-copy]");
  for (const btn of copyButtons) {
    if (btn.id === "hero-copy-npx") continue;
    btn.addEventListener("click", () => {
      const payload = btn.dataset.copy;
      if (payload) {
        void copyText(payload);
      }
    });
  }
}

async function init(): Promise<void> {
  hydrateFromHash();
  applyCanvasMode(state.canvas);
  buildPresetGroups();
  buildThemeStrip();
  buildThemeGallery();
  bindEvents();

  const preset = getActivePreset() ?? PRESETS[0];
  if (preset) {
    el<HTMLTextAreaElement>("json-editor").value = JSON.stringify(
      { ...preset.spec, theme: state.themeId },
      null,
      2,
    );
  }
  el<HTMLTextAreaElement>("csv-editor").value = CSV_AUTO_SAMPLE;

  state.core = await loadCore();
  if (state.core) {
    el<HTMLSpanElement>("sim-meta").textContent =
      `${state.presetId} · ${state.themeId} · ${t("engineReady")}`;
  } else {
    renderStandbyState();
  }
  renderFromEditor();
}

void init();
