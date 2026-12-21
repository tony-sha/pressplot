export type TimeGranularity =
  | "year"
  | "quarter"
  | "month"
  | "day"
  | "datetime";

export interface ParsedTime {
  ms: number;
  granularity: TimeGranularity;
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  quarter: number; // 1..4
  raw: string;
}

const YEAR_RE = /^(\d{4})$/;
const QUARTER_RE = /^(\d{4})-Q([1-4])$/i;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const RFC3339_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?([Zz]|([+-])(\d{2}):(\d{2}))$/;

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function isValidUtcDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Pure-UTC ISO-8601 / RFC 3339 parser.
 * Accepts:
 * - `YYYY`
 * - `YYYY-Q[1-4]`
 * - `YYYY-MM`
 * - `YYYY-MM-DD`
 * - RFC 3339 timestamps with explicit `Z` or `±HH:MM` offset
 *
 * Rejects ambiguous locale formats (e.g. `"03/04/2025"`, `"2025-03-01 00:00:00"`
 * without timezone offset) so they are treated as plain category labels.
 */
export function parseIsoTime(input: unknown): ParsedTime | null {
  if (typeof input !== "string") return null;
  const s = input.trim();
  if (s.length === 0) return null;

  let m = YEAR_RE.exec(s);
  if (m) {
    const year = Number(m[1]);
    if (year < 1000 || year > 9999) return null;
    const ms = Date.UTC(year, 0, 1);
    return { ms, granularity: "year", year, month: 1, day: 1, quarter: 1, raw: s };
  }

  m = QUARTER_RE.exec(s);
  if (m) {
    const year = Number(m[1]);
    const quarter = Number(m[2]);
    if (year < 1000 || year > 9999) return null;
    const month = (quarter - 1) * 3 + 1;
    const ms = Date.UTC(year, month - 1, 1);
    return { ms, granularity: "quarter", year, month, day: 1, quarter, raw: s };
  }

  m = MONTH_RE.exec(s);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (!isValidUtcDate(year, month, 1)) return null;
    const quarter = Math.floor((month - 1) / 3) + 1;
    const ms = Date.UTC(year, month - 1, 1);
    return { ms, granularity: "month", year, month, day: 1, quarter, raw: s };
  }

  m = DAY_RE.exec(s);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (!isValidUtcDate(year, month, day)) return null;
    const quarter = Math.floor((month - 1) / 3) + 1;
    const ms = Date.UTC(year, month - 1, day);
    return { ms, granularity: "day", year, month, day, quarter, raw: s };
  }

  m = RFC3339_RE.exec(s);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    const second = m[6] !== undefined ? Number(m[6]) : 0;
    const fracStr = m[7] ?? "";
    const millis =
      fracStr.length > 0 ? Number(fracStr.slice(0, 3).padEnd(3, "0")) : 0;

    if (!isValidUtcDate(year, month, day)) return null;
    if (hour > 23 || minute > 59 || second > 59) return null;

    let offsetMinutes = 0;
    const tz = m[8]!;
    if (tz !== "Z" && tz !== "z") {
      const sign = m[9] === "-" ? -1 : 1;
      const offH = Number(m[10]);
      const offM = Number(m[11]);
      if (offH > 23 || offM > 59) return null;
      offsetMinutes = sign * (offH * 60 + offM);
    }

    const utcMs =
      Date.UTC(year, month - 1, day, hour, minute, second, millis) -
      offsetMinutes * 60_000;
    const d = new Date(utcMs);
    const utcMonth = d.getUTCMonth() + 1;
    const quarter = Math.floor((utcMonth - 1) / 3) + 1;

    return {
      ms: utcMs,
      granularity: "datetime",
      year: d.getUTCFullYear(),
      month: utcMonth,
      day: d.getUTCDate(),
      quarter,
      raw: s,
    };
  }

  return null;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Pure-UTC tick formatter (zero local timezone or Intl drift).
 */
export function formatTimeTick(
  ms: number,
  granularity: TimeGranularity,
  spanMs?: number,
): string {
  const d = new Date(ms);
  const year = d.getUTCFullYear();
  const monthIdx = d.getUTCMonth();
  const monthName = MONTH_SHORT[monthIdx] ?? "Jan";
  const day = d.getUTCDate();

  switch (granularity) {
    case "year":
      return String(year);
    case "quarter": {
      const q = Math.floor(monthIdx / 3) + 1;
      return `Q${q} ${year}`;
    }
    case "month":
      return `${monthName} ${year}`;
    case "day":
      if (spanMs !== undefined && spanMs > 365 * 86_400_000) {
        return `${monthName} ${year}`;
      }
      return `${monthName} ${day}`;
    case "datetime": {
      if (spanMs !== undefined && spanMs > 2 * 86_400_000) {
        return `${monthName} ${day}`;
      }
      return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
    }
  }
}

const GRANULARITY_RANK: ReadonlyMap<TimeGranularity, number> = new Map([
  ["year", 0],
  ["quarter", 1],
  ["month", 2],
  ["day", 3],
  ["datetime", 4],
]);

/**
 * Checks whether all non-null values in a column parse as strict ISO-8601 UTC times.
 */
export function detectTimeColumn(values: readonly unknown[]): {
  isTime: boolean;
  granularity: TimeGranularity | null;
} {
  let count = 0;
  let finest: TimeGranularity | null = null;
  let finestRank = -1;

  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined || v === "") continue;
    const parsed = parseIsoTime(v);
    if (!parsed) {
      return { isTime: false, granularity: null };
    }
    count++;
    const rank = GRANULARITY_RANK.get(parsed.granularity) ?? 0;
    if (rank > finestRank) {
      finestRank = rank;
      finest = parsed.granularity;
    }
  }

  return count > 0
    ? { isTime: true, granularity: finest }
    : { isTime: false, granularity: null };
}
