import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface ExtensionEntrySelection {
  target: "dist" | "src";
  entryPath: string;
}

/**
 * Explicitly selects compiled `dist/pi/extension.js` (npm install) when present,
 * otherwise `src/pi/extension.ts` (git install loaded via jiti).
 */
export function resolveExtensionEntry(rootDir: string = PACKAGE_ROOT): ExtensionEntrySelection {
  const distPath = path.join(rootDir, "dist", "pi", "extension.js");
  if (fs.existsSync(distPath)) {
    return { target: "dist", entryPath: distPath };
  }
  const srcPath = path.join(rootDir, "src", "pi", "extension.ts");
  return { target: "src", entryPath: srcPath };
}

/**
 * Loads the selected PressPlot Pi extension module without catching or masking
 * real syntax/runtime errors inside `dist/` by falling back to `src/`.
 */
export async function loadPressPlotExtension(
  rootDir: string = PACKAGE_ROOT,
): Promise<(pi: unknown) => void | Promise<void>> {
  const { entryPath } = resolveExtensionEntry(rootDir);
  const mod = (await import(pathToFileURL(entryPath).href)) as {
    default?: unknown;
  };
  const fn = mod.default ?? mod;
  if (typeof fn !== "function") {
    throw new TypeError(`PressPlot Pi extension at "${entryPath}" did not export a factory function.`);
  }
  return fn as (pi: unknown) => void | Promise<void>;
}

export default async function pressPlotPiLoader(pi: unknown): Promise<void> {
  const factory = await loadPressPlotExtension();
  await factory(pi);
}
