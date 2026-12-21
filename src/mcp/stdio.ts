/**
 * Dual-framing UTF-8 byte-level stdio transport for MCP JSON-RPC 2.0.
 *
 * Protocol framing differences:
 * - NDJSON (`"ndjson"`): MCP `2025-03-26` standard stdio transport. Each message
 *   is a single compact UTF-8 JSON line terminated by `\n` (optional `\r\n`).
 * - Content-Length (`"content-length"`): LSP / legacy MCP framing using ASCII
 *   headers (`Content-Length: <utf8-byte-length>\r\n\r\n`) followed by exactly
 *   `<byte-length>` UTF-8 bytes of JSON payload.
 *
 * All framing, slicing, and length calculations operate strictly on raw `Buffer`
 * bytes so multi-byte UTF-8 characters (CJK, emoji, symbols) never drift.
 */

export type FramingMode = "ndjson" | "content-length";

export const DEFAULT_MAX_BUFFER_BYTES = 16 * 1024 * 1024; // 16 MiB

export interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface StdioTransportOptions {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  maxBufferBytes?: number;
  log?: (message: string) => void;
  onMessage: (message: JsonRpcMessage, mode: FramingMode) => void | Promise<void>;
  onParseError?: (error: Error, rawPreview?: string) => void;
  onClose?: () => void;
}

const CONTENT_LENGTH_HEADER_PREFIX = /^content-length\s*:\s*/i;
const HEADER_DELIM_CRLF = Buffer.from("\r\n\r\n", "ascii");
const HEADER_DELIM_LF = Buffer.from("\n\n", "ascii");
const MAX_HEADER_BYTES = 8 * 1024;

export function encodeFrame(payload: unknown, mode: FramingMode): Buffer {
  const json = JSON.stringify(payload);
  const body = Buffer.from(json, "utf8");
  if (mode === "content-length") {
    const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
    return Buffer.concat([header, body]);
  }
  const newline = Buffer.from("\n", "utf8");
  return Buffer.concat([body, newline]);
}

function isContentLengthPrefix(buffer: Buffer): boolean {
  // Check the leading non-whitespace bytes as ASCII to detect header framing
  // even if the header arrives split across chunks.
  let start = 0;
  while (start < buffer.length && (buffer[start] === 0x20 || buffer[start] === 0x09)) {
    start++;
  }
  if (start >= buffer.length) return false;
  const first = buffer[start]!;
  // JSON messages always start with '{' or '['.
  if (first === 0x7b /* { */ || first === 0x5b /* [ */) {
    return false;
  }
  const previewLen = Math.min(buffer.length - start, 32);
  const preview = buffer.subarray(start, start + previewLen).toString("ascii").toLowerCase();
  if (preview.startsWith("content-length:")) return true;
  if (preview.startsWith("content-length")) return true;
  // Partial prefix check for split first chunk (e.g. "Con" or "Content-")
  if ("content-length:".startsWith(preview)) return true;
  return false;
}

function findHeaderTerminator(buffer: Buffer): { index: number; length: number } | null {
  const crlfIdx = buffer.indexOf(HEADER_DELIM_CRLF);
  const lfIdx = buffer.indexOf(HEADER_DELIM_LF);
  if (crlfIdx === -1 && lfIdx === -1) return null;
  if (crlfIdx !== -1 && (lfIdx === -1 || crlfIdx < lfIdx)) {
    return { index: crlfIdx, length: HEADER_DELIM_CRLF.length };
  }
  return { index: lfIdx, length: HEADER_DELIM_LF.length };
}

function parseContentLength(headerText: string, maxBufferBytes: number): number {
  const lines = headerText.split(/\r?\n/);
  let found: number | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (CONTENT_LENGTH_HEADER_PREFIX.test(trimmed)) {
      const valueStr = trimmed.replace(CONTENT_LENGTH_HEADER_PREFIX, "").trim();
      if (!/^\d+$/.test(valueStr)) {
        throw new Error(`Invalid Content-Length value: "${valueStr}"`);
      }
      const value = Number(valueStr);
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`Out-of-range Content-Length value: "${valueStr}"`);
      }
      if (value > maxBufferBytes) {
        throw new Error(`Content-Length ${value} exceeds maximum buffer size of ${maxBufferBytes} bytes`);
      }
      found = value;
    }
  }
  if (found === null) {
    throw new Error("Missing Content-Length header in framed MCP message");
  }
  return found;
}

export class StdioTransport {
  private readonly input: NodeJS.ReadableStream;
  private readonly output: NodeJS.WritableStream;
  private readonly maxBufferBytes: number;
  private readonly log: (message: string) => void;
  private readonly onMessage: StdioTransportOptions["onMessage"];
  private readonly onParseError?: StdioTransportOptions["onParseError"];
  private readonly onClose?: StdioTransportOptions["onClose"];

  private buffer: Buffer = Buffer.alloc(0);
  private detectedMode: FramingMode | null = null;
  private closed = false;
  private writeChain: Promise<void> = Promise.resolve();

  private readonly handleData = (chunk: Buffer | string): void => {
    if (this.closed) return;
    const raw = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    if (raw.length === 0) return;

    // Pre-check buffer cap before accumulating bytes.
    if (this.buffer.length + raw.length > this.maxBufferBytes) {
      this.buffer = Buffer.alloc(0);
      this.emitParseError(
        new Error(`Input buffer exceeded maximum limit of ${this.maxBufferBytes} bytes`),
      );
      return;
    }

    this.buffer = this.buffer.length === 0 ? Buffer.from(raw) : Buffer.concat([this.buffer, raw]);
    this.drainBuffer();
  };

  private readonly handleEnd = (): void => {
    if (this.closed) return;
    // Flush trailing NDJSON line without newline if present.
    if (this.buffer.length > 0 && this.detectedMode !== "content-length") {
      const remaining = this.buffer.toString("utf8").trim();
      this.buffer = Buffer.alloc(0);
      if (remaining.length > 0 && !remaining.toLowerCase().startsWith("content-length")) {
        this.parseAndDispatch(remaining, "ndjson");
      }
    }
    this.close();
  };

  private readonly handleInputError = (err: NodeJS.ErrnoException): void => {
    if (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED") {
      this.close();
      return;
    }
    this.log(`pressplot mcp stdin error: ${err.message}`);
  };

  private readonly handleOutputError = (err: NodeJS.ErrnoException): void => {
    if (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED") {
      this.close();
      return;
    }
    this.log(`pressplot mcp stdout error: ${err.message}`);
  };

  constructor(options: StdioTransportOptions) {
    this.input = options.input ?? process.stdin;
    this.output = options.output ?? process.stdout;
    this.maxBufferBytes = options.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
    this.log = options.log ?? ((msg) => {
      process.stderr.write(`${msg}\n`);
    });
    this.onMessage = options.onMessage;
    this.onParseError = options.onParseError;
    this.onClose = options.onClose;
  }

  get framingMode(): FramingMode {
    return this.detectedMode ?? "ndjson";
  }

  start(): void {
    this.input.on("data", this.handleData);
    this.input.on("end", this.handleEnd);
    this.input.on("error", this.handleInputError);
    this.output.on("error", this.handleOutputError);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.input.off("data", this.handleData);
    this.input.off("end", this.handleEnd);
    this.input.off("error", this.handleInputError);
    this.output.off("error", this.handleOutputError);
    this.buffer = Buffer.alloc(0);
    this.onClose?.();
  }

  send(message: JsonRpcMessage, overrideMode?: FramingMode): Promise<void> {
    if (this.closed) return Promise.resolve();
    const mode = overrideMode ?? this.detectedMode ?? "ndjson";
    const frame = encodeFrame(message, mode);

    const task = this.writeChain.then(() => this.writeFrame(frame));
    // Keep the chain alive even if an earlier write hits EPIPE.
    this.writeChain = task.catch(() => {});
    return task;
  }

  private writeFrame(frame: Buffer): Promise<void> {
    return new Promise((resolve) => {
      if (this.closed) {
        resolve();
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        this.output.off("drain", onDrain);
        this.output.off("error", onError);
        this.output.off("close", onClose);
        resolve();
      };
      const onDrain = () => done();
      const onClose = () => {
        this.close();
        done();
      };
      const onError = (err: NodeJS.ErrnoException) => {
        if (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED") {
          this.close();
        } else {
          this.log(`pressplot mcp write error: ${err.message}`);
        }
        done();
      };

      this.output.once("error", onError);
      this.output.once("close", onClose);

      try {
        const ok = this.output.write(frame);
        if (ok) {
          done();
        } else {
          this.output.once("drain", onDrain);
        }
      } catch (err) {
        const e = err as NodeJS.ErrnoException;
        if (e.code === "EPIPE" || e.code === "ERR_STREAM_DESTROYED") {
          this.close();
        } else {
          this.log(`pressplot mcp write exception: ${e.message}`);
        }
        done();
      }
    });
  }

  private emitParseError(err: Error, rawPreview?: string): void {
    if (this.onParseError) {
      this.onParseError(err, rawPreview);
    } else {
      this.log(`pressplot mcp parse error: ${err.message}`);
    }
  }

  private drainBuffer(): void {
    while (this.buffer.length > 0 && !this.closed) {
      // Skip leading blank lines between messages (before mode lock or in NDJSON).
      if (this.detectedMode !== "content-length") {
        let trimStart = 0;
        while (
          trimStart < this.buffer.length &&
          (this.buffer[trimStart] === 0x0a /* \n */ || this.buffer[trimStart] === 0x0d /* \r */)
        ) {
          trimStart++;
        }
        if (trimStart > 0) {
          this.buffer = this.buffer.subarray(trimStart);
          if (this.buffer.length === 0) return;
        }
      }

      const mode = this.detectedMode ?? (isContentLengthPrefix(this.buffer) ? "content-length" : "ndjson");

      if (mode === "content-length") {
        const term = findHeaderTerminator(this.buffer);
        if (!term) {
          // Wait for more bytes, unless header itself has grown absurdly large.
          if (this.buffer.length > MAX_HEADER_BYTES) {
            this.buffer = Buffer.alloc(0);
            this.emitParseError(new Error("Header section exceeded 8 KiB without terminator"));
          }
          return;
        }
        const headerText = this.buffer.subarray(0, term.index).toString("ascii");
        let contentLength: number;
        try {
          contentLength = parseContentLength(headerText, this.maxBufferBytes);
        } catch (err) {
          // Drop malformed header block and continue scanning remaining bytes.
          this.buffer = this.buffer.subarray(term.index + term.length);
          this.emitParseError(err instanceof Error ? err : new Error(String(err)), headerText);
          continue;
        }

        const bodyStart = term.index + term.length;
        const frameEnd = bodyStart + contentLength;
        if (this.buffer.length < frameEnd) {
          // Incomplete body; wait for next chunk.
          return;
        }

        const bodyBytes = this.buffer.subarray(bodyStart, frameEnd);
        this.buffer = this.buffer.subarray(frameEnd);
        if (this.detectedMode === null) {
          this.detectedMode = "content-length";
        }
        const bodyText = bodyBytes.toString("utf8");
        this.parseAndDispatch(bodyText, "content-length");
        continue;
      }

      // NDJSON framing: scan for `\n` byte (0x0a).
      const newlineIdx = this.buffer.indexOf(0x0a);
      if (newlineIdx === -1) {
        return;
      }
      const lineBytes = this.buffer.subarray(0, newlineIdx);
      this.buffer = this.buffer.subarray(newlineIdx + 1);
      const lineText = lineBytes.toString("utf8").replace(/\r$/, "").trim();
      if (lineText.length === 0) {
        continue;
      }
      if (this.detectedMode === null) {
        this.detectedMode = "ndjson";
      }
      this.parseAndDispatch(lineText, "ndjson");
    }
  }

  private parseAndDispatch(jsonText: string, mode: FramingMode): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch (err) {
      this.emitParseError(
        err instanceof Error ? err : new Error(String(err)),
        jsonText.slice(0, 120),
      );
      return;
    }

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      this.emitParseError(new Error("JSON-RPC message must be a JSON object"), jsonText.slice(0, 120));
      return;
    }

    const msg = parsed as JsonRpcMessage;
    Promise.resolve(this.onMessage(msg, mode)).catch((err) => {
      this.log(
        `pressplot mcp handler error: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }
}
