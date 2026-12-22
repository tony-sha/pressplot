# Changelog

All notable changes to **PressPlot** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.1] - 2026-12-22

### Added
- **Input-language-adaptive reports & chart chrome (`lang`)**: Added pure browser-safe locale utilities (`src/utils/locale.ts`) with `ReportLocale` (`"en" | "zh-CN"`), `LocaleOption` (`"auto" | "en" | "zh-CN" | "zh"`), case-insensitive tag normalization (`en-US`/`en-GB` -> `en`, `zh-Hans`/`zh-TW`/`zh-HK` -> `zh-CN`), markup-aware prose ratio detection, and `formatSourceText`/`formatNoteText` double-prefix prevention.
- **Complete `zh-CN` chrome localization across report, HTML viewer, and chart frames**: Localized report chrome (`图版 01`, `aria-label="核心指标"`, `来源：`, `${n} 张图版 · 排版均分 ${avg}/100`), single-chart interactive HTML wrapper (`<html lang>`, `浅色画布`/`深色画布`, `对照`, `下载 SVG`, `来源：`, `注：`, `排版分：N/100`, `aria-label="主题"`, embedded `payload.labels`), SVG frame footers, `waterfall` default total (`合计`), and `marimekko` tail grouping (`其他`), while keeping `REPORT_JS` byte-identical to the pinned CSP hash.
- **CLI, MCP, Pi, Playground & Agent Skill language controls**: Added `--lang <auto|en|zh-CN>` to `pressplot render`, `from-csv`, and `report`, top-level `lang` plus `spec.lang` on MCP/Pi tools (zero `process.env` reads), Playground Report Mode status localization and live UI toggle propagation, and the Language Matching Rule in `skills/pressplot/SKILL.md` and `references/report-cookbook.md`.

### Changed
- Added Chinese 3-plate report verification to `scripts/qa-chrome.mjs` (both EN and ZH verified in headless Chrome with zero console/CSP errors and zero SVG text clips/overlaps) and 18 locale tests in `tests/locale.test.ts`.
- Aligned `package.json`, `package-lock.json`, `server.json`, `.claude-plugin/*.json`, `VERSION`, Playground metadata, and E2E version checks to `0.2.1`.

## [0.2.0] - 2026-12-22

### Added
- **Multi-chart publication HTML report engine (`renderReport(spec)`)**: Browser-safe zero-dependency report compiler reusing shared HTML helpers (`src/render/html-shared.ts`) with strict CSP, zero `innerHTML`, deterministic scoped DOM/SVG IDs (safe for duplicate `ChartSpec` plates), masthead metadata (`<= 8`), hairline KPI strip (`<= 6`), editorial callouts, ARIA magazine tabs + keyboard `ArrowRight`/`ArrowLeft` navigation + `All Plates` toggle (`layout: "tabs" | "scroll"`), calibrated light/dark theme switching (`themeSwitch: "pair" | "none" | "all"`), cross-plate shared hover tooltip & highlight linking, per-plate SVG download, and `@media print` PDF expansion.
- **CLI, MCP & Pi `pressplot_report` surfaces**: Added `pressplot report` CLI command (`--theme`, `--layout`, `--theme-switch`, `--strict`, `-o`, up to 4 MiB input), MCP `pressplot_report` tool with `.html`-only `--output-dir` sandbox enforcement (7 MCP tools total), and Pi extension `pressplot_report` tool with fail-closed `WRITE_DISABLED` and `WriteSandbox` protection (5 Pi tools total).
- **Agent Skill report cookbook & Playground Report Mode**: Added `skills/pressplot/references/report-cookbook.md` (included in npm tarball and plugin bundles) and interactive Report Mode preview in `site/` Playground inside an opaque-origin `<iframe sandbox="allow-scripts allow-downloads">`.
- **Quantified multi-chart Chrome & E2E QA**: Extended `scripts/qa-chrome.mjs` with a 4-plate bilingual editorial report audit (zero duplicate XML IDs, real `getBoundingClientRect()` text overlap/clip checks across variants, tab/keyboard/expand/theme/tooltip checks, and `@media print` emulation) plus real OOPIF Playground Report Mode verification, and added full-stack `renderReport()` E2E coverage in `tests/e2e-integration.test.ts`.

### Security
- Pinned the exact deterministic SHA-256 hash (`'sha256-ORbl8dmLZwjHQH7Z9Dvc684DOcVpyvxV1J7xok3Adz8='`) of the static `renderReport()` runtime inside `site/index.html`'s `script-src` CSP so sandboxed `about:srcdoc` report previews stay fully interactive without allowing `'unsafe-inline'`, guarded by a regression test in `tests/report-security.test.ts`.

### Changed
- Tightened `PressPlotCore.renderReport` to a required `RenderReportFn` contract across core, CLI, MCP, Pi, Playground, and test doubles.
- Aligned `package.json`, `package-lock.json`, `server.json`, `.claude-plugin/*.json`, `VERSION`, Playground metadata, and E2E version checks to `0.2.0`.

## [0.1.2] - 2026-12-22

### Added
- **Claude Code Native Plugin Marketplace & Progressive-Disclosure Skill**: Added `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` bundling both the Skill and MCP server (`/plugin marketplace add tony-sha/pressplot`). Upgraded `skills/pressplot/SKILL.md` with a concise chart-selection decision tree and added `skills/pressplot/references/chart-recipes.md` containing copy-paste minimal valid JSON recipes for all 17 chart types plus bilingual, percentage, and annotation anti-pitfall guidance.
- **`kickerTransform?: "auto" | "uppercase" | "none"`**: `"auto"` uppercases only pure-ASCII editorial kickers without CJK/fullwidth characters or technical identifiers (`metric_group=14`, `24ms · p99`, `v0.1.2`).
- **Skewed `Marimekko` tail grouping (`otherThreshold`, `otherLabel`)**: Merges `>= 2` non-highlighted tail columns below `otherThreshold` `(0, 0.5)` prior to `buildFrame(...)` so the automatic grouping note renders inside the SVG footer; pins the grouped column last, disambiguates existing `"Other"` / `"其他"` columns, and lays out narrow/colliding column names in a 2-row staggered bottom band (`bottomAxisHeight = 64`).

### Fixed
- **Joint callout collision avoidance (`line`, `area`, `bar`, `scatter`)**: Tightened annotation `viewBounds` strictly to `plotBox` so leftward callouts never invade left Y-axis ticks or titles; reserved right 1D PAV direct-label and elbow-leader boxes (`line`) and placed 2D point-label boxes (`scatter`) before placing callouts.
- **`computeNiceScale` explicit bounds & strict `0..100` percentage contract**: Added `hasExplicitMin`, `hasExplicitMax`, `clampBounds`, and `resolvePercentClampBounds` across all 10 `computeNiceScale` call sites (`bar`, `line`, `area`, `scatter`, `dumbbell`, `waterfall`, `slope`, `sparkgrid` shared and local, `ridgeline`). Preserves `0..100` percentage-point semantics, fractional-point `[0, 1]` clamping, unclamped negative percentages, tight non-empty explicit bounds, `bar`'s `truncated-bar-baseline` warning, and `VALIDATION_ERROR` on inverted bounds.
- **Theme-accurate header badge reservation, safe CJK orphan balance & serif stack**: Computed exact per-theme top-right badge geometry in `frame.ts`, aligned title wrapping `lineHeight` to `1.32`, added `includeSafetyMargin` to `measureText` and `balanceOrphan`/`hardMaxWidth` to `wrapText` respecting kinsoku (`NO_LINE_START`/`NO_LINE_END`), and added `"Source Han Serif SC"` and `"STSong"` to editorial/mincho/didone serif stacks.
- **Horizontal `bar` / `dumbbell` bottom axis label clearance**: Reserved `bottomAxisHeight = 48` when `yAxis.label` is present (clearing `monocle`'s bottom gold rule) and rendered `xAxis.label` cleanly in vertical `dumbbell` mode.

### Changed
- Aligned `package.json`, `package-lock.json`, `server.json`, `.claude-plugin/*.json`, `VERSION`, Playground metadata, and E2E version checks to `0.1.2`.

## [0.1.1] - 2026-12-21

### Fixed
- Added required `"mcpName": "io.github.tony-sha/pressplot"` field to `package.json` for Official MCP Registry package ownership validation.
- Aligned `server.json`, `VERSION`, Playground metadata, and CI manifest checks to `0.1.1`.

## [0.1.0] - 2026-12-21

### Added
- **17 deterministic chart & infographic types** (flat tabular JSON/CSV input, zero runtime dependencies):
  - **8 Core publication charts:** `bar`, `line`, `area`, `scatter`, `dumbbell`, `waterfall`, `slope`, `sparkgrid`.
  - **9 Bespoke infographics:** `focal-bubble`, `radial-matrix`, `sankey`, `sunburst`, `chord`, `ridgeline`, `bump`, `marimekko`, `upset`.
- **9 art-directed design systems + adaptive dark mode:**
  - 6 light print & editorial systems: `editorial`, `kyoto`, `monocle`, `risograph`, `architect`, `botanical`.
  - 3 dark engineering & scientific systems: `blueprint`, `instrument`, `phosphor`.
  - `auto` adaptive mode emitting static hex XML attributes paired with scoped `@media (prefers-color-scheme: dark)` CSS overrides, plus paired `-light.svg` / `-dark.svg` GitHub `<picture>` workflow.
- **Pure-JS layout, text, CSV, and determinism engine:**
  - Zero-regex `O(n)` RFC 4180 CSV parser immune to prototype pollution (`Object.create(null)`, `Map`/`Set` indexing).
  - Pure-UTC ISO-8601 date parsing and locale-independent number formatting (`-0 → 0`).
  - Grapheme-safe proportional Latin/CJK/currency/emoji width estimator (`1.08×` safety margin) with CJK kinsoku line wrapping.
  - Bounded 2-pass editorial frame, exact `O(n)` cumulative-offset PAV 1D collision solver, and 2D octant annotation placer with viewBox clamping.
  - Scoped pure-JS hashed SVG IDs (`pp-<hash8>-...`) so multiple SVGs coexist safely in one document.
- **Deterministic Anti-Slop Linter & Chart Recommender:**
  - 0–100 publication quality score with rule diagnostics covering truncated baselines, spaghetti series, missing units/sources, waterfall balance mismatches, slope period errors, and bespoke-chart diagnostics.
  - Automatic column-role inference recommending suitable core or bespoke chart types from raw CSV/JSON rows.
- **Four native surfaces from one zero-dependency package (`pressplot`):**
  - CLI: `render`, `from-csv`, `lint`, `themes`, `gallery --pairs`, `mcp`.
  - Dual-framing stdio MCP server (NDJSON & `Content-Length`) with 6 tools and fail-closed `--output-dir` write sandbox (`O_NOFOLLOW`, `overwrite: false`, `.svg`/`.html` allowlist, `10 MiB` cap).
  - Universal Agent Skill (`skills/pressplot/SKILL.md`) for Claude Code, Cursor, Codex, and Pi.
  - Pi Coding Agent native extension registering 4 compact tools and `/pressplot-themes` / `/pressplot-lint` commands.
- **Zero-backend browser Playground (`site/`) & bilingual documentation:**
  - Live interactive Playground featuring all 17 chart presets, CJK+English mixed preset, 9 art systems + `auto`, GitHub Light/Dark Canvas Simulator (`#FFFFFF` vs `#0D1117`), JSON/CSV editor with one-click CSV → Auto-Chart, live Anti-Slop Linter readout, and safe DOM mounting (`DOMParser` SVG sanitization, zero `innerHTML`).
  - One-click export/copy actions: Download SVG, Download interactive HTML, Copy GitHub `<picture>` Markdown, Copy `npx pressplot` CLI command.
  - Complete English ([README.md](README.md)) and Chinese ([README.zh-CN.md](README.zh-CN.md)) documentation with `<picture>` galleries.
- **Security hardening:**
  - `sanitizeXmlText()` stripping C0 controls, XML non-characters, and lone UTF-16 surrogates.
  - Strict Content-Security-Policy on interactive HTML outputs and Playground, with escaped JSON payloads and zero `innerHTML`.
