import { PressPlotError } from "../types/index.js";
import type { CsvParseOptions, CsvParseResult, DataRow } from "../types/index.js";

const DEFAULT_MAX_INPUT_BYTES = 2_097_152;
const DEFAULT_MAX_COLUMNS = 128;
const DEFAULT_MAX_CELL_LENGTH = 8_192;
const DEFAULT_MAX_ROWS = 10_000;

const FORBIDDEN_HEADERS = new Set(["__proto__", "constructor", "prototype"]);

function computeUtf8ByteLength(input: string): number {
  let bytes = 0;
  const len = input.length;
  for (let i = 0; i < len; i++) {
    const code = input.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < len) {
        const next = input.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
          continue;
        }
      }
      bytes += 3; // lone surrogate encoded as U+FFFD
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Zero-regex O(n) RFC 4180 CSV state-machine parser.
 *
 * - Strips leading UTF-8 BOM (`\uFEFF`).
 * - Supports `delimiter?: "," | "\t" | ";"`.
 * - Enforces byte, column, cell-length, and row limits.
 * - Rejects unclosed quotes, empty/duplicate headers, mismatched column counts,
 *   and prototype-pollution headers (`__proto__`, `constructor`, `prototype`).
 * - Constructs every row via `Object.create(null)`.
 */
export function parseCsv(
  input: string,
  options?: CsvParseOptions,
): CsvParseResult {
  const delimiter = options?.delimiter ?? ",";
  if (delimiter !== "," && delimiter !== "\t" && delimiter !== ";") {
    throw new PressPlotError(
      "CSV_PARSE_ERROR",
      `Unsupported CSV delimiter: ${String(delimiter)}. Expected ",", "\\t", or ";".`,
      { field: "delimiter" },
    );
  }

  const maxInputBytes = options?.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  const maxColumns = options?.maxColumns ?? DEFAULT_MAX_COLUMNS;
  const maxCellLength = options?.maxCellLength ?? DEFAULT_MAX_CELL_LENGTH;
  const maxRows = options?.maxRows ?? DEFAULT_MAX_ROWS;
  const hasHeader = options?.hasHeader ?? true;
  const trimHeaders = options?.trimHeaders ?? true;

  const byteLen = computeUtf8ByteLength(input);
  if (byteLen > maxInputBytes) {
    throw new PressPlotError(
      "PAYLOAD_TOO_LARGE",
      `CSV payload size (${byteLen} bytes) exceeds limit of ${maxInputBytes} bytes.`,
    );
  }

  // Strip leading UTF-8 BOM
  let pos = 0;
  if (input.length > 0 && input.charCodeAt(0) === 0xfeff) {
    pos = 1;
  }

  const len = input.length;
  const records: Array<{ cells: string[]; line: number }> = [];
  const delimCode = delimiter.charCodeAt(0);

  let line = 1;
  let column = 1;
  let recordStartLine = 1;
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let quoteStartLine = 1;
  let quoteStartColumn = 1;
  let fieldStarted = false;
  let afterClosingQuote = false;
  let hasContentInRecord = false;

  const pushCell = (): void => {
    if (cells.length >= maxColumns) {
      throw new PressPlotError(
        "CSV_PARSE_ERROR",
        `Row at line ${recordStartLine} exceeds maximum column count (${maxColumns}).`,
        { line: recordStartLine, column },
      );
    }
    cells.push(cell);
    cell = "";
    fieldStarted = false;
    afterClosingQuote = false;
  };

  const appendChar = (ch: string): void => {
    if (cell.length >= maxCellLength) {
      throw new PressPlotError(
        "CSV_PARSE_ERROR",
        `Cell at line ${line}, column ${column} exceeds maximum length (${maxCellLength}).`,
        { line, column },
      );
    }
    cell += ch;
  };

  const pushRecord = (): void => {
    pushCell();
    // Skip trailing empty blank line
    if (cells.length === 1 && cells[0] === "" && !hasContentInRecord) {
      cells = [];
      return;
    }
    const maxAllowedRecords = hasHeader ? maxRows + 1 : maxRows;
    if (records.length >= maxAllowedRecords) {
      throw new PressPlotError(
        "CSV_PARSE_ERROR",
        `CSV exceeds maximum data row count (${maxRows}).`,
        { line: recordStartLine, column: 1 },
      );
    }
    records.push({ cells, line: recordStartLine });
    cells = [];
    hasContentInRecord = false;
  };

  while (pos < len) {
    const code = input.charCodeAt(pos);

    if (inQuotes) {
      if (code === 0x22) {
        // Double quote inside quoted field
        if (pos + 1 < len && input.charCodeAt(pos + 1) === 0x22) {
          appendChar('"');
          pos += 2;
          column += 2;
          continue;
        }
        inQuotes = false;
        afterClosingQuote = true;
        pos++;
        column++;
        continue;
      }

      if (code === 0x0d) {
        if (pos + 1 < len && input.charCodeAt(pos + 1) === 0x0a) {
          appendChar("\n");
          pos += 2;
        } else {
          appendChar("\n");
          pos++;
        }
        line++;
        column = 1;
        continue;
      }

      if (code === 0x0a) {
        appendChar("\n");
        pos++;
        line++;
        column = 1;
        continue;
      }

      appendChar(input.charAt(pos));
      pos++;
      column++;
      continue;
    }

    // Outside quotes
    if (code === delimCode) {
      hasContentInRecord = true;
      pushCell();
      pos++;
      column++;
      continue;
    }

    if (code === 0x0d || code === 0x0a) {
      pushRecord();
      if (code === 0x0d && pos + 1 < len && input.charCodeAt(pos + 1) === 0x0a) {
        pos += 2;
      } else {
        pos++;
      }
      line++;
      column = 1;
      recordStartLine = line;
      continue;
    }

    if (code === 0x22) {
      if (!fieldStarted && cell.length === 0) {
        inQuotes = true;
        fieldStarted = true;
        hasContentInRecord = true;
        quoteStartLine = line;
        quoteStartColumn = column;
        pos++;
        column++;
        continue;
      }
      throw new PressPlotError(
        "CSV_PARSE_ERROR",
        `Unexpected quote inside unquoted field at line ${line}, column ${column}.`,
        { line, column },
      );
    }

    if (afterClosingQuote) {
      throw new PressPlotError(
        "CSV_PARSE_ERROR",
        `Unexpected character after closing quote at line ${line}, column ${column}.`,
        { line, column },
      );
    }

    fieldStarted = true;
    hasContentInRecord = true;
    appendChar(input.charAt(pos));
    pos++;
    column++;
  }

  if (inQuotes) {
    throw new PressPlotError(
      "CSV_PARSE_ERROR",
      `Unclosed quoted field starting at line ${quoteStartLine}, column ${quoteStartColumn}.`,
      { line: quoteStartLine, column: quoteStartColumn },
    );
  }

  if (hasContentInRecord || cells.length > 0) {
    pushRecord();
  }

  if (records.length === 0) {
    throw new PressPlotError("EMPTY_DATA", "CSV input contains no rows.");
  }

  const warnings: string[] = [];
  let headers: string[];
  let dataStartIdx: number;

  if (hasHeader) {
    const headerRec = records[0]!;
    headers = [];
    const seen = new Set<string>();

    for (let c = 0; c < headerRec.cells.length; c++) {
      const rawName = headerRec.cells[c]!;
      const name = trimHeaders ? rawName.trim() : rawName;

      if (name.length === 0) {
        throw new PressPlotError(
          "CSV_PARSE_ERROR",
          `Empty header at line ${headerRec.line}, column ${c + 1}.`,
          { line: headerRec.line, column: c + 1 },
        );
      }

      if (FORBIDDEN_HEADERS.has(name)) {
        throw new PressPlotError(
          "VALIDATION_ERROR",
          `Forbidden header name "${name}" at line ${headerRec.line}, column ${c + 1}.`,
          { line: headerRec.line, column: c + 1, field: name },
        );
      }

      if (seen.has(name)) {
        throw new PressPlotError(
          "CSV_PARSE_ERROR",
          `Duplicate header "${name}" at line ${headerRec.line}, column ${c + 1}.`,
          { line: headerRec.line, column: c + 1, field: name },
        );
      }

      seen.add(name);
      headers.push(name);
    }
    dataStartIdx = 1;
  } else {
    const colCount = records[0]!.cells.length;
    headers = [];
    for (let c = 0; c < colCount; c++) {
      headers.push(`col_${c + 1}`);
    }
    dataStartIdx = 0;
  }

  const expectedCols = headers.length;
  const rows: DataRow[] = [];

  for (let r = dataStartIdx; r < records.length; r++) {
    const rec = records[r]!;
    if (rec.cells.length !== expectedCols) {
      throw new PressPlotError(
        "CSV_PARSE_ERROR",
        `Column count mismatch at line ${rec.line}: expected ${expectedCols}, found ${rec.cells.length}.`,
        { line: rec.line, column: rec.cells.length + 1 },
      );
    }

    const row = Object.create(null) as DataRow;
    for (let c = 0; c < expectedCols; c++) {
      row[headers[c]!] = rec.cells[c]!;
    }
    rows.push(row);
  }

  if (rows.length === 0) {
    throw new PressPlotError(
      "EMPTY_DATA",
      "CSV input contains a header row but no data rows.",
    );
  }

  return {
    headers,
    rows,
    rowCount: rows.length,
    columnCount: expectedCols,
    delimiter,
    warnings,
  };
}
