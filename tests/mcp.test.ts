import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  createPressPlotMcpServer,
  encodeFrame,
  INLINE_SIZE_WARNING_BYTES,
  PRESSPLOT_MCP_TOOLS,
  StdioTransport,
  type JsonRpcMessage,
} from "../src/mcp/index.js";
import type {
  ChartSpec,
  ExampleEntry,
  LintReport,
  PressPlotCore,
  RenderResult,
  ThemeMeta,
  ThemeTokens,
} from "../src/types/index.js";

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pressplot-mcp-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createTestCore(svgOverride?: string): PressPlotCore {
  const lint: LintReport = {
    score: 96,
    passed: true,
    errorCount: 0,
    warningCount: 0,
    infoCount: 0,
    findings: [],
  };
  const themes: ThemeMeta[] = [
    {
      id: "editorial",
      name: "Editorial",
      category: "light",
      styleKind: "editorial",
      summary: "Ivory paper newsroom theme",
      isDark: false,
      paper: "#F8F4EC",
      ink: "#1C1A17",
      accent: "#C8102E",
      palette: ["#C8102E"],
      recommendedPair: "instrument",
      supportsHatch: false,
      supportsGlow: false,
      supportsGrain: true,
    },
  ];
  const themeTokens: ThemeTokens = {
    id: "editorial",
    name: "Editorial",
    category: "light",
    styleKind: "editorial",
    isDark: false,
    paper: "#F8F4EC",
    paper2: "#EFE9DC",
    ink: "#1C1A17",
    secondary: "#4A453E",
    muted: "#6E675D",
    rule: "#D5CEC2",
    ruleStrong: "#1C1A17",
    grid: "#E4DDD0",
    accent: "#C8102E",
    positive: "#1B6B5A",
    negative: "#B3261E",
    neutral: "#6E675D",
    palette: ["#C8102E"],
    fontDisplay: "Georgia, serif",
    fontBody: "system-ui, sans-serif",
    fontMono: "ui-monospace, monospace",
    displayFontKind: "serif",
    bodyFontKind: "sans",
    supportsHatch: false,
    supportsGlow: false,
    supportsGrain: true,
    defaultDarkPair: "instrument",
    defaultLightPair: "editorial",
  };
  const examples: ExampleEntry[] = [
    {
      id: "core-line",
      title: "Latency fell sharply",
      chartType: "line",
      category: "core",
      defaultTheme: "editorial",
      darkPairTheme: "instrument",
      description: "Core line benchmark",
      spec: {
        type: "line",
        title: "Latency fell sharply",
        x: "date",
        y: "ms",
        data: [{ date: "2026-01", ms: 10 }],
      },
    },
    {
      id: "bespoke-chord",
      title: "Bilateral traffic flows",
      chartType: "chord",
      category: "bespoke",
      defaultTheme: "blueprint",
      darkPairTheme: "architect",
      description: "Bespoke chord diagram",
      spec: {
        type: "chord",
        title: "Bilateral traffic flows",
        sourceField: "from",
        targetField: "to",
        valueField: "v",
        data: [{ from: "A", to: "B", v: 50 }],
      },
    },
  ];
  const makeRes = (spec: ChartSpec): RenderResult => {
    const content = svgOverride ?? `<svg><title>${spec.title}</title></svg>`;
    return {
      format: "svg",
      content,
      svg: content,
      width: 800,
      height: 500,
      theme: "editorial",
      chartType: spec.type,
      adaptiveDark: false,
      lint,
      telemetry: {
        width: 800,
        height: 500,
        seriesCount: 1,
        pointCount: spec.data.length,
        rowCount: spec.data.length,
        droppedLabels: 0,
        demotedLegend: false,
        layoutPasses: 1,
        truncatedTexts: 0,
      },
      bytes: Buffer.byteLength(content, "utf8"),
      idPrefix: "pp-abcdef01",
    };
  };

  return {
    version: "0.1.0",
    renderChart: (spec) => makeRes(spec),
    renderFromCsv: (_csv, opts) =>
      makeRes({
        type: opts?.spec?.type ?? "bar",
        title: opts?.spec?.title ?? "CSV chart",
        data: [{ x: "A", y: 1 }],
      }),
    parseCsv: (csv) => ({
      headers: ["x", "y"],
      rows: csv.trim().split("\n").slice(1).map((line) => {
        const [x, y] = line.split(",");
        return { x, y: Number(y) };
      }),
      rowCount: 1,
      columnCount: 2,
      delimiter: ",",
      warnings: [],
    }),
    lintChart: () => lint,
    recommendChart: () => ({
      recommendations: [
        {
          type: "bar",
          score: 90,
          rationale: "Categorical comparison",
          spec: { type: "bar", title: "Top bar", x: "x", y: "y", data: [] },
        },
      ],
      columnRoles: { x: "category", y: "numeric" },
    }),
    listThemes: () => themes,
    getTheme: () => themeTokens,
    listExamples: () => examples,
    getExample: (id) => examples.find((e) => e.id === id),
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 15));
}

describe("StdioTransport dual-framing UTF-8", () => {
  it("parses coalesced NDJSON messages with CJK/emoji and locks NDJSON response framing", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const received: JsonRpcMessage[] = [];
    const modes: string[] = [];

    const transport = new StdioTransport({
      input,
      output,
      onMessage: (msg, mode) => {
        received.push(msg);
        modes.push(mode);
      },
    });
    transport.start();

    const m1 = { jsonrpc: "2.0", id: 1, method: "ping", params: { label: "中文图表 🚀" } };
    const m2 = { jsonrpc: "2.0", id: 2, method: "tools/list" };
    input.write(Buffer.concat([encodeFrame(m1, "ndjson"), encodeFrame(m2, "ndjson")]));
    await flushMicrotasks();

    expect(received).toHaveLength(2);
    expect(received[0]?.params).toEqual({ label: "中文图表 🚀" });
    expect(modes).toEqual(["ndjson", "ndjson"]);
    expect(transport.framingMode).toBe("ndjson");

    const chunks: Buffer[] = [];
    output.on("data", (c: Buffer) => chunks.push(c));
    await transport.send({ jsonrpc: "2.0", id: 1, result: { text: "完成 ✅" } });
    const outStr = Buffer.concat(chunks).toString("utf8");
    expect(outStr.endsWith("\n")).toBe(true);
    expect(outStr.startsWith("Content-Length:")).toBe(false);
    expect(JSON.parse(outStr).result).toEqual({ text: "完成 ✅" });
    transport.close();
  });

  it("parses Content-Length framed multi-byte CJK/emoji across split headers and bodies", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const received: JsonRpcMessage[] = [];

    const transport = new StdioTransport({
      input,
      output,
      onMessage: (msg) => {
        received.push(msg);
      },
    });
    transport.start();

    const payload = {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "pressplot_render", title: "日本木版画 × 精密仪表 📊✨" },
    };
    const jsonBytes = Buffer.from(JSON.stringify(payload), "utf8");
    // Intentionally ensure UTF-8 byte length differs from JS string length.
    expect(jsonBytes.length).toBeGreaterThan(JSON.stringify(payload).length);

    // Case-insensitive header + coalesced second frame
    const header = Buffer.from(`cOnTeNt-LeNgTh: ${jsonBytes.length}\r\n\r\n`, "ascii");
    const second = encodeFrame({ jsonrpc: "2.0", id: 8, method: "ping" }, "content-length");
    const combined = Buffer.concat([header, jsonBytes, second]);

    // Drip feed in tiny chunks splitting both header and multi-byte UTF-8 sequence.
    input.write(combined.subarray(0, 5));
    input.write(combined.subarray(5, 19));
    input.write(combined.subarray(19, header.length + 12));
    input.write(combined.subarray(header.length + 12, header.length + 31));
    input.write(combined.subarray(header.length + 31));
    await flushMicrotasks();

    expect(received).toHaveLength(2);
    expect(received[0]).toEqual(payload);
    expect(received[1]?.id).toBe(8);
    expect(transport.framingMode).toBe("content-length");

    const chunks: Buffer[] = [];
    output.on("data", (c: Buffer) => chunks.push(c));
    const reply = { jsonrpc: "2.0", id: 7, result: { title: "你好世界🌏" } };
    await transport.send(reply);
    const wire = Buffer.concat(chunks);
    const sep = wire.indexOf(Buffer.from("\r\n\r\n", "ascii"));
    const headerStr = wire.subarray(0, sep).toString("ascii");
    const bodyBuf = wire.subarray(sep + 4);
    expect(headerStr).toBe(`Content-Length: ${bodyBuf.length}`);
    expect(JSON.parse(bodyBuf.toString("utf8"))).toEqual(reply);
    transport.close();
  });

  it("enforces maxBufferBytes cap before accumulating oversized chunks", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const errors: Error[] = [];

    const transport = new StdioTransport({
      input,
      output,
      maxBufferBytes: 128,
      onMessage: () => {},
      onParseError: (err) => errors.push(err),
    });
    transport.start();
    input.write(Buffer.alloc(200, 0x61));
    await flushMicrotasks();

    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain("128");
    transport.close();
  });

  it("handles EPIPE gracefully and respects write backpressure (drain)", async () => {
    const input = new PassThrough();
    const written: string[] = [];
    let firstWrite = true;
    let sawBackpressure = false;
    let sawDrain = false;
    const slowOutput = new Writable({
      highWaterMark: 4,
      write(chunk, _enc, cb) {
        written.push(chunk.toString("utf8"));
        if (firstWrite) {
          firstWrite = false;
          setTimeout(cb, 15);
          return;
        }
        cb();
      },
    });
    const origWrite = slowOutput.write.bind(slowOutput);
    slowOutput.write = ((...args: Parameters<typeof origWrite>) => {
      const ok = origWrite(...args);
      if (!ok) sawBackpressure = true;
      return ok;
    }) as typeof slowOutput.write;
    slowOutput.on("drain", () => {
      sawDrain = true;
    });

    const transport = new StdioTransport({
      input,
      output: slowOutput,
      onMessage: () => {},
    });
    transport.start();

    await Promise.all([
      transport.send({ jsonrpc: "2.0", id: 1, result: { n: 1 } }),
      transport.send({ jsonrpc: "2.0", id: 2, result: { n: 2 } }),
    ]);
    expect(sawBackpressure).toBe(true);
    expect(sawDrain).toBe(true);
    expect(written.map((w) => JSON.parse(w).id)).toEqual([1, 2]);

    let closed = false;
    const epipeInput = new PassThrough();
    const epipeOutput = new PassThrough();
    const t2 = new StdioTransport({
      input: epipeInput,
      output: epipeOutput,
      onMessage: () => {},
      onClose: () => {
        closed = true;
      },
    });
    t2.start();
    const epipeErr = Object.assign(new Error("broken pipe"), { code: "EPIPE" });
    epipeOutput.emit("error", epipeErr);
    expect(closed).toBe(true);
  });
});

describe("PressPlot MCP server & 6 curated tools", () => {
  it("negotiates protocol version, lists 6 annotated tools, and suppresses notification replies", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const outChunks: Buffer[] = [];
    output.on("data", (c: Buffer) => outChunks.push(c));

    const server = createPressPlotMcpServer(createTestCore(), { input, output });
    server.start();

    const messages = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 99 } },
      { jsonrpc: "2.0", id: 99, method: "ping" }, // cancelled — no reply!
      { jsonrpc: "2.0", id: 2, method: "ping" },
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      { jsonrpc: "2.0", id: 4, method: "unknown/method" },
    ];
    for (const m of messages) {
      input.write(encodeFrame(m, "ndjson"));
    }
    await flushMicrotasks();
    server.close();

    const responses = Buffer.concat(outChunks)
      .toString("utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as JsonRpcMessage);

    expect(responses.map((r) => r.id)).toEqual([1, 2, 3, 4]);
    expect((responses[0]?.result as { protocolVersion: string }).protocolVersion).toBe("2024-11-05");

    const listed = (responses[2]?.result as { tools: typeof PRESSPLOT_MCP_TOOLS }).tools;
    expect(listed).toHaveLength(6);
    expect(listed.map((t) => t.name)).toEqual([
      "pressplot_render",
      "pressplot_from_data",
      "pressplot_critique",
      "pressplot_recommend",
      "pressplot_themes",
      "pressplot_examples",
    ]);
    for (const tool of listed) {
      expect(tool.inputSchema).toBeDefined();
      expect(typeof tool.annotations.readOnlyHint).toBe("boolean");
      expect(typeof tool.annotations.destructiveHint).toBe("boolean");
      expect(typeof tool.annotations.idempotentHint).toBe("boolean");
      expect(typeof tool.annotations.openWorldHint).toBe("boolean");
    }

    expect(responses[3]?.error?.code).toBe(-32601);
  });

  it("writes compact metadata on outputPath (no inline markup by default) and respects WRITE_DISABLED", async () => {
    const outDir = makeTmpDir();
    const disabledServer = createPressPlotMcpServer(createTestCore());
    const disabledResp = await disabledServer.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "pressplot_render",
        arguments: {
          spec: { type: "bar", title: "Test", data: [{ x: "A", y: 1 }] },
          outputPath: "chart.svg",
        },
      },
    });
    const disabledRes = disabledResp?.result as { content: { text: string }[]; isError?: boolean };
    expect(disabledRes.isError).toBe(true);
    expect(JSON.parse(disabledRes.content[0]!.text).error.code).toBe("WRITE_DISABLED");

    const server = createPressPlotMcpServer(createTestCore(), { outputDir: outDir });
    const resp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "pressplot_render",
        arguments: {
          spec: { type: "bar", title: "Saved chart", data: [{ x: "A", y: 1 }] },
          outputPath: "reports/q4.svg",
        },
      },
    });
    const callRes = resp?.result as { content: { text: string }[]; isError?: boolean };
    expect(callRes.isError).toBeUndefined();
    const payload = JSON.parse(callRes.content[0]!.text) as Record<string, unknown>;
    expect(payload.outputPath).toBe("reports/q4.svg");
    expect(typeof payload.bytes).toBe("number");
    expect(payload.score).toBe(96);
    expect(payload.content).toBeUndefined(); // compact metadata!
    expect(fs.existsSync(path.join(outDir, "reports/q4.svg"))).toBe(true);
  });

  it("attaches sizeWarning when inline markup exceeds 18 KiB without outputPath", async () => {
    const bigSvg = `<svg>${"a".repeat(INLINE_SIZE_WARNING_BYTES + 500)}</svg>`;
    const server = createPressPlotMcpServer(createTestCore(bigSvg));
    const resp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "pressplot_render",
        arguments: {
          spec: { type: "line", title: "Big chart", data: [{ x: 1, y: 2 }] },
        },
      },
    });
    const callRes = resp?.result as { content: { text: string }[] };
    const payload = JSON.parse(callRes.content[0]!.text) as Record<string, unknown>;
    expect(typeof payload.sizeWarning).toBe("string");
    expect(String(payload.sizeWarning)).toContain("18 KiB");
    expect(String(payload.sizeWarning)).toContain("--output-dir");
  });

  it("serves pressplot_from_data, pressplot_critique, pressplot_recommend, pressplot_themes, pressplot_examples", async () => {
    const server = createPressPlotMcpServer(createTestCore());

    const fromCsv = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "pressplot_from_data",
        arguments: { csv: "x,y\nA,1\n", type: "auto", intent: "compare" },
      },
    });
    expect(JSON.parse((fromCsv?.result as { content: { text: string }[] }).content[0]!.text).format).toBe("svg");

    const critique = await server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "pressplot_critique",
        arguments: { spec: { type: "bar", title: "Clean", data: [] } },
      },
    });
    expect(JSON.parse((critique?.result as { content: { text: string }[] }).content[0]!.text).score).toBe(96);

    const rec = await server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "pressplot_recommend",
        arguments: { csv: "x,y\nA,1\n" },
      },
    });
    expect(
      JSON.parse((rec?.result as { content: { text: string }[] }).content[0]!.text).recommendations[0].type,
    ).toBe("bar");

    const themes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "pressplot_themes", arguments: {} },
    });
    expect(JSON.parse((themes?.result as { content: { text: string }[] }).content[0]!.text).themes).toHaveLength(1);

    const examplesList = await server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "pressplot_examples", arguments: { category: "bespoke" } },
    });
    const exData = JSON.parse((examplesList?.result as { content: { text: string }[] }).content[0]!.text);
    expect(exData.examples).toHaveLength(1);
    expect(exData.examples[0].id).toBe("bespoke-chord");
    expect(exData.examples[0].spec).toBeUndefined();

    const singleExample = await server.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "pressplot_examples", arguments: { id: "bespoke-chord" } },
    });
    expect(
      JSON.parse((singleExample?.result as { content: { text: string }[] }).content[0]!.text).example.spec.type,
    ).toBe("chord");
  });
});
