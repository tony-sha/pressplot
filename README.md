<div align="center">

# PressPlot

**Zero-dependency deterministic SVG & interactive HTML engine for publication-grade charts and bespoke infographics.**

[English](README.md) · [简体中文](README.zh-CN.md) · [Live Playground](https://tony-sha.github.io/pressplot/)

[![npm version](https://img.shields.io/npm/v/pressplot.svg?color=b8292f)](https://www.npmjs.com/package/pressplot)
[![Agent Skill on skills.sh](https://img.shields.io/badge/Agent_Skill-skills.sh-1a1918.svg)](https://skills.sh/tony-sha/pressplot/pressplot)
[![Glama MCP server](https://glama.ai/mcp/servers/tony-sha/pressplot/badges/score.svg)](https://glama.ai/mcp/servers/tony-sha/pressplot)
[![Zero runtime dependencies](https://img.shields.io/badge/dependencies-0-266a47.svg)](package.json)
[![17 Charts x 9 Art Systems](https://img.shields.io/badge/charts-17%20%C3%97%209%20art%20systems-1a1918.svg)](#17-chart-types)
[![CI](https://github.com/tony-sha/pressplot/actions/workflows/ci.yml/badge.svg)](https://github.com/tony-sha/pressplot/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-4a453f.svg)](LICENSE)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-tony-sha-pressplot-5a6a3ac9/badge.svg)](https://www.tensorblock.co/mcp/servers/github-tony-sha-pressplot-5a6a3ac9)

</div>

PressPlot turns flat JSON or CSV data into **8 core publication charts** and **9 bespoke infographics** across **9 art-directed design systems** — with zero runtime dependencies, zero headless browser, byte-for-byte determinism, and native entry points for **CLI**, **MCP**, **Agent Skills**, **Pi Coding Agent**, and a **zero-backend browser Playground**.

```bash
# Agent Skill (Claude Code / Codex / Cursor / Gemini CLI / Windsurf / Antigravity)
npx skills add tony-sha/pressplot

# Claude Code Plugin Marketplace: /plugin marketplace add tony-sha/pressplot && /plugin install pressplot@pressplot
# Pi Coding Agent: pi install npm:pressplot
# MCP Server: npx -y pressplot mcp
```

---

## Before & After in 5 Seconds

Coding agents often output generic plots with colliding labels, truncated bar axes, missing units, and blinding white rectangles in GitHub Dark Mode. PressPlot fixes layout, typography, hierarchy, and dark-mode contrast deterministically in pure TypeScript.

| Typical Default Output | PressPlot (`editorial` light / `instrument` dark) |
| :---: | :---: |
| <img alt="Typical default AI-generated chart with colliding labels and missing editorial hierarchy" src="docs/assets/hero-before.svg" width="100%"> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-after-dark.svg"><img alt="PressPlot publication-grade chart with direct collision-solved endpoint labels and source footer" src="docs/assets/hero-after-light.svg" width="100%"></picture> |

Every chart above is pure static SVG — no Chromium, no canvas rasterization, no external fonts or network calls.

---

## Bespoke Infographics Gallery

All pairs below use GitHub's native `<picture>` element so light and dark readers automatically see calibrated themes (`editorial`, `kyoto`, `monocle`, `risograph`, `architect`, `botanical` paired with `blueprint`, `instrument`, `phosphor`).

<table>
  <tr>
    <td width="50%" align="center">
      <strong>Focal Bubble</strong> · <code>editorial</code> / <code>instrument</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/focal-bubble-dark.svg">
        <img alt="Focal bubble orbital cluster infographic" src="docs/assets/focal-bubble-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>Radial Matrix</strong> · <code>kyoto</code> / <code>blueprint</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/radial-matrix-dark.svg">
        <img alt="Radial matrix polar dial infographic" src="docs/assets/radial-matrix-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Sankey Flow</strong> · <code>monocle</code> / <code>instrument</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sankey-dark.svg">
        <img alt="Multi-stage Sankey flow diagram" src="docs/assets/sankey-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>Sunburst</strong> · <code>botanical</code> / <code>phosphor</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sunburst-dark.svg">
        <img alt="Hierarchical sunburst partition diagram" src="docs/assets/sunburst-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Chord Diagram</strong> · <code>architect</code> / <code>blueprint</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/chord-dark.svg">
        <img alt="Bilateral chord diagram with top-corridor ledger" src="docs/assets/chord-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>Ridgeline KDE</strong> · <code>risograph</code> / <code>phosphor</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/ridgeline-dark.svg">
        <img alt="Overlapping Gaussian KDE ridgeline plot" src="docs/assets/ridgeline-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Bump Rank</strong> · <code>kyoto</code> / <code>instrument</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bump-dark.svg">
        <img alt="Rank trajectory bump chart with knockout ribbons" src="docs/assets/bump-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>Marimekko</strong> · <code>architect</code> / <code>blueprint</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/marimekko-dark.svg">
        <img alt="2D area-proportional Marimekko mosaic" src="docs/assets/marimekko-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <strong>UpSet Matrix</strong> · <code>architect</code> / <code>blueprint</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/upset-dark.svg">
        <img alt="UpSet set-intersection matrix replacing multi-circle Venn diagrams" src="docs/assets/upset-light.svg" width="76%">
      </picture>
    </td>
  </tr>
</table>

### Core Workhorse Highlights

<table>
  <tr>
    <td width="50%" align="center">
      <strong>Line (1D PAV)</strong><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/line-dark.svg">
        <img alt="Multi-series line chart with 1D PAV endpoint labels" src="docs/assets/line-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>Dumbbell Benchmark</strong><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dumbbell-dark.svg">
        <img alt="Dumbbell before-and-after benchmark comparison" src="docs/assets/dumbbell-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Waterfall Bridge</strong><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/waterfall-dark.svg">
        <img alt="Waterfall bridge chart with auto-reconciled total" src="docs/assets/waterfall-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>Scatter + OLS</strong><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/scatter-dark.svg">
        <img alt="Bubble scatter chart with OLS trendline and R-squared" src="docs/assets/scatter-light.svg" width="100%">
      </picture>
    </td>
  </tr>
</table>

---

## 10-Second Quickstart (4 Surfaces + Live Playground)

Try everything instantly in your browser with zero install: **[tony-sha.github.io/pressplot](https://tony-sha.github.io/pressplot/)**

### 1. CLI (`npx pressplot`)

```bash
# Render a JSON ChartSpec straight to SVG or interactive HTML
npx pressplot render spec.json --theme editorial -o chart.svg
npx pressplot render spec.json --theme auto --format html -o chart.html

# Auto-infer the best chart from a CSV file
npx pressplot from-csv metrics.csv \
  --type auto --x quarter --y latency_ms \
  --title "Tail latency fell 61% after pooling" \
  --source "Production traces" \
  --theme kyoto -o latency.svg

# Run the deterministic Anti-Slop linter (exits 2 on errors with --strict)
npx pressplot lint spec.json --json

# List all 9 art systems or generate paired light/dark README gallery SVGs
npx pressplot themes
npx pressplot gallery --out ./docs/assets --pairs

# Compile a multi-chart publication HTML report (accepts up to 4 MiB stdin/file)
npx pressplot report report.json -o report.html --theme editorial --layout tabs --theme-switch pair --strict
```

### Multi-Chart Publication Reports (`renderReport()`)

PressPlot assembles **1–12 sections** and **1–24 plates** (plus masthead metadata, hairline KPI strip, callouts, and footer) into one self-contained, print-ready HTML report:
- **Art-faithful theme switching (`--theme-switch`):** `pair` (default) pre-renders the primary theme and its calibrated light/dark pair (`editorial` ↔ `instrument`, `architect` ↔ `blueprint`, etc.); `none` outputs a compact single theme; `all` opt-in renders all 9 systems.
- **Disjoint DOM IDs:** Every plate receives a deterministic per-plate ID seed so identical charts coexist safely with zero gradient/clip-path collisions.
- **Accessibility & print:** Keyboard-navigable ARIA magazine tabs (`ArrowLeft`/`ArrowRight`/`Home`/`End` + Expand All toggle) and `@media print` rules that expand all sections, hide controls, keep plates intact, and preserve theme fills.

See [`skills/pressplot/references/report-cookbook.md`](skills/pressplot/references/report-cookbook.md) for a complete synthetic 4-plate JSON recipe.

### 2. MCP Server (Claude Desktop / Cursor / Codex)

Add `pressplot` to your MCP client configuration. It runs over dual-framing stdio (NDJSON and `Content-Length`) and exposes 7 tools: `pressplot_render`, `pressplot_from_data`, `pressplot_critique`, `pressplot_recommend`, `pressplot_themes`, `pressplot_examples`, and `pressplot_report`.

```json
{
  "mcpServers": {
    "pressplot": {
      "command": "npx",
      "args": ["-y", "pressplot", "mcp", "--output-dir", "./charts"]
    }
  }
}
```

> **Fail-closed write sandbox:** Without `--output-dir`, writing files is disabled (`WRITE_DISABLED`). When `--output-dir` is enabled, paths are strictly allowlisted to `.svg`/`.html`, reject `..`/symlinks/reserved names, enforce `overwrite: false` by default, cap writes at `10 MiB`, and open files with `O_NOFOLLOW` inside the resolved real directory. Large inline responses over `18 KiB` emit a compact warning suggesting `outputPath` to stay comfortably below tool-output limits.

### 3. Universal Agent Skill & Claude Code Plugin (Claude Code / Cursor / Codex)

Install the progressive-disclosure skill (with 17 copy-paste chart recipes in `skills/pressplot/references/chart-recipes.md`) or add the native **Claude Code Plugin** bundling both the Skill and MCP server:

```bash
# Universal Agent Skill (Claude Code / Cursor / Codex)
npx skills add tony-sha/pressplot
```

```text
# Native Claude Code Plugin Marketplace (Skill + MCP)
/plugin marketplace add tony-sha/pressplot
/plugin install pressplot@pressplot
```

### 4. Pi Coding Agent Native Extension

Install directly from npm or GitHub — registers 5 compact tools (`pressplot_render`, `pressplot_from_data`, `pressplot_critique`, `pressplot_recommend`, `pressplot_report`) plus `/pressplot-themes` and `/pressplot-lint` slash commands. Set `PRESSPLOT_OUTPUT_DIR` to enable sandboxed `.html` writes from `pressplot_report` (fail-closed `WRITE_DISABLED` when unset):

```bash
pi install npm:pressplot
# or directly from GitHub
pi install git:github.com/tony-sha/pressplot
```

---

## 17 Chart Types

Every chart accepts flat tabular JSON rows or RFC 4180 CSV — no deeply nested input trees required.

### 8 Core Publication Charts

| Type | Required Encodings | Key Deterministic Highlights |
| --- | --- | --- |
| `bar` | `x`, `y` | Zero-baseline enforced by linter; `stacked` uses separate `posSum`/`negSum` accumulators; `percent` rejects negatives cleanly. |
| `line` | `x`, `y` | Gap-aware missing values, optional `yLow`/`yHigh` confidence band, exact `O(n)` PAV direct endpoint labels with elbow leaders. |
| `area` | `x`, `y` | Contiguous polygon runs, dual `posSum`/`negSum` stacking, or band mode via `yStart` (mutually exclusive with `stack`). |
| `scatter` | `x`, `y` | Area-proportional `sqrt` bubble sizing (`size`), guarded OLS trendline + R², 2D octant callout placement with viewBox clamp. |
| `dumbbell` | `x`, `yStart`, `y` | Horizontal before/after comparison, sortable by `end`/`start`/`gap`/`delta`, signed delta badges. |
| `waterfall` | `x`, `y` (optional for `subtotal`/`total`) | Supports `start`/`delta`/`subtotal`/`total`, running balance verification, optional auto-computed net total bar. |
| `slope` | `x` (2 periods), `y`, `series` | Symmetric dual-side PAV endpoint labels, explicit period ordering precedence, delta badges (`pp`/percent/absolute). |
| `sparkgrid` | `x`, `y`, `series` | Small multiples (`line`/`area`/`bar`) with deterministic grid columns and synchronized X/Y scales. |

### 9 Bespoke Infographics

| Type | Required Encodings | Key Deterministic Highlights |
| --- | --- | --- |
| `focal-bubble` | `x`, `y` (or `valueField`) | Area-proportional focal halo + golden-angle spiral satellites relaxed via 60 deterministic collision passes + optional sidebar metrics. |
| `radial-matrix` | `sectorField` (or `x`), `ringField` (or `series`), `y` | Polar concentric rings, 72-tick outer instrument dial, non-overlapping bubble cap, optional `highlightSectors` wedge. |
| `sankey` | `sourceField`, `targetField`, `valueField` (or `y`) | Acyclic DAG validated via Kahn sort, 2-pass barycenter crossing reduction, variable-width Bézier ribbons with halo labels. |
| `sunburst` | `pathField` or `levels`, `y` (or `valueField`) | Prefix-tree arc partition (depth 1–4), auto-flipped curved `<textPath>` labels, 1D PAV external leader callouts for narrow slices. |
| `chord` | `sourceField`, `targetField`, `valueField` (or `y`) | Outer proportional arcs, bilateral quadratic-Bézier ribbons tinted by dominant flow, top-corridors summary ledger. |
| `ridgeline` | `series`, `x` (raw or pre-binned `x`,`y`) | Deterministic Gaussian KDE (Silverman's rule over 96 points), paper-masked horizon layering, P50 dashed line & P95 dot. |
| `bump` | `x`, `series`, `y` | Smooth S-curve rank ribbons with opaque paper knockout halos, start/end medallions, signed rank delta badges (`valuesAreRanks` supported). |
| `marimekko` | `x`, `series`, `y` | 2D area-proportional mosaic (width = category total, height = internal mix), label gating so text never overflows small tiles. |
| `upset` | `sets` (2–10 boolean cols) or combo `x`+`y` | 3-zone synchronized view (intersection bars, dot-and-spine matrix, left set-total bars) replacing unreadable Venn diagrams. |

---

## 9 Art-Directed Design Systems

Each theme is a complete visual grammar — surface grain/patterns, framing rules, title blocks, typography hierarchy, and WCAG AA contrast calibrated separately (`>= 4.5:1` body/ticks/notes, `>= 3.0:1` large headlines).

| Theme ID | Category | Craft & `<defs>` Surface | Typography & Frame Grammar | Default Pair |
| --- | --- | --- | --- | --- |
| `editorial` | Light | Ivory paper grain (`#F8F4EC`) | Top crimson tab + hairline rule, serif headline hierarchy | `instrument` |
| `kyoto` | Light | Washi grain (`#F7F2E7`) | Double indigo rule + vermilion hanko seal, Mincho serif | `blueprint` |
| `monocle` | Light | Champagne paper grain (`#F5F2EB`) | `0.8px` warm-gold rule, wide-tracked kicker, high-contrast serif | `instrument` |
| `risograph` | Light | Warm print stock (`#F4F0E6`), multiply inks | Bold `3.5px` black top bar, `PLATE` badge, geometric sans | `phosphor` |
| `architect` | Light | Drafting paper (`#FCFBF9`) + 5 hatch/dot `<pattern>` fills | Sheet border + `SPEC SHEET / SCALE 1:1` block, mono + vermilion accent | `blueprint` |
| `botanical` | Light | Parchment grain (`#FAF6EE`) | Double copperplate border + italic `PLATE` header, mineral hues | `phosphor` |
| `blueprint` | Dark | Prussian blue (`#0D2D59`) + major/minor grid `<pattern>` | Double cyan border + `DWG` title block, mono + amber spotlight | `architect` |
| `instrument` | Dark | Deep-space radial gradient + dot matrix + subtle glow | 4 corner registration brackets, luminous cyan/violet/emerald | `editorial` |
| `phosphor` | Dark | Pitch black (`#0A0D0C`) + `4px` CRT scanlines + glow | Flight-instrument brackets, full monospace amber/radar green | `botanical` |
| `auto` | Adaptive | Static light hex XML attributes + scoped `@media (prefers-color-scheme: dark)` CSS | Safe across strict SVG viewers and dark-mode web embeds | `instrument` |

---

## Engineering Choices, Security & Honest Limitations

- **Why zero runtime dependencies (`dependencies: {}`)?** Bundling Chromium, Playwright, Canvas, or native bindings balloons installs by 100+ MB and triggers fragile platform builds. PressPlot keeps rendering pure TypeScript/ESM (`< 50 ms` typical SVG render) and uses local headless Chrome strictly as an offline dev/CI visual QA gate.
- **What PressPlot does *not* do in v0.1:** No 3D WebGL, GeoJSON/choropleth maps, non-deterministic force-directed physics, external font/network fetches, or runtime PNG rasterization.
- **Cross-platform font metrics caveat:** Because SVG renders using fonts installed on the viewer's device, PressPlot estimates Latin, CJK, currency, and emoji widths via calibrated proportional tables with a `1.08×` conservative safety margin and kinsoku wrapping rules. Exact glyph kerning can still vary slightly across operating systems.
- **Determinism & SVG compatibility:** Pure-UTC ISO-8601 parsing, pure-JS locale-independent number formatting, deterministic coordinate rounding (`-0 → 0`), pure-JS hashed ID prefixes (`pp-<hash8>-...`) to prevent cross-chart collisions, and static hex XML attributes (no `var()` inside presentation attributes).
- **Security hardening:** `sanitizeXmlText()` strips C0 controls, XML non-characters, and lone surrogates; zero-regex `O(n)` RFC 4180 CSV parser uses `Object.create(null)` and `Map`/`Set` exclusively; interactive HTML uses strict CSP and zero `innerHTML`; Playground mounts SVG safely through `DOMParser('image/svg+xml')` sanitization.

---

## Related Open-Source Tools

- **[riglint](https://github.com/tony-sha/riglint)** — Zero-dependency static auditor for AI coding agent rigs: Context Tax, Skill trigger collisions & cross-agent drift.

---

## License

MIT — Copyright (c) 2026 [tony-sha](https://github.com/tony-sha). See [LICENSE](LICENSE) and [CHANGELOG.md](CHANGELOG.md).
