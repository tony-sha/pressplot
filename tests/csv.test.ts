import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/csv/index.js";
import { PressPlotError } from "../src/types/index.js";

describe("parseCsv", () => {
  it("parses RFC 4180 CSV with BOM, CRLF, quoted commas, escaped quotes, and embedded newlines", () => {
    const csv =
      '\uFEFFname,note,value\r\n"Alice, A.","She said ""hi""\nline2",42\r\nBob,plain,7\r\n';
    const res = parseCsv(csv);
    expect(res.headers).toEqual(["name", "note", "value"]);
    expect(res.rowCount).toBe(2);
    expect(res.rows[0]!["name"]).toBe("Alice, A.");
    expect(res.rows[0]!["note"]).toBe('She said "hi"\nline2');
    expect(res.rows[0]!["value"]).toBe("42");
    expect(Object.getPrototypeOf(res.rows[0])).toBeNull();
  });

  it("supports tab and semicolon delimiters", () => {
    const tsv = "a\tb\tc\n1\t2\t3\n";
    expect(parseCsv(tsv, { delimiter: "\t" }).rows[0]!["b"]).toBe("2");

    const semi = "a;b;c\n4;5;6\n";
    expect(parseCsv(semi, { delimiter: ";" }).rows[0]!["c"]).toBe("6");
  });

  it("rejects prototype-pollution headers", () => {
    for (const bad of ["__proto__", "constructor", "prototype"]) {
      expect(() => parseCsv(`${bad},val\n1,2`)).toThrowError(PressPlotError);
      try {
        parseCsv(`${bad},val\n1,2`);
      } catch (err) {
        expect((err as PressPlotError).code).toBe("VALIDATION_ERROR");
      }
    }
  });

  it("rejects unclosed quotes, empty/duplicate headers, and column mismatches with line/column", () => {
    try {
      parseCsv('a,b\n"unclosed,2');
      expect.fail("Should throw");
    } catch (err) {
      const e = err as PressPlotError;
      expect(e.code).toBe("CSV_PARSE_ERROR");
      expect(e.line).toBe(2);
      expect(e.column).toBe(1);
    }

    expect(() => parseCsv("a,\n1,2")).toThrowError(/Empty header/);
    expect(() => parseCsv("a,a\n1,2")).toThrowError(/Duplicate header/);
    expect(() => parseCsv("a,b\n1,2,3")).toThrowError(/Column count mismatch/);
  });

  it("enforces byte, column, cell-length, and row limits", () => {
    expect(() =>
      parseCsv("a,b\n1,2", { maxInputBytes: 4 }),
    ).toThrowError(/exceeds limit/);

    expect(() =>
      parseCsv("a,b,c\n1,2,3", { maxColumns: 2 }),
    ).toThrowError(/column count/);

    expect(() =>
      parseCsv("a,b\nhello,world", { maxCellLength: 3 }),
    ).toThrowError(/maximum length/);

    expect(() =>
      parseCsv("a\n1\n2\n3", { maxRows: 2 }),
    ).toThrowError(/row count/);
  });

  it("handles large valid CSV linearly without ReDoS", () => {
    const lines = ['k,v'];
    for (let i = 0; i < 2000; i++) {
      lines.push(`"item_${i}_""quoted""",${i}`);
    }
    const csv = lines.join("\n");
    const t0 = performance.now();
    const res = parseCsv(csv);
    expect(res.rowCount).toBe(2000);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
