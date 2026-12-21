#!/usr/bin/env node
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import type { PressPlotCore } from "../types/api.js";
import { createCliApp } from "./commands.js";

export * from "./args.js";
export * from "./commands.js";

const DEFAULT_CORE_SPECIFIER = "../index.js";

async function loadDefaultCore(): Promise<PressPlotCore> {
  const mod = (await import(DEFAULT_CORE_SPECIFIER)) as {
    pressPlotCore?: PressPlotCore;
    default?: PressPlotCore;
  };
  const core = mod.pressPlotCore ?? mod.default;
  if (!core) {
    throw new Error("Default PressPlotCore export not found in ../index.js");
  }
  return core;
}

async function main(): Promise<void> {
  try {
    const core = await loadDefaultCore();
    const app = createCliApp(core);
    const exitCode = await app.run(process.argv.slice(2));
    process.exitCode = exitCode;
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}

function isDirectCliExecution(): boolean {
  const entry = process.argv[1];
  if (typeof entry !== "string" || entry.length === 0) return false;
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(entry)).href;
  } catch {
    return import.meta.url === pathToFileURL(entry).href;
  }
}

if (isDirectCliExecution()) {
  void main();
}
