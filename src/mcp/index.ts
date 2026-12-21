import type { PressPlotCore } from "../types/api.js";
import { createPressPlotMcpServer, type PressPlotMcpServerOptions } from "./server.js";

export * from "./stdio.js";
export * from "./sandbox.js";
export * from "./tools.js";
export * from "./server.js";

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

export async function runMcpServer(
  options: PressPlotMcpServerOptions = {},
  core?: PressPlotCore,
): Promise<void> {
  const resolvedCore = core ?? (await loadDefaultCore());
  const server = createPressPlotMcpServer(resolvedCore, options);
  server.start();
}
