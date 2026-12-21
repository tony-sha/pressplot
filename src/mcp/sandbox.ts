import fs from "node:fs";
import path from "node:path";
import { PressPlotError } from "../types/result.js";

export const DEFAULT_MAX_WRITE_BYTES = 10 * 1024 * 1024; // 10 MiB

const ALLOWED_EXTENSIONS = new Set([".svg", ".html"]);
const WINDOWS_RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

export interface SandboxWriteOptions {
  overwrite?: boolean;
}

export interface SandboxWriteResult {
  outputPath: string;
  absolutePath: string;
  bytes: number;
  overwritten: boolean;
}

/**
 * Fail-closed write sandbox confining MCP file writes strictly inside a
 * configured `--output-dir` root.
 *
 * Security invariants:
 * - Disabled by default (`WRITE_DISABLED`) when no `--output-dir` is supplied.
 * - Rejects non-directory existing `--output-dir` at construction (exit 1).
 * - Rejects `\0`, empty paths, absolute/UNC/Windows drive paths, `..` traversal,
 *   Windows reserved device names, trailing `.`/space, and non-`.svg`/`.html` extensions.
 * - Verifies deepest existing ancestor via `realpathSync` strictly inside `rootReal`.
 * - Re-verifies target directory after `mkdirSync`, rejects leaf symlinks via `lstatSync`,
 *   and opens atomically with `O_NOFOLLOW` + `O_EXCL` (unless `overwrite: true`).
 */
export class WriteSandbox {
  readonly enabled: boolean;
  readonly rootReal: string | null;
  readonly maxWriteBytes: number;

  constructor(outputDir?: string, maxWriteBytes: number = DEFAULT_MAX_WRITE_BYTES) {
    this.maxWriteBytes = maxWriteBytes;
    if (!outputDir || outputDir.trim().length === 0) {
      this.enabled = false;
      this.rootReal = null;
      return;
    }

    const resolved = path.resolve(outputDir);
    if (fs.existsSync(resolved)) {
      const stat = fs.statSync(resolved);
      if (!stat.isDirectory()) {
        throw new PressPlotError(
          "SANDBOX_VIOLATION",
          `Configured --output-dir is not a directory: ${outputDir}`,
          { field: "outputDir" },
        );
      }
    } else {
      fs.mkdirSync(resolved, { recursive: true });
    }

    const real = fs.realpathSync(resolved);
    const realStat = fs.statSync(real);
    if (!realStat.isDirectory()) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Configured --output-dir does not resolve to a directory: ${outputDir}`,
        { field: "outputDir" },
      );
    }

    this.enabled = true;
    this.rootReal = real;
  }

  writeFile(
    rawPath: string,
    content: string,
    options?: SandboxWriteOptions,
  ): SandboxWriteResult {
    if (!this.enabled || this.rootReal === null) {
      throw new PressPlotError(
        "WRITE_DISABLED",
        "File writing is disabled. Restart the MCP server with --output-dir <dir> to enable outputPath writes.",
        { field: "outputPath" },
      );
    }

    const overwrite = options?.overwrite === true;
    const data = Buffer.from(content, "utf8");
    if (data.byteLength > this.maxWriteBytes) {
      throw new PressPlotError(
        "PAYLOAD_TOO_LARGE",
        `Output size (${data.byteLength} bytes) exceeds maximum allowed write size (${this.maxWriteBytes} bytes).`,
        { field: "outputPath" },
      );
    }

    const segments = validateRawPath(rawPath);
    const leaf = segments[segments.length - 1]!;
    const ext = path.extname(leaf).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Extension "${ext || "(none)"}" is not allowed. Only .svg and .html files may be written.`,
        { field: "outputPath" },
      );
    }

    const rootReal = this.rootReal;
    const rootPrefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
    const candidate = path.resolve(rootReal, ...segments);

    if (!candidate.startsWith(rootPrefix)) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Resolved path escapes or equals output directory root: "${rawPath}"`,
        { field: "outputPath" },
      );
    }

    // 1. Resolve deepest existing ancestor directory and verify confinement.
    const targetDir = path.dirname(candidate);
    let ancestor = targetDir;
    const missingSegments: string[] = [];
    while (true) {
      let exists = false;
      try {
        const lstat = fs.lstatSync(ancestor);
        exists = true;
        if (lstat.isSymbolicLink()) {
          // Verify symlink target exists and remains inside rootReal (broken symlink rejected).
          const resolvedLink = fs.realpathSync(ancestor);
          if (resolvedLink !== rootReal && !resolvedLink.startsWith(rootPrefix)) {
            throw new PressPlotError(
              "SANDBOX_VIOLATION",
              `Directory symlink escapes output directory root: "${rawPath}"`,
              { field: "outputPath" },
            );
          }
        }
      } catch (err) {
        if (err instanceof PressPlotError) throw err;
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "ENOENT") {
          throw new PressPlotError(
            "SANDBOX_VIOLATION",
            `Cannot inspect directory for "${rawPath}": ${(err as Error).message}`,
            { field: "outputPath", cause: err },
          );
        }
      }

      if (exists) {
        break;
      }

      const parent = path.dirname(ancestor);
      if (parent === ancestor) {
        throw new PressPlotError(
          "SANDBOX_VIOLATION",
          `Cannot resolve parent directory for "${rawPath}"`,
          { field: "outputPath" },
        );
      }
      missingSegments.unshift(path.basename(ancestor));
      ancestor = parent;
    }

    let ancestorReal: string;
    try {
      ancestorReal = fs.realpathSync(ancestor);
    } catch (err) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Cannot resolve real path for "${rawPath}": ${(err as Error).message}`,
        { field: "outputPath", cause: err },
      );
    }

    if (ancestorReal !== rootReal && !ancestorReal.startsWith(rootPrefix)) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Ancestor directory escapes output directory root: "${rawPath}"`,
        { field: "outputPath" },
      );
    }

    const rebuiltTargetDir = path.resolve(ancestorReal, ...missingSegments);
    const rebuiltCandidate = path.resolve(rebuiltTargetDir, leaf);
    if (!rebuiltCandidate.startsWith(rootPrefix)) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Target path escapes output directory root: "${rawPath}"`,
        { field: "outputPath" },
      );
    }

    // 2. Create missing subdirectories inside the verified root.
    if (missingSegments.length > 0) {
      fs.mkdirSync(rebuiltTargetDir, { recursive: true });
    }

    // 3. Re-verify target directory real path after mkdir.
    const verifiedDirReal = fs.realpathSync(rebuiltTargetDir);
    if (verifiedDirReal !== rootReal && !verifiedDirReal.startsWith(rootPrefix)) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Target directory escapes output directory root after creation: "${rawPath}"`,
        { field: "outputPath" },
      );
    }

    const finalPath = path.join(verifiedDirReal, leaf);
    if (!finalPath.startsWith(rootPrefix)) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Final path escapes or equals output directory root: "${rawPath}"`,
        { field: "outputPath" },
      );
    }

    // 4. Reject existing leaf symlinks or non-regular files, enforce overwrite flag.
    let existed = false;
    try {
      const leafStat = fs.lstatSync(finalPath);
      existed = true;
      if (leafStat.isSymbolicLink()) {
        throw new PressPlotError(
          "SANDBOX_VIOLATION",
          `Refusing to write through symbolic link: "${rawPath}"`,
          { field: "outputPath" },
        );
      }
      if (!leafStat.isFile()) {
        throw new PressPlotError(
          "SANDBOX_VIOLATION",
          `Target path exists and is not a regular file: "${rawPath}"`,
          { field: "outputPath" },
        );
      }
      if (!overwrite) {
        throw new PressPlotError(
          "FILE_EXISTS",
          `Target file already exists: "${rawPath}". Pass overwrite: true to replace it.`,
          { field: "outputPath" },
        );
      }
    } catch (err) {
      if (err instanceof PressPlotError) throw err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") {
        throw new PressPlotError(
          "SANDBOX_VIOLATION",
          `Failed to inspect target file "${rawPath}": ${(err as Error).message}`,
          { field: "outputPath", cause: err },
        );
      }
    }

    // 5. Atomic open with O_NOFOLLOW (guards symlink-swap TOCTOU) and O_EXCL/O_TRUNC.
    const noFollowFlag = fs.constants.O_NOFOLLOW ?? 0;
    const openFlags =
      fs.constants.O_WRONLY |
      fs.constants.O_CREAT |
      (overwrite ? fs.constants.O_TRUNC : fs.constants.O_EXCL) |
      noFollowFlag;

    let fd: number;
    try {
      fd = fs.openSync(finalPath, openFlags, 0o644);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EEXIST") {
        throw new PressPlotError(
          "FILE_EXISTS",
          `Target file already exists: "${rawPath}". Pass overwrite: true to replace it.`,
          { field: "outputPath", cause: err },
        );
      }
      if (code === "ELOOP") {
        throw new PressPlotError(
          "SANDBOX_VIOLATION",
          `Refusing to follow symbolic link (ELOOP): "${rawPath}"`,
          { field: "outputPath", cause: err },
        );
      }
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Failed to open output file "${rawPath}": ${(err as Error).message}`,
        { field: "outputPath", cause: err },
      );
    }

    try {
      fs.writeFileSync(fd, data);
    } finally {
      fs.closeSync(fd);
    }

    const relativePosix = path.relative(rootReal, finalPath).split(path.sep).join("/");
    return {
      outputPath: relativePosix,
      absolutePath: finalPath,
      bytes: data.byteLength,
      overwritten: existed && overwrite,
    };
  }
}

function validateRawPath(rawPath: string): string[] {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    throw new PressPlotError(
      "SANDBOX_VIOLATION",
      "outputPath must be a non-empty relative path.",
      { field: "outputPath" },
    );
  }
  if (rawPath.includes("\0")) {
    throw new PressPlotError(
      "SANDBOX_VIOLATION",
      "outputPath must not contain null bytes.",
      { field: "outputPath" },
    );
  }
  if (rawPath.startsWith("\\\\") || rawPath.startsWith("//")) {
    throw new PressPlotError(
      "SANDBOX_VIOLATION",
      `UNC paths are forbidden in outputPath: "${rawPath}"`,
      { field: "outputPath" },
    );
  }
  if (/^[a-zA-Z]:/.test(rawPath)) {
    throw new PressPlotError(
      "SANDBOX_VIOLATION",
      `Windows drive-prefixed paths are forbidden in outputPath: "${rawPath}"`,
      { field: "outputPath" },
    );
  }
  if (path.win32.isAbsolute(rawPath) || path.isAbsolute(rawPath)) {
    throw new PressPlotError(
      "SANDBOX_VIOLATION",
      `Absolute paths are forbidden in outputPath: "${rawPath}"`,
      { field: "outputPath" },
    );
  }
  if (rawPath.endsWith("/") || rawPath.endsWith("\\")) {
    throw new PressPlotError(
      "SANDBOX_VIOLATION",
      `outputPath must point to a file, not a directory: "${rawPath}"`,
      { field: "outputPath" },
    );
  }

  const rawSegments = rawPath.split(/[\\/]+/);
  const cleaned: string[] = [];
  for (const seg of rawSegments) {
    if (seg.length === 0) continue;
    if (seg === ".") continue;
    if (seg === "..") {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Parent directory traversal ("..") is forbidden in outputPath: "${rawPath}"`,
        { field: "outputPath" },
      );
    }
    if (seg.endsWith(".") || seg.endsWith(" ")) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Path segments must not end with a trailing dot or space: "${seg}"`,
        { field: "outputPath" },
      );
    }
    if (WINDOWS_RESERVED_NAME_RE.test(seg)) {
      throw new PressPlotError(
        "SANDBOX_VIOLATION",
        `Windows reserved device name is forbidden in outputPath: "${seg}"`,
        { field: "outputPath" },
      );
    }
    cleaned.push(seg);
  }

  if (cleaned.length === 0) {
    throw new PressPlotError(
      "SANDBOX_VIOLATION",
      `outputPath must point to a file strictly inside output directory: "${rawPath}"`,
      { field: "outputPath" },
    );
  }

  return cleaned;
}
