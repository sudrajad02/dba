import { describe, expect, it } from "vitest";
import {
  formatCellValue,
  formatCsv,
  formatInsertSql,
  formatJson,
  formatSqlLiteral,
  formatTsv,
  parseClipboardMatrix,
  quoteSqlIdent,
} from "../gridFormatters";

describe("gridFormatters", () => {
  it("quotes SQL identifiers per engine with proper escaping", () => {
    expect(quoteSqlIdent('user"name', "postgres")).toBe('"user""name"');
    expect(quoteSqlIdent("col`1", "mysql")).toBe("`col``1`");
    expect(quoteSqlIdent("weird]col", "mssql")).toBe("[weird]]col]");
  });

  it("formats cell values and SQL literals safely", () => {
    expect(formatCellValue(null)).toBe("NULL");
    expect(formatCellValue({ a: 1 })).toBe('{"a":1}');
    expect(formatSqlLiteral(null)).toBe("NULL");
    expect(formatSqlLiteral(Number.NaN)).toBe("NULL");
    expect(formatSqlLiteral(true)).toBe("TRUE");
    expect(formatSqlLiteral("O'Reilly")).toBe("'O''Reilly'");
  });

  it("formats CSV, TSV, JSON, and INSERT SQL outputs", () => {
    const cols = ["id", "note"];
    const rows = [
      [1, 'hello, "world"'],
      [2, null],
    ];

    expect(formatCsv(rows, cols, true)).toBe(
      'id,note\n1,"hello, ""world"""\n2,'
    );
    expect(formatTsv([[1, "a\tb\nc"]], cols, true)).toBe("id\tnote\n1\ta b c");
    expect(JSON.parse(formatJson([[1, "ok"]], cols))).toEqual({
      id: 1,
      note: "ok",
    });

    const insertSql = formatInsertSql("users", "public", "postgres", [[1, "Ana"]], cols);
    expect(insertSql).toBe(
      'INSERT INTO "public"."users" ("id", "note") VALUES (1, \'Ana\');'
    );
  });

  it("parses clipboard TSV text into a 2D matrix", () => {
    expect(parseClipboardMatrix("")).toEqual([]);
    expect(parseClipboardMatrix("hello")).toEqual([["hello"]]);
    expect(parseClipboardMatrix("a\nb\nc\n")).toEqual([["a"], ["b"], ["c"]]);
    expect(parseClipboardMatrix("1\tfoo\r\n2\tbar\r\n")).toEqual([
      ["1", "foo"],
      ["2", "bar"],
    ]);
    expect(parseClipboardMatrix("\n")).toEqual([[""], [""]]);
  });
});
