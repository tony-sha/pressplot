import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST_INDEX = path.join(REPO_ROOT, "dist", "index.js");
const OUT_DIR = path.join(REPO_ROOT, "docs", "assets");
const CHROME_PATH =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// Exact pairings aligned with README.md & README.zh-CN.md captions
const GALLERY_SPECS = [
  // Hero after (matching README Before/After section)
  { outBase: "hero-after", exampleId: "line", light: "editorial", dark: "instrument" },
  // 9 Bespoke infographics
  { outBase: "focal-bubble", exampleId: "focal-bubble", light: "editorial", dark: "instrument" },
  { outBase: "radial-matrix", exampleId: "radial-matrix", light: "kyoto", dark: "blueprint" },
  { outBase: "sankey", exampleId: "sankey", light: "monocle", dark: "instrument" },
  { outBase: "sunburst", exampleId: "sunburst", light: "botanical", dark: "phosphor" },
  { outBase: "chord", exampleId: "chord", light: "architect", dark: "blueprint" },
  { outBase: "ridgeline", exampleId: "ridgeline", light: "risograph", dark: "phosphor" },
  { outBase: "bump", exampleId: "bump", light: "kyoto", dark: "instrument" },
  { outBase: "marimekko", exampleId: "marimekko", light: "architect", dark: "blueprint" },
  { outBase: "upset", exampleId: "upset", light: "architect", dark: "blueprint" },
  // 4 Core workhorse highlights referenced in README
  { outBase: "line", exampleId: "line", light: "editorial", dark: "instrument" },
  { outBase: "dumbbell", exampleId: "dumbbell", light: "editorial", dark: "instrument" },
  { outBase: "waterfall", exampleId: "waterfall", light: "architect", dark: "blueprint" },
  { outBase: "scatter", exampleId: "scatter", light: "editorial", dark: "blueprint" },
  // Remaining 4 core types so docs/assets covers all 17 chart types × all 9 art themes
  { outBase: "bar", exampleId: "bar", light: "editorial", dark: "instrument" },
  { outBase: "area", exampleId: "area", light: "monocle", dark: "instrument" },
  { outBase: "slope", exampleId: "slope", light: "kyoto", dark: "phosphor" },
  { outBase: "sparkgrid", exampleId: "sparkgrid", light: "botanical", dark: "blueprint" },
  // Bilingual CJK showcase (README.zh-CN.md)
  { outBase: "cjk-benchmark", exampleId: "cjk-benchmark", light: "kyoto", dark: "instrument" },
];

function buildSocialPreviewHtml(panel1Svg, panel2Svg, panel3Svg) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px;
    height: 640px;
    overflow: hidden;
    background: radial-gradient(circle at 18% 12%, #182338 0%, #0C121E 52%, #070B12 100%);
    color: #F4EFE6;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  }
  .canvas {
    width: 1280px;
    height: 640px;
    padding: 34px 44px 28px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    position: relative;
  }
  .grid-bg {
    position: absolute;
    inset: 0;
    background-image:
      radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px);
    background-size: 24px 24px;
    pointer-events: none;
  }
  .header {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    border-bottom: 1px solid rgba(244, 239, 230, 0.18);
    padding-bottom: 16px;
  }
  .brand-row {
    display: flex;
    align-items: baseline;
    gap: 14px;
  }
  .brand {
    font-family: Georgia, "Times New Roman", serif;
    font-size: 46px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: #FAF6EE;
    line-height: 1;
  }
  .brand-dot {
    display: inline-block;
    width: 10px;
    height: 10px;
    background: #D9483B;
    margin-left: 2px;
    vertical-align: baseline;
  }
  .badge {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #93C5FD;
    border: 1px solid rgba(147, 197, 253, 0.35);
    padding: 4px 10px;
    border-radius: 3px;
    background: rgba(15, 23, 42, 0.6);
  }
  .tagline {
    font-size: 16px;
    color: #CBD5E1;
    letter-spacing: 0.01em;
    margin-bottom: 4px;
    text-align: right;
  }
  .tagline strong {
    color: #F8FAFC;
    font-weight: 600;
  }
  .panels {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 20px;
    align-items: center;
    flex: 1;
    padding: 20px 0;
  }
  .card {
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 20px 44px rgba(0, 0, 0, 0.45);
    background: #0F172A;
    display: flex;
    flex-direction: column;
  }
  .card-svg {
    width: 100%;
    aspect-ratio: 4 / 3;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #F8F4EC;
    overflow: hidden;
  }
  .card-svg.dark {
    background: #0D2D59;
  }
  .card-svg svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .card-cap {
    padding: 9px 12px;
    background: #0F172A;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    justify-content: space-between;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #94A3B8;
  }
  .card-cap span:first-child {
    color: #E2E8F0;
    font-weight: 600;
  }
  .footer {
    position: relative;
    z-index: 2;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-top: 1px solid rgba(244, 239, 230, 0.14);
    padding-top: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    color: #94A3B8;
    letter-spacing: 0.04em;
  }
  .pills {
    display: flex;
    gap: 10px;
  }
  .pill {
    color: #E2E8F0;
    padding: 2px 8px;
    border: 1px solid rgba(226, 232, 240, 0.22);
    border-radius: 3px;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="grid-bg"></div>
    <header class="header">
      <div class="brand-row">
        <div class="brand">PressPlot<span class="brand-dot"></span></div>
        <div class="badge">v0.1 · 0 runtime deps</div>
      </div>
      <div class="tagline">
        <strong>17 Chart Types × 9 Art-Directed Systems</strong><br>
        Deterministic SVG &amp; interactive HTML for AI coding agents
      </div>
    </header>
    <section class="panels">
      <div class="card">
        <div class="card-svg">${panel1Svg}</div>
        <div class="card-cap"><span>Focal Bubble</span><span>editorial</span></div>
      </div>
      <div class="card">
        <div class="card-svg">${panel2Svg}</div>
        <div class="card-cap"><span>Sankey Flow</span><span>monocle</span></div>
      </div>
      <div class="card">
        <div class="card-svg dark">${panel3Svg}</div>
        <div class="card-cap"><span>Bilateral Chord</span><span>blueprint</span></div>
      </div>
    </section>
    <footer class="footer">
      <div>github.com/tony-sha/pressplot · MIT License</div>
      <div class="pills">
        <span class="pill">CLI</span>
        <span class="pill">MCP</span>
        <span class="pill">Pi 1.10</span>
        <span class="pill">Agent Skill</span>
        <span class="pill">Playground</span>
      </div>
    </footer>
  </div>
</body>
</html>`;
}

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24) {
    throw new Error(`Invalid PNG file (too small): ${filePath}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function verifyReadmeAssetsExist() {
  const readmes = ["README.md", "README.zh-CN.md"];
  const missing = [];
  for (const name of readmes) {
    const content = fs.readFileSync(path.join(REPO_ROOT, name), "utf8");
    const matches = content.match(/docs\/assets\/[a-zA-Z0-9._-]+/g) ?? [];
    for (const rel of matches) {
      if (!fs.existsSync(path.join(REPO_ROOT, rel))) {
        missing.push(`${name}: ${rel}`);
      }
    }
  }
  if (missing.length > 0) {
    throw new Error(`Missing README asset references:\n  ${missing.join("\n  ")}`);
  }
}

async function main() {
  if (!fs.existsSync(DIST_INDEX)) {
    throw new Error(`dist/index.js not found. Run "npm run build" first.`);
  }
  const core = await import(pathToFileURL(DIST_INDEX).href);
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1. Hero Before SVG
  const heroBefore = core.renderSlopBeforeExample();
  fs.writeFileSync(path.join(OUT_DIR, "hero-before.svg"), heroBefore, "utf8");

  let count = 1;
  // 2. Paired light/dark gallery SVGs
  for (const entry of GALLERY_SPECS) {
    const ex = core.getExample(entry.exampleId);
    if (!ex) {
      throw new Error(`Example "${entry.exampleId}" not found for gallery entry "${entry.outBase}".`);
    }
    const lightRes = core.renderChart(ex.spec, { format: "svg", theme: entry.light });
    const darkRes = core.renderChart(ex.spec, { format: "svg", theme: entry.dark });
    fs.writeFileSync(path.join(OUT_DIR, `${entry.outBase}-light.svg`), lightRes.svg, "utf8");
    fs.writeFileSync(path.join(OUT_DIR, `${entry.outBase}-dark.svg`), darkRes.svg, "utf8");
    count += 2;
  }

  // 3. Render docs/assets/social-preview.png (exact 1280×640) via local Chrome
  const focalSvg = fs.readFileSync(path.join(OUT_DIR, "focal-bubble-light.svg"), "utf8");
  const sankeySvg = fs.readFileSync(path.join(OUT_DIR, "sankey-light.svg"), "utf8");
  const chordSvg = fs.readFileSync(path.join(OUT_DIR, "chord-dark.svg"), "utf8");
  const previewPng = path.join(OUT_DIR, "social-preview.png");

  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Google Chrome not found at "${CHROME_PATH}". Set CHROME_PATH.`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pressplot-preview-"));
  try {
    const htmlPath = path.join(tmpDir, "preview.html");
    fs.writeFileSync(htmlPath, buildSocialPreviewHtml(focalSvg, sankeySvg, chordSvg), "utf8");
    execFileSync(
      CHROME_PATH,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--window-size=1280,640",
        `--screenshot=${previewPng}`,
        pathToFileURL(htmlPath).href,
      ],
      { stdio: "pipe", timeout: 30_000 },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const dims = readPngDimensions(previewPng);
  if (dims.width !== 1280 || dims.height !== 640) {
    throw new Error(
      `social-preview.png has unexpected dimensions ${dims.width}x${dims.height} (expected 1280x640).`,
    );
  }

  verifyReadmeAssetsExist();
  console.log(
    `Generated ${count} gallery SVGs + docs/assets/social-preview.png (${dims.width}x${dims.height}) — all README asset links verified.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
