import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE_DIR = path.join(REPO_ROOT, "site");
const SRC_ENTRY = path.join(REPO_ROOT, "src", "index.ts");
const APP_ENTRY = path.join(SITE_DIR, "app.ts");
const BUNDLE_OUT = path.join(SITE_DIR, "pressplot.bundle.js");
const APP_OUT = path.join(SITE_DIR, "app.js");
const INDEX_HTML = path.join(SITE_DIR, "index.html");

async function main() {
  // 1. Browser-safe core bundle — strictly ZERO --external flags
  const coreResult = await build({
    entryPoints: [SRC_ENTRY],
    outfile: BUNDLE_OUT,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    minify: true,
    sourcemap: false,
    metafile: true,
    logLevel: "warning",
  });

  // 2. Playground UI script compilation
  const appResult = await build({
    entryPoints: [APP_ENTRY],
    outfile: APP_OUT,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    minify: true,
    sourcemap: false,
    metafile: true,
    logLevel: "warning",
  });

  // 3. Sanity-check zero Node builtins leaked into core bundle
  const coreBundleCode = fs.readFileSync(BUNDLE_OUT, "utf8");
  const forbiddenPatterns = [
    /from\s*["']node:/,
    /require\s*\(\s*["']node:/,
    /from\s*["'](?:fs|path|os|crypto|child_process|buffer|stream)["']/,
  ];
  for (const pat of forbiddenPatterns) {
    if (pat.test(coreBundleCode)) {
      throw new Error(`Forbidden Node builtin reference found in ${BUNDLE_OUT}: ${pat}`);
    }
  }

  // 4. Verify site/index.html references match built files
  const html = fs.readFileSync(INDEX_HTML, "utf8");
  if (!html.includes('src="./app.js"')) {
    throw new Error('site/index.html does not reference ./app.js');
  }
  const appCode = fs.readFileSync(APP_OUT, "utf8");
  if (!appCode.includes("./pressplot.bundle.js")) {
    throw new Error("site/app.js does not reference ./pressplot.bundle.js");
  }

  const coreBytes = fs.statSync(BUNDLE_OUT).size;
  const appBytes = fs.statSync(APP_OUT).size;
  console.log(
    `Built site bundles successfully:\n` +
      `  site/pressplot.bundle.js  ${(coreBytes / 1024).toFixed(1)} KiB (inputs: ${Object.keys(coreResult.metafile.inputs).length})\n` +
      `  site/app.js               ${(appBytes / 1024).toFixed(1)} KiB (inputs: ${Object.keys(appResult.metafile.inputs).length})`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
