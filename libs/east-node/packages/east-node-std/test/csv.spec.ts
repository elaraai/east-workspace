/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { describe, test as unitTest } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BlobType, BooleanType, DateTimeType, FloatType, IntegerType,
    NeverType, NullType, OptionType, StringType, StructType, VariantType,
    East, printType, some, none, csvParseOptionsToValue,
    type CsvParseOptions, type StructType as StructTypeT,
} from "@elaraai/east";
import { describeEast, Assert, Csv, FileSystem, NodePlatform } from "@elaraai/east-node-std";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as ex from "./csv.examples.js";

const EMPTY_CSV_PATH = join(tmpdir(), "csv-empty.csv");
const BOM_ONLY_PATH = join(tmpdir(), "csv-bom-only.csv");
const BOM_DATA_PATH = join(tmpdir(), "csv-bom-data.csv");
const UTF8_HEADER_PATH = join(tmpdir(), "csv-bad-utf8-header.csv");
const UTF8_ROW_PATH = join(tmpdir(), "csv-bad-utf8-row.csv");
const SPLIT_UTF8_PATH = join(tmpdir(), "csv-split-utf8-row.csv");
const FEFF_CELL_PATH = join(tmpdir(), "csv-feff-cell.csv");
const CLOSED_CSV_PATH = join(tmpdir(), "csv-closed.csv");
const ROUNDTRIP_CSV_PATH = join(tmpdir(), "csv-roundtrip.csv");
const NUL_ROUNDTRIP_CSV_PATH = join(tmpdir(), "csv-nul-roundtrip.csv");
const NUL_INT_CSV_PATH = join(tmpdir(), "csv-nul-int.csv");
const NUL_STRICT_CSV_PATH = join(tmpdir(), "csv-nul-strict.csv");
const STREAM_PROBE_PATH = join(tmpdir(), "csv-stream-probe.csv");

/** A regex matching exactly `text`, on every runtime's regex engine. */
function exactly(text: string): RegExp {
    return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

const PersonType = StructType({ name: StringType, age: IntegerType });
const OptPairType = StructType({ a: OptionType(StringType), b: OptionType(StringType) });
const OptOtherType = StructType({ a: OptionType(IntegerType), b: OptionType(IntegerType) });
const IntRow = StructType({ v: IntegerType });
const FloatRow = StructType({ v: FloatType });
const BoolRow = StructType({ v: BooleanType });
const DateRow = StructType({ v: DateTimeType });
const BlobRow = StructType({ v: BlobType });
const NullRow = StructType({ v: NullType });
const StrRow = StructType({ v: StringType });
const AllTypesRow = StructType({
    n: NullType,
    b: BooleanType,
    i: IntegerType,
    f: FloatType,
    s: StringType,
    dt: DateTimeType,
    raw: BlobType,
    opt: OptionType(IntegerType),
});

const REFUSALS = {
    emptyInputOpen: exactly("csv_open: CSV error: empty input (no header row)"),
    emptyInputText: exactly("csv_open_text: CSV error: empty input (no header row)"),
    emptyHeader: exactly("csv_open_text: CSV error: empty header row"),
    missingCol: exactly("csv_open_text: CSV error: missing required column 'age'"),
    extraStrict: exactly("csv_open_text: CSV error: unexpected column 'extra' in strict mode"),
    invalidDefault: exactly("csv_open_text: CSV error: invalid default for column 'v': expected float, got 'abc'"),
    badDelim: exactly("csv_open_text: CSV error: delimiter must be a single ASCII character other than CR, LF, or NUL"),
    badQuote: exactly("csv_open_text: CSV error: quoteChar must be a single ASCII character other than CR, LF, or NUL"),
    badEscape: exactly("csv_open_text: CSV error: escapeChar must be a single ASCII character other than CR, LF, or NUL"),
    sameDelimQuote: exactly("csv_open_text: CSV error: delimiter and quoteChar must differ"),
    badUtf8Header: exactly("csv_open: CSV error: invalid UTF-8"),
    badUtf8Row: exactly("csv_next: CSV error: invalid UTF-8 at row 1, column 0"),
    unclosedQuote: exactly("csv_next: CSV error: unclosed quote at end of file"),
    shortRow: exactly("csv_next: CSV error: row has 1 fields, expected at least 2 at row 2, column 1 (age)"),
    badInt: exactly("csv_next: CSV error: expected integer, got 'abc' at row 1, column 0 (v)"),
    badIntRow2: exactly("csv_next: CSV error: expected integer, got 'bad' at row 2, column 0 (v)"),
    intOverflow: exactly("csv_next: CSV error: integer out of range, got '9223372036854775808' at row 1, column 0 (v)"),
    badBool: exactly("csv_next: CSV error: expected 'true' or 'false', got 'yes' at row 1, column 0 (v)"),
    badNull: exactly("csv_next: CSV error: expected null, got 'nope' at row 1, column 0 (v)"),
    badBlobPrefix: exactly("csv_next: CSV error: expected hex string starting with '0x', got 'abcd' at row 1, column 0 (v)"),
    badBlobHex: exactly("csv_next: CSV error: invalid hex string '0xGG' at row 1, column 0 (v)"),
    badDateCal: exactly("csv_next: CSV error: expected ISO 8601 date, got '2024-02-30T00:00:00Z' at row 1, column 0 (v)"),
    badDateLow: exactly("csv_next: CSV error: expected ISO 8601 date, got '0001-01-01T00:00:00+02:00' at row 1, column 0 (v)"),
    badDateHigh: exactly("csv_next: CSV error: expected ISO 8601 date, got '9999-12-31T23:59:59-02:00' at row 1, column 0 (v)"),
    reqNull: exactly("csv_next: CSV error: null value for required field 'v' at row 1, column 0 (v)"),
    typeMismatch: exactly(`csv_next: expected row type ${printType(OptPairType)}, got ${printType(OptOtherType)}`),
    closedMore: exactly("csv_more: no open CSV reader for this handle"),
    closedNext: exactly("csv_next: no open CSV reader for this handle"),
    closedClose: exactly("csv_close: no open CSV reader for this handle"),
    exhausted: exactly("csv_next: the reader is exhausted"),
    nulInt: exactly("csv_next: CSV error: expected integer, got '1\\02' at row 1, column 0 (v)"),
    nulStrict: exactly("csv_open: CSV error: unexpected column 'a\\0b' in strict mode"),
};

const BAD_FLOATS: [string, string][] = [
    ["C99 hex float", "0x1p4"],
    ["JS binary", "0b10"],
    ["JS octal", "0o7"],
    ["explicit plus Infinity", "+Infinity"],
    ["lowercase inf", "inf"],
    ["nan with payload", "nan(123)"],
    ["comma decimal", "1,5"],
    ["leading space", " 1.5"],
    ["trailing space", "1.5 "],
    ["bare dot", "."],
];

describeEast("Csv platform functions", (test) => {
    Assert.examples(test, {
        csvReadFile: ex.csvReadFile,
        csvReadText: ex.csvReadText,
        csvReadCustomOptions: ex.csvReadCustomOptions,
        csvReadDefaultsAndShortRows: ex.csvReadDefaultsAndShortRows,
        csvReadWithoutHeader: ex.csvReadWithoutHeader,
    });

    test("open of a missing path throws", ($) => {
        $(Assert.throws(Csv.open(PersonType, "/definitely/does/not/exist-csv-1938.csv"), /^csv_open: /));
    });

    test("empty and BOM-only files fail with hasHeader:true and yield 0 rows with hasHeader:false", ($) => {
        const emptyPath = $.let(EMPTY_CSV_PATH);
        const bomOnlyPath = $.let(BOM_ONLY_PATH);
        $(FileSystem.writeFileBytes(emptyPath, new Uint8Array([])));
        $(FileSystem.writeFileBytes(bomOnlyPath, new Uint8Array([0xef, 0xbb, 0xbf])));

        $(Assert.throws(Csv.open(PersonType, emptyPath), REFUSALS.emptyInputOpen));
        $(Assert.throws(Csv.open(PersonType, bomOnlyPath), REFUSALS.emptyInputOpen));
        $(Assert.throws(Csv.openText(PersonType, ""), REFUSALS.emptyInputText));
        $(Assert.throws(Csv.openText(PersonType, "\nAlice,30"), REFUSALS.emptyHeader));

        const hEmpty = $.let(Csv.open(PersonType, emptyPath, { hasHeader: false }));
        $(Assert.equal(Csv.more(hEmpty), false));
        $(Csv.close(hEmpty));

        const hBom = $.let(Csv.open(PersonType, bomOnlyPath, { hasHeader: false }));
        $(Assert.equal(Csv.more(hBom), false));
        $(Csv.close(hBom));
    });

    test("strips leading UTF-8 BOM and preserves literal U+FEFF inside cells (even with trimFields)", ($) => {
        const bomPath = $.let(BOM_DATA_PATH);
        $(FileSystem.writeFileBytes(bomPath, new Uint8Array([
            0xef, 0xbb, 0xbf, ...new TextEncoder().encode("v\nAlice\n"),
        ])));
        const h1 = $.let(Csv.open(StrRow, bomPath));
        $(Assert.equal(Csv.next(StrRow, h1).v, "Alice"));
        $(Assert.equal(Csv.more(h1), false));
        $(Csv.close(h1));

        const feffPath = $.let(FEFF_CELL_PATH);
        $(FileSystem.writeFileBytes(feffPath, new Uint8Array([
            ...new TextEncoder().encode("v\n  "),
            0xef, 0xbb, 0xbf,
            ...new TextEncoder().encode("hi\u00A0 \t\n"),
        ])));
        const h2 = $.let(Csv.open(StrRow, feffPath, { trimFields: true }));
        $(Assert.equal(Csv.next(StrRow, h2).v, "\uFEFFhi\u00A0"));
        $(Csv.close(h2));
    });

    test("reads all 7 primitives, Option columns, quoting, backslash escapes, and line endings", ($) => {
        const h = $.let(Csv.openText(
            AllTypesRow,
            "n,b,i,f,s,dt,raw,opt\r\n"
            + "null,true,9223372036854775807,3.14,\"hello, \"\"world\"\"\nline2\",2025-01-15T10:30:00.123,0x4869,42\r\n"
            + "null,false,-9223372036854775808,-Infinity,plain,2025-01-15T12:30:00+02:00,0x,\r\n",
            { nullStrings: [""] },
        ));
        const r1 = $.let(Csv.next(AllTypesRow, h));
        $(Assert.equal(r1.b, true));
        $(Assert.equal(r1.i, 9223372036854775807n));
        $(Assert.equal(r1.f, 3.14));
        $(Assert.equal(r1.s, 'hello, "world"\nline2'));
        $(Assert.equal(r1.dt, new Date("2025-01-15T10:30:00.123Z")));
        $(Assert.equal(r1.raw, new Uint8Array([0x48, 0x69])));
        $(Assert.equal(r1.opt.hasTag("some"), true));

        const r2 = $.let(Csv.next(AllTypesRow, h));
        $(Assert.equal(r2.b, false));
        $(Assert.equal(r2.i, -9223372036854775808n));
        $(Assert.equal(r2.f, East.value(-Infinity)));
        $(Assert.equal(r2.s, "plain"));
        $(Assert.equal(r2.dt, new Date("2025-01-15T10:30:00.000Z")));
        $(Assert.equal(r2.raw, new Uint8Array([])));
        $(Assert.equal(r2.opt.hasTag("none"), true));
        $(Assert.equal(Csv.more(h), false));
        $(Csv.close(h));

        // escapeChar !== quoteChar: escaped escape immediately before closing quote
        const TwoStr = StructType({ a: StringType, b: StringType });
        const he = $.let(Csv.openText(TwoStr, 'a,b\n"foo\\\\",bar\n"foo\\"",baz\n', { escapeChar: "\\" }));
        const e1 = $.let(Csv.next(TwoStr, he));
        $(Assert.equal(e1.a, "foo\\"));
        $(Assert.equal(e1.b, "bar"));
        const e2 = $.let(Csv.next(TwoStr, he));
        $(Assert.equal(e2.a, 'foo"'));
        $(Assert.equal(e2.b, "baz"));
        $(Csv.close(he));
    });

    test("duplicate headers use first matching column on every runtime", ($) => {
        const h = $.let(Csv.openText(IntRow, "v,v\n10,99\n20,88\n"));
        $(Assert.equal(Csv.next(IntRow, h).v, 10n));
        $(Assert.equal(Csv.next(IntRow, h).v, 20n));
        $(Csv.close(h));
    });

    test("refuses invalid config characters, schema/header errors, and invalid defaults with exact text", ($) => {
        $(Assert.throws(Csv.openText(StrRow, "v\na", { delimiter: "" }), REFUSALS.badDelim));
        $(Assert.throws(Csv.openText(StrRow, "v\na", { delimiter: "\n" }), REFUSALS.badDelim));
        $(Assert.throws(Csv.openText(StrRow, "v\na", { quoteChar: "''" }), REFUSALS.badQuote));
        $(Assert.throws(Csv.openText(StrRow, "v\na", { escapeChar: "\r" }), REFUSALS.badEscape));
        $(Assert.throws(Csv.openText(StrRow, "v\na", { delimiter: '"', quoteChar: '"' }), REFUSALS.sameDelimQuote));
        $(Assert.throws(Csv.openText(PersonType, "name\nAlice"), REFUSALS.missingCol));
        $(Assert.throws(Csv.openText(StrRow, "v,extra\na,b", { strict: true }), REFUSALS.extraStrict));
        $(Assert.throws(Csv.openText(FloatRow, "v\n1.0", { defaults: new Map([["v", "abc"]]) }), REFUSALS.invalidDefault));
    });

    test("refuses invalid UTF-8 in header and data rows (including split 0xC2 'a' 0x80) on every runtime", ($) => {
        const badHdr = $.let(UTF8_HEADER_PATH);
        $(FileSystem.writeFileBytes(badHdr, new Uint8Array([0x76, 0xff, 0x0a, 0x31, 0x0a])));
        $(Assert.throws(Csv.open(StrRow, badHdr), REFUSALS.badUtf8Header));

        const badRow = $.let(UTF8_ROW_PATH);
        $(FileSystem.writeFileBytes(badRow, new Uint8Array([0x76, 0x0a, 0x61, 0xff, 0x62, 0x0a])));
        const h1 = $.let(Csv.open(StrRow, badRow));
        $(Assert.equal(Csv.more(h1), true));
        $(Assert.throws(Csv.next(StrRow, h1), REFUSALS.badUtf8Row));
        $(Csv.close(h1));

        const splitRow = $.let(SPLIT_UTF8_PATH);
        $(FileSystem.writeFileBytes(splitRow, new Uint8Array([0x76, 0x0a, 0xc2, 0x61, 0x80, 0x0a])));
        const h2 = $.let(Csv.open(StrRow, splitRow));
        $(Assert.equal(Csv.more(h2), true));
        $(Assert.throws(Csv.next(StrRow, h2), REFUSALS.badUtf8Row));
        $(Csv.close(h2));
    });

    test("refuses scalar, framing, and short-row errors with exact text on every runtime", ($) => {
        const hQuote = $.let(Csv.openText(StrRow, 'v\n"unclosed'));
        $(Assert.equal(Csv.more(hQuote), true));
        $(Assert.throws(Csv.next(StrRow, hQuote), REFUSALS.unclosedQuote));
        $(Assert.equal(Csv.more(hQuote), false));
        $(Csv.close(hQuote));

        const hShort = $.let(Csv.openText(PersonType, "name,age\nAlice,30\nBob\n"));
        $(Csv.next(PersonType, hShort));
        $(Assert.throws(Csv.next(PersonType, hShort), REFUSALS.shortRow));
        $(Csv.close(hShort));

        const hInt = $.let(Csv.openText(IntRow, "v\nabc"));
        $(Assert.throws(Csv.next(IntRow, hInt), REFUSALS.badInt));
        $(Csv.close(hInt));

        const hOver = $.let(Csv.openText(IntRow, "v\n9223372036854775808"));
        $(Assert.throws(Csv.next(IntRow, hOver), REFUSALS.intOverflow));
        $(Csv.close(hOver));

        const hBool = $.let(Csv.openText(BoolRow, "v\nyes"));
        $(Assert.throws(Csv.next(BoolRow, hBool), REFUSALS.badBool));
        $(Csv.close(hBool));

        const hNull = $.let(Csv.openText(NullRow, "v\nnope"));
        $(Assert.throws(Csv.next(NullRow, hNull), REFUSALS.badNull));
        $(Csv.close(hNull));

        const hBlob1 = $.let(Csv.openText(BlobRow, "v\nabcd"));
        $(Assert.throws(Csv.next(BlobRow, hBlob1), REFUSALS.badBlobPrefix));
        $(Csv.close(hBlob1));

        const hBlob2 = $.let(Csv.openText(BlobRow, "v\n0xGG"));
        $(Assert.throws(Csv.next(BlobRow, hBlob2), REFUSALS.badBlobHex));
        $(Csv.close(hBlob2));

        const hDate1 = $.let(Csv.openText(DateRow, "v\n2024-02-30T00:00:00Z"));
        $(Assert.throws(Csv.next(DateRow, hDate1), REFUSALS.badDateCal));
        $(Csv.close(hDate1));

        const hDate2 = $.let(Csv.openText(DateRow, "v\n0001-01-01T00:00:00+02:00"));
        $(Assert.throws(Csv.next(DateRow, hDate2), REFUSALS.badDateLow));
        $(Csv.close(hDate2));

        const hDate3 = $.let(Csv.openText(DateRow, "v\n9999-12-31T23:59:59-02:00"));
        $(Assert.throws(Csv.next(DateRow, hDate3), REFUSALS.badDateHigh));
        $(Csv.close(hDate3));

        const hReqNull = $.let(Csv.openText(StrRow, "v\n\n", { skipEmptyLines: false, nullStrings: [""] }));
        $(Assert.throws(Csv.next(StrRow, hReqNull), REFUSALS.reqNull));
        $(Csv.close(hReqNull));
    });

    for (const [label, cell] of BAD_FLOATS) {
        const doc = `v\n"${cell}"\n`;
        const pat = exactly(`csv_next: CSV error: expected float, got '${cell}' at row 1, column 0 (v)`);
        test(`refuses float ${label} ('${cell}') with exact text on every runtime`, ($) => {
            const h = $.let(Csv.openText(FloatRow, doc));
            $(Assert.throws(Csv.next(FloatRow, h), pat));
            $(Csv.close(h));
        });
    }

    test("row-type mismatch on csv_next fails before consuming the pending row", ($) => {
        const h = $.let(Csv.openText(OptPairType, "a,b\nhello,world\n"));
        $(Assert.equal(Csv.more(h), true));
        $(Assert.throws(Csv.next(OptOtherType, h), REFUSALS.typeMismatch));
        // The mismatch must not have consumed the row.
        const row = $.let(Csv.next(OptPairType, h));
        $(Assert.equal(row.a.hasTag("some"), true));
        $(Assert.equal(row.b.hasTag("some"), true));
        $(Assert.equal(Csv.more(h), false));
        $(Csv.close(h));
    });

    test("catching a field-decode error with $.try advances to the next row with accurate row number", ($) => {
        const h = $.let(Csv.openText(IntRow, "v\n10\nbad\n30\n"));
        $(Assert.equal(Csv.next(IntRow, h).v, 10n));
        $(Assert.throws(Csv.next(IntRow, h), REFUSALS.badIntRow2));
        $(Assert.equal(Csv.more(h), true));
        $(Assert.equal(Csv.next(IntRow, h).v, 30n));
        $(Assert.equal(Csv.more(h), false));
        $(Csv.close(h));
    });

    test("handle lifecycle: closed handle and reading past EOF", ($) => {
        const path = $.let(CLOSED_CSV_PATH);
        $(FileSystem.writeFile(path, "v\n1\n"));
        const h = $.let(Csv.open(IntRow, path));
        $(Assert.equal(Csv.next(IntRow, h).v, 1n));
        $(Assert.throws(Csv.next(IntRow, h), REFUSALS.exhausted));
        $(Assert.equal(Csv.more(h), false));
        $(Csv.close(h));
        $(Assert.throws(Csv.more(h), REFUSALS.closedMore));
        $(Assert.throws(Csv.next(IntRow, h), REFUSALS.closedNext));
        $(Assert.throws(Csv.close(h), REFUSALS.closedClose));
    });

    test("Array.encodeCsv round-trips through Csv.open / Csv.next on every runtime", ($) => {
        const RoundTripRow = StructType({
            b: BooleanType,
            i: IntegerType,
            f: FloatType,
            s: StringType,
            dt: DateTimeType,
            raw: BlobType,
            opt: OptionType(IntegerType),
            optStr: OptionType(StringType),
        });
        const rows = $.const([
            {
                b: true, i: 1n, f: 1.25, s: 'a,"b"\nc',
                dt: new Date("2025-06-01T12:00:00.500Z"), raw: new Uint8Array([0xde, 0xad]),
                opt: some(7n), optStr: some("hello"),
            },
            {
                b: false, i: -99n, f: -0, s: "",
                dt: new Date("1999-12-31T23:59:59.000Z"), raw: new Uint8Array([]),
                opt: none, optStr: none,
            },
        ], ArrayType(RoundTripRow));
        const encoded = $.let(rows.encodeCsv({ nullString: "NULL" }));
        const path = $.let(ROUNDTRIP_CSV_PATH);
        $(FileSystem.writeFileBytes(path, encoded));
        const h = $.let(Csv.open(RoundTripRow, path, { nullStrings: ["NULL"] }));
        const out = $.let([], ArrayType(RoundTripRow));
        $.while(Csv.more(h), ($) => {
            $(out.pushLast(Csv.next(RoundTripRow, h)));
        });
        $(Csv.close(h));
        $(Assert.equal(out, rows));
    });

    test("accepts East Csv.Types.ParseConfig value and expression on every runtime", ($) => {
        const cfgValue = csvParseOptionsToValue({ delimiter: ";", trimFields: true });
        const cfgExpr = $.const(cfgValue, Csv.Types.ParseConfig);

        const h1 = $.let(Csv.openText(PersonType, "name;age\n Alice ; 30 \n", cfgValue));
        const r1 = $.let(Csv.next(PersonType, h1));
        $(Assert.equal(r1.name, "Alice"));
        $(Assert.equal(r1.age, 30n));
        $(Csv.close(h1));

        const h2 = $.let(Csv.openText(PersonType, "name;age\n Bob ; 25 \n", cfgExpr));
        const r2 = $.let(Csv.next(PersonType, h2));
        $(Assert.equal(r2.name, "Bob"));
        $(Assert.equal(r2.age, 25n));
        $(Csv.close(h2));
    });

    test("Array.encodeCsv refuses invalid options and preserves embedded NULs across runtimes", ($) => {
        const TwoStr = StructType({ a: StringType, b: StringType });
        const rows = $.const([{ a: "x\0y", b: "z" }], ArrayType(TwoStr));
        $(Assert.throws(rows.encodeCsv({ delimiter: "" }), /delimiter must be a single ASCII character/));
        $(Assert.throws(rows.encodeCsv({ delimiter: '"', quoteChar: '"' }), /delimiter and quoteChar must differ/));

        const encoded = $.let(rows.encodeCsv());
        const path = $.let(NUL_ROUNDTRIP_CSV_PATH);
        $(FileSystem.writeFileBytes(path, encoded));
        const h = $.let(Csv.open(TwoStr, path));
        const r = $.let(Csv.next(TwoStr, h));
        $(Assert.equal(r.a, "x\0y"));
        $(Assert.equal(r.b, "z"));
        $(Assert.equal(Csv.more(h), false));
        $(Csv.close(h));

        // Embedded NUL in rejected cell and strict header matches exact wording on every runtime
        const nulIntPath = $.let(NUL_INT_CSV_PATH);
        $(FileSystem.writeFileBytes(nulIntPath, new Uint8Array([0x76, 0x0a, 0x31, 0x00, 0x32, 0x0a])));
        const hi = $.let(Csv.open(IntRow, nulIntPath));
        $(Assert.throws(Csv.next(IntRow, hi), REFUSALS.nulInt));
        $(Csv.close(hi));

        const nulStrictPath = $.let(NUL_STRICT_CSV_PATH);
        $(FileSystem.writeFileBytes(nulStrictPath, new Uint8Array([0x76, 0x2c, 0x61, 0x00, 0x62, 0x0a, 0x31, 0x2c, 0x32, 0x0a])));
        $(Assert.throws(Csv.open(IntRow, nulStrictPath, { strict: true }), REFUSALS.nulStrict));

        // Embedded NUL in handle and path is rejected on every runtime
        $(Assert.throws(Csv.open(IntRow, "/tmp/csv-nul-\0-ignored.csv"), /^csv_open: /));
        const hValid = $.let(Csv.openText(IntRow, "v\n1\n"));
        const nulHandle = $.let(East.str`${hValid}\0junk`);
        $(Assert.throws(Csv.more(nulHandle), REFUSALS.closedMore));
        $(Assert.throws(Csv.next(IntRow, nulHandle), REFUSALS.closedNext));
        $(Assert.throws(Csv.close(nulHandle), REFUSALS.closedClose));
        $(Csv.close(hValid));
    });
}, {
    platformFns: NodePlatform,
});

describe("Csv build-time validation and streaming memory", () => {
    unitTest("refuses non-Struct and unsupported field types when the expression is built", () => {
        const NotStruct = IntegerType as unknown as StructTypeT;
        assert.throws(
            () => East.function([StringType], StringType, ($, p) => Csv.open(NotStruct, p)),
            /expected a StructType/,
        );
        assert.throws(
            () => East.function([StringType], StringType, ($, p) => Csv.open(StructType({ a: NeverType }), p)),
            /unsupported type/,
        );
        assert.throws(
            () => East.function([StringType], StringType, ($, p) => Csv.open(StructType({ a: OptionType(OptionType(IntegerType)) }), p)),
            /unsupported type/,
        );
        assert.throws(
            () => East.function([StringType], StringType, ($, p) => Csv.open(StructType({ a: ArrayType(StringType) }), p)),
            /unsupported type/,
        );
        assert.throws(
            () => East.function([StringType], StringType, ($, p) => Csv.open(StructType({ a: VariantType({ none: IntegerType, some: StringType }) }), p)),
            /unsupported type/,
        );
        // A config no type admits, an East option beside a plain field, as
        // untyped JavaScript passes one.
        const mixed = { delimiter: some(";"), hasHeader: false } as unknown as CsvParseOptions;
        assert.throws(
            () => East.function([StringType], StringType, ($, p) => Csv.open(PersonType, p, mixed)),
            /cannot mix/,
        );
    });

    unitTest("holds one row, not the file (300,000 rows streaming heap probe)", () => {
        const script = `
            import { CsvReader, IntegerType, StringType, StructType } from "@elaraai/east";
            import { closeSync, openSync, readSync, statSync, unlinkSync, writeFileSync } from "node:fs";
            const path = ${JSON.stringify(STREAM_PROBE_PATH)};
            const lines = ["id,name"];
            for (let i = 0; i < 300000; i++) lines.push(i + ",row-" + i);
            writeFileSync(path, lines.join("\\n") + "\\n");
            function* chunks(p) {
                const fd = openSync(p, "r");
                try {
                    for (;;) {
                        const buf = Buffer.allocUnsafe(64 * 1024);
                        const n = readSync(fd, buf, 0, buf.length, null);
                        if (n === 0) break;
                        yield buf.subarray(0, n);
                    }
                } finally {
                    closeSync(fd);
                }
            }
            try {
                const RowType = StructType({ id: IntegerType, name: StringType });
                const bytes = statSync(path).size;
                const settle = () => { globalThis.gc(); globalThis.gc(); return process.memoryUsage().heapUsed; };
                const before = settle();
                const r = CsvReader.open(RowType, chunks(path));
                let n = 0, peak = 0, sum = 0n;
                while (r.more()) {
                    const row = r.next();
                    sum += row.id; n++;
                    if (n % 50000 === 0) peak = Math.max(peak, settle() - before);
                }
                r.close();
                console.log([bytes, n, peak, String(sum)].join("\\n"));
            } finally {
                unlinkSync(path);
            }
        `;
        const out = execFileSync(
            process.execPath,
            ["--expose-gc", "--input-type=module", "-e", script],
            { cwd: fileURLToPath(new URL("../..", import.meta.url)), encoding: "utf8" },
        );
        const [bytesText, nText, peakText, sum] = out.trim().split("\n") as [string, string, string, string];
        const bytes = Number(bytesText), n = Number(nText), peak = Number(peakText);
        assert.equal(n, 300_000, "every row is read");
        assert.equal(sum, String((299_999n * 300_000n) / 2n), "every row is read correctly");
        assert.ok(
            peak < bytes / 4,
            `retained heap must not track the file (file ${bytes} bytes, retained ${peak})`,
        );
    });
});
