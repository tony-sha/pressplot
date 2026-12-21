/**
 * Minimal zero-dependency structural types matching `@earendil-works/pi-coding-agent`
 * v1.10.0 Extension API surface used by PressPlot.
 */

export interface PiTextContent {
  type: "text";
  text: string;
}

export interface PiToolResult<TDetails = Record<string, unknown>> {
  content: PiTextContent[];
  details: TDetails;
  isError: boolean;
}

export interface PiToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface PiToolDefinition<
  TParams extends Record<string, unknown> = Record<string, unknown>,
  TDetails = Record<string, unknown>,
> {
  name: string;
  label: string;
  description: string;
  /** One-line snippet surfaced in Pi's default system prompt Available tools section. */
  promptSnippet: string;
  /** Bullet guidelines appended to Pi's default system prompt when active. */
  promptGuidelines: string[];
  parameters: Record<string, unknown>;
  annotations?: PiToolAnnotations;
  execute(
    toolCallId: string,
    params: TParams,
    signal?: AbortSignal,
    onUpdate?: (partial: PiToolResult<TDetails>) => void,
    ctx?: PiExtensionContext,
  ): Promise<PiToolResult<TDetails>>;
}

export interface PiUIContext {
  notify(message: string, type?: "info" | "warning" | "error"): void;
}

export interface PiExtensionContext {
  ui?: PiUIContext;
  cwd?: string;
}

export interface PiCommandOptions {
  description: string;
  handler: (args: string, ctx: PiExtensionContext) => Promise<void> | void;
}

export interface PiExtensionAPI {
  registerTool(tool: PiToolDefinition): void;
  registerCommand(name: string, options: PiCommandOptions): void;
}

export type PiExtensionFactory = (pi: PiExtensionAPI) => void | Promise<void>;
