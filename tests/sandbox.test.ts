import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_MAX_WRITE_BYTES, WriteSandbox } from "../src/mcp/sandbox.js";
import { PressPlotError } from "../src/types/result.js";

const tempDirs: string[] = [];
function makeTmpDir(prefix = "pressplot-sandbox-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function expectCode(fn: () => unknown, expectedCode: PressPlotError["code"]): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(PressPlotError);
    expect((err as PressPlotError).code).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected PressPlotError(${expectedCode}), but call succeeded`);
}

describe("WriteSandbox security invariants", () => {
  it("fails closed with WRITE_DISABLED when no --output-dir is configured", () => {
    const sandbox = new WriteSandbox();
    expect(sandbox.enabled).toBe(false);
    expect(sandbox.rootReal).toBeNull();
    expectCode(() => sandbox.writeFile("chart.svg", "<svg/>"), "WRITE_DISABLED");
  });

  it("fails closed at construction if --output-dir exists and is not a directory", () => {
    const dir = makeTmpDir();
    const regularFile = path.join(dir, "not-a-dir.txt");
    fs.writeFileSync(regularFile, "hello", "utf8");
    expectCode(() => new WriteSandbox(regularFile), "SANDBOX_VIOLATION");
  });

  it("creates missing --output-dir and writes valid .svg/.html with UTF-8 CJK/emoji", () => {
    const base = makeTmpDir();
    const outDir = path.join(base, "charts");
    const sandbox = new WriteSandbox(outDir);
    expect(sandbox.enabled).toBe(true);
    expect(sandbox.rootReal).toBe(fs.realpathSync(outDir));

    const payload = `<svg><title>延迟骤降 62% 🚀</title></svg>`;
    const res = sandbox.writeFile("nested/report.SVG", payload);
    expect(res.outputPath).toBe("nested/report.SVG");
    expect(res.bytes).toBe(Buffer.byteLength(payload, "utf8"));
    expect(res.overwritten).toBe(false);
    expect(fs.readFileSync(res.absolutePath, "utf8")).toBe(payload);

    const htmlRes = sandbox.writeFile("page.html", "<!doctype html><p>ok</p>");
    expect(htmlRes.outputPath).toBe("page.html");
  });

  it("enforces overwrite: false by default (FILE_EXISTS) and allows overwrite: true", () => {
    const outDir = makeTmpDir();
    const sandbox = new WriteSandbox(outDir);
    sandbox.writeFile("chart.svg", "<svg>v1</svg>");

    expectCode(() => sandbox.writeFile("chart.svg", "<svg>v2</svg>"), "FILE_EXISTS");
    expectCode(
      () => sandbox.writeFile("chart.svg", "<svg>v2</svg>", { overwrite: false }),
      "FILE_EXISTS",
    );

    const updated = sandbox.writeFile("chart.svg", "<svg>v2</svg>", { overwrite: true });
    expect(updated.overwritten).toBe(true);
    expect(fs.readFileSync(updated.absolutePath, "utf8")).toBe("<svg>v2</svg>");
  });

  it("rejects parent traversal (../) and absolute/UNC/Windows drive paths", () => {
    const outDir = makeTmpDir();
    const sandbox = new WriteSandbox(outDir);
    const badPaths = [
      "../escape.svg",
      "sub/../../escape.svg",
      "..\\escape.svg",
      "/etc/passwd.svg",
      path.join(outDir, "inside-but-absolute.svg"),
      "\\\\server\\share\\file.svg",
      "//server/share/file.svg",
      "C:\\temp\\chart.svg",
      "C:/temp/chart.svg",
    ];
    for (const p of badPaths) {
      expectCode(() => sandbox.writeFile(p, "<svg/>"), "SANDBOX_VIOLATION");
    }
  });

  it("rejects empty paths, null bytes, === rootReal, trailing dots/spaces, and trailing slashes", () => {
    const outDir = makeTmpDir();
    const sandbox = new WriteSandbox(outDir);
    const badPaths = [
      "",
      "   ",
      ".",
      "./",
      "chart.svg\0.png",
      "chart.svg/",
      "chart.svg\\",
      "chart.svg.",
      "chart.svg ",
      "dir./chart.svg",
      "dir /chart.svg",
    ];
    for (const p of badPaths) {
      expectCode(() => sandbox.writeFile(p, "<svg/>"), "SANDBOX_VIOLATION");
    }
  });

  it("rejects Windows reserved device names across all segments", () => {
    const outDir = makeTmpDir();
    const sandbox = new WriteSandbox(outDir);
    const reserved = [
      "CON.svg",
      "prn.html",
      "AUX.svg",
      "nul.svg",
      "COM1.svg",
      "com9.html",
      "LPT1.svg",
      "lpt9.html",
      "sub/CON/chart.svg",
      "sub/aux.dir/chart.svg",
    ];
    for (const p of reserved) {
      expectCode(() => sandbox.writeFile(p, "<svg/>"), "SANDBOX_VIOLATION");
    }
  });

  it("strictly allowlists .svg and .html extensions (case-insensitive)", () => {
    const outDir = makeTmpDir();
    const sandbox = new WriteSandbox(outDir);
    const disallowed = [
      "script.js",
      "readme.md",
      "image.png",
      "noext",
      "chart.svg.txt",
      "page.htm",
      "evil.xhtml",
    ];
    for (const p of disallowed) {
      expectCode(() => sandbox.writeFile(p, "data"), "SANDBOX_VIOLATION");
    }
  });

  it("rejects directory symlinks escaping rootReal (existing and nested non-existent)", () => {
    const outDir = makeTmpDir("pressplot-root-");
    const outsideDir = makeTmpDir("pressplot-outside-");
    const linkPath = path.join(outDir, "escape-link");
    fs.symlinkSync(outsideDir, linkPath, "dir");

    const sandbox = new WriteSandbox(outDir);
    expectCode(() => sandbox.writeFile("escape-link/evil.svg", "<svg/>"), "SANDBOX_VIOLATION");
    expectCode(
      () => sandbox.writeFile("escape-link/new-sub/evil.svg", "<svg/>"),
      "SANDBOX_VIOLATION",
    );
    expect(fs.readdirSync(outsideDir)).toEqual([]);
  });

  it("rejects broken directory symlinks", () => {
    const outDir = makeTmpDir();
    fs.symlinkSync(path.join(outDir, "missing-target"), path.join(outDir, "broken-link"), "dir");
    const sandbox = new WriteSandbox(outDir);
    expectCode(() => sandbox.writeFile("broken-link/chart.svg", "<svg/>"), "SANDBOX_VIOLATION");
  });

  it("rejects leaf symlinks on both overwrite: false and overwrite: true (O_NOFOLLOW)", () => {
    const outDir = makeTmpDir("pressplot-leaf-root-");
    const outsideDir = makeTmpDir("pressplot-leaf-out-");
    const victim = path.join(outsideDir, "victim.svg");
    fs.writeFileSync(victim, "<svg>original</svg>", "utf8");

    const leafLink = path.join(outDir, "link.svg");
    fs.symlinkSync(victim, leafLink, "file");

    const sandbox = new WriteSandbox(outDir);
    expectCode(() => sandbox.writeFile("link.svg", "<svg>pwn</svg>"), "SANDBOX_VIOLATION");
    expectCode(
      () => sandbox.writeFile("link.svg", "<svg>pwn</svg>", { overwrite: true }),
      "SANDBOX_VIOLATION",
    );
    expect(fs.readFileSync(victim, "utf8")).toBe("<svg>original</svg>");
  });

  it("enforces 10 MiB maximum write byte limit", () => {
    const outDir = makeTmpDir();
    const sandbox = new WriteSandbox(outDir);
    expect(DEFAULT_MAX_WRITE_BYTES).toBe(10 * 1024 * 1024);

    const oversized = "a".repeat(DEFAULT_MAX_WRITE_BYTES + 1);
    expectCode(() => sandbox.writeFile("huge.svg", oversized), "PAYLOAD_TOO_LARGE");

    // Multi-byte UTF-8 check: 4 bytes per emoji pushes byteLength over limit
    const smallSandbox = new WriteSandbox(outDir, 10);
    expectCode(() => smallSandbox.writeFile("emoji.svg", "🚀🚀🚀"), "PAYLOAD_TOO_LARGE");
  });
});
