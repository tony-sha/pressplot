import type { PressPlotCore } from "../types/api.js";
import { WriteSandbox } from "./sandbox.js";
import {
  StdioTransport,
  type FramingMode,
  type JsonRpcMessage,
} from "./stdio.js";
import { executeMcpTool, PRESSPLOT_MCP_TOOLS } from "./tools.js";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"] as const;
export const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

export interface PressPlotMcpServerOptions {
  outputDir?: string;
  maxWriteBytes?: number;
  maxBufferBytes?: number;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  log?: (message: string) => void;
  onClose?: () => void;
}

export interface PressPlotMcpServer {
  readonly sandbox: WriteSandbox;
  readonly transport: StdioTransport;
  handleMessage(message: JsonRpcMessage): Promise<JsonRpcMessage | null>;
  start(): void;
  close(): void;
}

export function createPressPlotMcpServer(
  core: PressPlotCore,
  options: PressPlotMcpServerOptions = {},
): PressPlotMcpServer {
  const sandbox = new WriteSandbox(options.outputDir, options.maxWriteBytes);
  const cancelledIds = new Set<string | number>();
  const log = options.log ?? ((msg: string) => {
    process.stderr.write(`${msg}\n`);
  });

  const handleMessage = async (message: JsonRpcMessage): Promise<JsonRpcMessage | null> => {
    const hasId = Object.prototype.hasOwnProperty.call(message, "id") && message.id !== undefined;
    const isNotification = !hasId || (typeof message.method === "string" && message.method.startsWith("notifications/"));

    if (typeof message.method !== "string") {
      if (isNotification) return null;
      return {
        jsonrpc: "2.0",
        id: message.id ?? null,
        error: { code: -32600, message: "Invalid Request: missing method string" },
      };
    }

    // Notifications NEVER receive responses.
    if (message.method === "notifications/initialized") {
      return null;
    }

    if (message.method === "notifications/cancelled") {
      const params = message.params as { requestId?: string | number } | undefined;
      if (
        params &&
        (typeof params.requestId === "string" || typeof params.requestId === "number")
      ) {
        cancelledIds.add(params.requestId);
        // Bound set growth for long-lived sessions.
        if (cancelledIds.size > 512) {
          const first = cancelledIds.values().next().value;
          if (first !== undefined) cancelledIds.delete(first);
        }
      }
      return null;
    }

    if (isNotification) {
      return null;
    }

    const id = message.id ?? null;
    if (id !== null && cancelledIds.has(id)) {
      cancelledIds.delete(id);
      return null;
    }

    switch (message.method) {
      case "initialize": {
        const params = message.params as { protocolVersion?: string } | undefined;
        const requested = params?.protocolVersion;
        const protocolVersion =
          requested && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
            ? requested
            : DEFAULT_PROTOCOL_VERSION;

        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: {
              name: "pressplot",
              version: core.version,
            },
          },
        };
      }

      case "ping": {
        return {
          jsonrpc: "2.0",
          id,
          result: {},
        };
      }

      case "tools/list": {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            tools: PRESSPLOT_MCP_TOOLS,
          },
        };
      }

      case "tools/call": {
        const params = message.params as { name?: unknown; arguments?: unknown } | undefined;
        if (!params || typeof params.name !== "string") {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Invalid params: tools/call requires string 'name'" },
          };
        }
        const toolResult = executeMcpTool(params.name, params.arguments, core, sandbox);
        if (id !== null && cancelledIds.has(id)) {
          cancelledIds.delete(id);
          return null;
        }
        return {
          jsonrpc: "2.0",
          id,
          result: toolResult,
        };
      }

      default: {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${message.method}` },
        };
      }
    }
  };

  const transport = new StdioTransport({
    input: options.input,
    output: options.output,
    maxBufferBytes: options.maxBufferBytes,
    log,
    onMessage: async (msg, _mode: FramingMode) => {
      const response = await handleMessage(msg);
      if (response !== null) {
        await transport.send(response);
      }
    },
    onParseError: (err) => {
      log(`pressplot mcp parse error: ${err.message}`);
      void transport.send({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: `Parse error: ${err.message}` },
      });
    },
    onClose: options.onClose,
  });

  return {
    sandbox,
    transport,
    handleMessage,
    start() {
      transport.start();
    },
    close() {
      transport.close();
    },
  };
}
