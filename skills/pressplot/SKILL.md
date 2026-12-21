---
name: pressplot
description: Create publication-grade SVG charts and bespoke infographics (17 chart types × 9 art-directed design systems) using the zero-dependency PressPlot CLI, MCP server, or Pi extension. Use when asked to visualize data, turn CSV/JSON into README/report charts, or critique chart quality.
---

# PressPlot — Publication-Grade Chart & Bespoke Infographic Skill

PressPlot renders deterministic, zero-dependency SVG and interactive HTML visuals across **17 chart types (8 core + 9 bespoke infographics)** and **9 art-directed design systems** (6 light editorial/print + 3 dark engineering/scientific) plus `auto` adaptive mode.

## 1. Choose the Right Chart Type (17 Types)

### 8 Core Workhorse Charts
| Type | Best For | Key Encodings |
|---|---|---|
| `bar` | Categorical comparison or parts of a whole (`stack: "stacked" \| "percent"`) | `x`, `y`, optional `series`, `orientation`, `sort: "desc"` |
| `line` | Time series & trends (supports confidence bands via `yLow`/`yHigh`) | `x`, `y`, optional `series`, `highlight`, `directLabels` |
| `area` | Cumulative volume or composition over time (or band via `yStart`) | `x`, `y`, optional `series`, `stack` |
| `scatter` | Correlation & distributions (supports `sqrt` bubble `size` + OLS `showTrendline`) | `x` (number/time), `y`, optional `size`, `series`, `label` |
| `dumbbell` | Before-vs-after or target-vs-actual gap comparison | `x`, `yStart`, `y`, `dumbbellSortBy` |
| `waterfall` | Bridge decomposition (`start` → `delta` → `subtotal` → `total`) | `x`, `y`, optional `stepType`, `showTotal` |
| `slope` | Rank/value shift between **exactly 2 periods** | `x` (2 values), `y`, `series`, `showDelta` |
| `sparkgrid` | Small multiples when `> 5` series would turn into spaghetti | `x`, `y`, `series`, `panelChartType`, `sharedScale` |

### 9 Bespoke Infographics (Use Instead of Hand-Coding SVG!)
| Type | Best For | Required Flat Tabular Encodings |
|---|---|---|
| `focal-bubble` | Center-weighted hero cluster + peer satellites | `x`, `y` (or `valueField`), optional `series`, `focalId`, `sidebarMetrics` |
| `radial-matrix` | Periodic/cyclical activity across sectors × rings | `sectorField` (or `x`), `ringField` (or `series`), `y`, optional `highlightSectors` |
| `sankey` | Directed multi-stage flow conservation (acyclic) | `sourceField`, `targetField`, `valueField` (or `y`), optional `stageOrder` / `stageField` |
| `sunburst` | Hierarchical part-to-whole (up to depth 4) | (`pathField` slash-delimited OR `levels: [...]`) + `y` (or `valueField`) |
| `chord` | Bilateral flows between 2–14 entities | `sourceField`, `targetField`, `valueField` (or `y`) |
| `ridgeline` | Comparing continuous distributions across 2–16 groups | `series`, `x` (raw values, or pre-binned `x` + `y`), optional `bandwidth`, `ridgeOverlap` |
| `bump` | Rank trajectories across `>= 2` periods | `x`, `series`, `y`, `rankOrder: "desc" \| "asc"` (or `valuesAreRanks: true`) |
| `marimekko` | 2D area-proportional mosaic (share × composition) | `x`, `series`, `y` |
| `upset` | Multi-set intersections (replaces messy Venn diagrams) | `sets: [...]` (2–10 boolean/0-1 columns) OR `x` (`"A&B"`) + `y` |

## 2. Select an Art-Directed Theme (9 Systems + `auto`)

Pick a theme whose **visual grammar** matches the audience—never default blindly:

- **Light Editorial & Print (6)**
  - `editorial` — Newsroom ivory paper, crimson tab, serif hierarchy (default general reports)
  - `kyoto` — Japanese washi print, indigo × vermilion × matcha, hanko seal
  - `monocle` — Luxury monograph champagne paper, fine warm-gold rules, high-contrast serif
  - `risograph` — Swiss grid + multiply spot-ink overprint, bold black header rule
  - `architect` — Drafting paper + **5 hatch/dot SVG `<pattern>` fills**, monochrome + vermilion (100% colorblind-safe)
  - `botanical` — Scientific copperplate double border, `PLATE` header, muted mineral palette
- **Dark Engineering & Scientific (3)**
  - `blueprint` — Prussian blue cyanotype grid + engineering `DWG` title block + amber spotlight
  - `instrument` — Deep-space precision dark, dot matrix, corner registration brackets, soft glow
  - `phosphor` — Aerospace CRT telemetry, subtle scanlines, monospace phosphor amber/green
- **Adaptive Web**: `auto` emits static hex XML attributes (universal compatibility) plus scoped `@media (prefers-color-scheme: dark)` CSS overrides.

## 3. Write Insight-Led Headlines (Never `"X vs Y"`)

The headline carries the takeaway, **not** the column names:
- Bad: `"Latency vs Release"`, `"Revenue Chart"`, `"Data"`
- Good: `"Tail latency fell 62% after connection pooling"`, `"Self-serve drove 71% of net new ARR in 2026"`

Always accompany the title with:
- **Units** in `subtitle` or `yAxis.format` (e.g., `ms`, `percent`, `currency-usd`, `compact`).
- **Source** in `source` (e.g., `"Source: internal benchmark suite, n=500 runs"`).
- **Spotlight** (`highlight`) when plotting `> 3` series so readers see the story immediately.

## 4. Workflows (CLI, MCP, Pi)

### Render & Self-Check via CLI
```bash
# Render spec to SVG and fail (exit 2) on any anti-slop linter error
npx pressplot render spec.json -o chart.svg --theme editorial --strict

# Render raw CSV directly with automatic chart recommendation
npx pressplot from-csv data.csv --type auto --title "Sign-ups doubled after onboarding cut" --source "Product analytics" -o chart.svg

# Critique an existing spec before publishing
npx pressplot lint spec.json --json
```

### Generate GitHub Light/Dark `<picture>` Pairs
GitHub README dark mode respects `<picture>` sources across both OS and GitHub appearance settings:
```bash
npx pressplot gallery --out docs/assets --pairs
```
Copy the printed `<picture>` snippet directly into Markdown:
```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/example-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/example-light.svg">
  <img alt="Insight-led chart title" src="docs/assets/example-light.svg">
</picture>
```

### MCP Server Usage
- Start with `--output-dir <dir>` to allow sandboxed `.svg`/`.html` writes via `outputPath` (default `overwrite: false`, fail-closed without `--output-dir`).
- When writing `outputPath`, omit `includeMarkup` so responses stay compact metadata JSON under the 20 KiB host limit (e.g., Pi `limitMcpContent`).
- Use `pressplot_recommend` → `pressplot_critique` → `pressplot_render` to go from raw rows to zero-error publication charts.

## 5. Pre-Delivery Quality Checklist
1. `pressplot lint` returns `score >= 85` and `errorCount === 0` (`--strict` exits `0`).
2. Bar charts start at zero (`truncated-bar-baseline` cleared).
3. `slope` charts have exactly 2 periods (`slope-period-mismatch` cleared).
4. `sankey` flows are acyclic (no `SANKEY_CYCLE`).
5. Title states the insight, subtitle/axis states units, and `source` credits data origin.
6. For GitHub READMEs, embed paired `-light.svg` / `-dark.svg` via `<picture>`.
