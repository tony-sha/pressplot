# Changelog

All notable changes to **PressPlot** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
