export interface ParsedCliArgs {
  command: string | null;
  positionals: string[];
  flags: Map<string, string | boolean>;
}

const BOOLEAN_FLAGS = new Set([
  "help",
  "h",
  "version",
  "v",
  "adaptive",
  "strict",
  "json",
  "pairs",
  "overwrite",
]);

const SHORT_ALIASES: Record<string, string> = {
  o: "output",
  h: "help",
  v: "version",
};

/**
 * Lightweight zero-dependency CLI argument parser supporting:
 * `--flag value`, `--flag=value`, `-o file`, `--bool`, and `--` end-of-options.
 */
export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  let command: string | null = null;
  let endOfFlags = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;

    if (endOfFlags) {
      if (command === null) command = token;
      else positionals.push(token);
      continue;
    }

    if (token === "--") {
      endOfFlags = true;
      continue;
    }

    // Standalone "-" means stdin positional argument.
    if (token === "-") {
      if (command === null) command = token;
      else positionals.push(token);
      continue;
    }

    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        const key = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        flags.set(key, val);
        continue;
      }
      const key = token.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        flags.set(key, true);
        continue;
      }
      const next = argv[i + 1];
      if (next !== undefined && (next === "-" || !next.startsWith("--"))) {
        flags.set(key, next);
        i++;
      } else {
        flags.set(key, true);
      }
      continue;
    }

    if (token.startsWith("-") && token.length === 2) {
      const shortKey = token.slice(1);
      const mapped = SHORT_ALIASES[shortKey] ?? shortKey;
      if (BOOLEAN_FLAGS.has(shortKey) || BOOLEAN_FLAGS.has(mapped)) {
        flags.set(mapped, true);
        continue;
      }
      const next = argv[i + 1];
      if (next !== undefined) {
        flags.set(mapped, next);
        i++;
      } else {
        flags.set(mapped, true);
      }
      continue;
    }

    if (command === null) {
      command = token;
    } else {
      positionals.push(token);
    }
  }

  return { command, positionals, flags };
}

export function getStringFlag(parsed: ParsedCliArgs, name: string): string | undefined {
  const val = parsed.flags.get(name);
  return typeof val === "string" ? val : undefined;
}

export function getBoolFlag(parsed: ParsedCliArgs, name: string): boolean {
  return parsed.flags.get(name) === true;
}

export function getNumberFlag(parsed: ParsedCliArgs, name: string): number | undefined {
  const val = parsed.flags.get(name);
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return NaN;
  return Number(trimmed);
}
