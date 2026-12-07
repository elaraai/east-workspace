/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  ArrayType,
  BlobType,
  BooleanType,
  DateTimeType,
  FloatType,
  IntegerType,
  NeverType,
  NullType,
  OptionType,
  StringType,
  StructType,
  VariantType,
} from "../types.js";
import { none, some } from "../containers/variant.js";
import { isFrozenValue } from "../frozen.js";
import {
  AsyncCsvReader,
  CsvError,
  CsvReader,
  csvParseOptionsToValue,
  csvSerializeOptionsToValue,
  decodeCsvFor,
  decodeCsvRowsFor,
  encodeCsvFor,
} from "./csv.js";

const enc = new TextEncoder();

function* oneByteChunks(bytes: Uint8Array): Generator<Uint8Array> {
  for (let i = 0; i < bytes.length; i++) {
    yield bytes.subarray(i, i + 1);
  }
}

async function* asyncOneByteChunks(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < bytes.length; i++) {
    await Promise.resolve();
    yield bytes.subarray(i, i + 1);
  }
}

async function collectAsync<T>(gen: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) out.push(item);
  return out;
}

describe("CsvReader / AsyncCsvReader / decodeCsvRowsFor", () => {
  test("1-byte chunk splits across BOM, CRLF, doubled quotes, multiline quotes, and UTF-8", async () => {
    const RowType = StructType({ a: StringType, b: IntegerType });
    const text = 'a,b\r\n"hello, ""world""\nline2",42\r\n"😀",99\r\n';
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode(text)]);

    const syncReader = CsvReader.open(RowType, oneByteChunks(withBom));
    const syncRows: unknown[] = [];
    try {
      while (syncReader.more()) syncRows.push(syncReader.next());
    } finally {
      syncReader.close();
    }

    const asyncRows = await collectAsync(decodeCsvRowsFor(RowType)(asyncOneByteChunks(withBom)));
    const expected = [
      { a: 'hello, "world"\nline2', b: 42n },
      { a: "😀", b: 99n },
    ];
    assert.deepEqual(syncRows, expected);
    assert.deepEqual(asyncRows, expected);
  });

  test("partial non-BOM prefix bytes are replayed cleanly across 1-byte chunks", () => {
    const RowType = StructType({ v: StringType });
    // 0xEF 0xBB 0x41 is invalid UTF-8 (not a BOM), so should fail with invalid UTF-8 rather than silently drop bytes.
    const bad = new Uint8Array([0xef, 0xbb, 0x41, 0x0a]);
    assert.throws(
      () => CsvReader.open(RowType, oneByteChunks(bad)),
      (err: unknown) => err instanceof CsvError && /invalid UTF-8/.test(err.message),
    );
  });

  test("custom escapeChar !== quoteChar handles escaped escape before closing quote and round-trips", async () => {
    const RowType = StructType({ a: StringType, b: StringType });
    const csvBytes = enc.encode('a,b\n"foo\\\\",bar\n"foo\\"",baz\n"foo\\x",qux\n');
    const rows = await collectAsync(
      decodeCsvRowsFor(RowType, { escapeChar: "\\" })(asyncOneByteChunks(csvBytes)),
    );
    assert.deepEqual(rows, [
      { a: "foo\\", b: "bar" },
      { a: 'foo"', b: "baz" },
      { a: "foo\\x", b: "qux" },
    ]);

    // Encode round-trip with escapeChar: "\\" and regex-special quoteChar: "$"
    const serCfg = csvSerializeOptionsToValue({ quoteChar: "$", escapeChar: "\\" });
    const parseCfg = csvParseOptionsToValue({ quoteChar: "$", escapeChar: "\\" });
    const data = [
      { a: "a,b\\$c\\", b: "plain" },
      { a: "trailing\\", b: "has $dollar$" },
    ];
    const encoded = encodeCsvFor(RowType, serCfg)(data);
    const decoded = decodeCsvFor(RowType, parseCfg)(encoded);
    assert.deepEqual(decoded, data);
  });

  test("U+FEFF inside cell is preserved and trimFields trims ASCII whitespace only", async () => {
    const RowType = StructType({ s: StringType });
    const raw = enc.encode("s\n  \uFEFFhi\u00A0 \t\n");
    const rows = await collectAsync(
      decodeCsvRowsFor(RowType, { trimFields: true })(asyncOneByteChunks(raw)),
    );
    assert.deepEqual(rows, [{ s: "\uFEFFhi\u00A0" }]);
  });

  test("strict Float grammar rejects hex, binary, octal, +Infinity, locale comma, and inf/nan variants", () => {
    const RowType = StructType({ v: FloatType });
    const decode = decodeCsvFor(RowType);
    const ok = decode(enc.encode("v\n3.14\n-0\n-0.0\n.5\n5.\n1e-3\nNaN\nInfinity\n-Infinity"));
    assert.equal(ok[0]!.v, 3.14);
    assert.ok(Object.is(ok[1]!.v, -0));
    assert.ok(Object.is(ok[2]!.v, -0));
    assert.equal(ok[3]!.v, 0.5);
    assert.equal(ok[4]!.v, 5);
    assert.equal(ok[5]!.v, 1e-3);
    assert.ok(Number.isNaN(ok[6]!.v));
    assert.equal(ok[7]!.v, Infinity);
    assert.equal(ok[8]!.v, -Infinity);

    for (const bad of ["0x1p4", "0b10", "0o7", "+Infinity", "inf", "nan(123)", "1,5", " 1.5", "1.5 ", "."]) {
      assert.throws(
        () => decode(enc.encode(`v\n"${bad}"`)),
        (err: unknown) => err instanceof CsvError && /expected float/.test(err.message),
        `expected rejection for float '${bad}'`,
      );
    }
  });

  test("strict Integer grammar enforces signed 64-bit range", () => {
    const RowType = StructType({ v: IntegerType });
    const decode = decodeCsvFor(RowType);
    const ok = decode(enc.encode("v\n-9223372036854775808\n9223372036854775807\n00042"));
    assert.deepEqual(ok, [
      { v: -9223372036854775808n },
      { v: 9223372036854775807n },
      { v: 42n },
    ]);

    for (const bad of ["9223372036854775808", "-9223372036854775809", "9".repeat(50)]) {
      assert.throws(
        () => decode(enc.encode(`v\n${bad}`)),
        (err: unknown) => err instanceof CsvError && /out of range/.test(err.message),
      );
    }
  });

  test("DateTime parses RFC 3339 with optional offset as UTC, validates calendar & 0001..9999 UTC bounds, and pads year on encode", () => {
    const RowType = StructType({ ts: DateTimeType });
    const decode = decodeCsvFor(RowType);
    const ok = decode(enc.encode(
      "ts\n2024-01-15T10:30:00\n2024-01-15T10:30:00.123\n2024-01-15T12:30:00+02:00\n0001-01-01T00:00:00.000Z\n9999-12-31T23:59:59.999Z",
    ));
    assert.equal(ok[0]!.ts.toISOString(), "2024-01-15T10:30:00.000Z");
    assert.equal(ok[1]!.ts.toISOString(), "2024-01-15T10:30:00.123Z");
    assert.equal(ok[2]!.ts.toISOString(), "2024-01-15T10:30:00.000Z");
    assert.equal(ok[3]!.ts.toISOString(), "0001-01-01T00:00:00.000Z");
    assert.equal(ok[4]!.ts.toISOString(), "9999-12-31T23:59:59.999Z");

    for (const bad of [
      "2024-02-30T00:00:00Z",
      "0001-01-01T00:00:00+02:00",
      "9999-12-31T23:59:59-02:00",
      "2024-01-15T10:30:00 trailing",
      "2024-13-01T00:00:00Z",
    ]) {
      assert.throws(
        () => decode(enc.encode(`ts\n${bad}`)),
        (err: unknown) => err instanceof CsvError && /expected ISO 8601 date/.test(err.message),
        `expected rejection for datetime '${bad}'`,
      );
    }

    // 4-digit zero-padded year on encode
    const early = new Date(Date.UTC(5, 0, 2, 3, 4, 5, 6));
    early.setUTCFullYear(5);
    const encoded = new TextDecoder().decode(encodeCsvFor(RowType)([{ ts: early }]));
    assert.equal(encoded, "ts\r\n0005-01-02T03:04:05.006");
    const roundTripped = decode(enc.encode(encoded));
    assert.equal(roundTripped[0]!.ts.getTime(), early.getTime());
  });

  test("rejects unsupported row/field types and invalid control-character options", () => {
    assert.throws(() => decodeCsvRowsFor(IntegerType as any), CsvError);
    assert.throws(() => encodeCsvFor(IntegerType as any), CsvError);
    assert.throws(() => decodeCsvRowsFor(StructType({ a: NeverType })), CsvError);
    assert.throws(() => decodeCsvRowsFor(StructType({ a: OptionType(OptionType(IntegerType)) })), CsvError);
    assert.throws(() => decodeCsvRowsFor(StructType({ a: ArrayType(StringType) })), CsvError);
    assert.throws(
      () => decodeCsvRowsFor(StructType({ a: VariantType({ none: IntegerType, some: StringType }) })),
      CsvError,
    );

    const RowType = StructType({ a: StringType });
    for (const opt of [
      { delimiter: "" },
      { delimiter: ",," },
      { delimiter: "\n" },
      { delimiter: "\r" },
      { delimiter: "\0" },
      { delimiter: "é" },
      { quoteChar: "" },
      { escapeChar: "\n" },
      { delimiter: '"', quoteChar: '"' },
    ]) {
      assert.throws(() => decodeCsvRowsFor(RowType, opt), CsvError);
      assert.throws(() => encodeCsvFor(RowType, csvSerializeOptionsToValue(opt)), CsvError);
    }

    // Mixed plain + East Option config rejected
    assert.throws(
      () => decodeCsvRowsFor(RowType, { delimiter: some(";"), hasHeader: false } as any),
      /cannot mix/,
    );
  });

  test("mutable default values (DateTime, Blob) are cloned per row when not frozen", () => {
    const RowType = StructType({
      name: StringType,
      ts: DateTimeType,
      blob: BlobType,
    });
    const rows = decodeCsvFor(
      RowType,
      csvParseOptionsToValue({
        defaults: new Map([
          ["ts", "2025-01-01T00:00:00.000Z"],
          ["blob", "0x0102"],
        ]),
      }),
    )(enc.encode("name\nAlice\nBob"));

    assert.notEqual(rows[0]!.ts, rows[1]!.ts);
    assert.notEqual(rows[0]!.blob, rows[1]!.blob);
    rows[0]!.ts.setUTCFullYear(1999);
    rows[0]!.blob[0] = 0xff;
    assert.equal(rows[1]!.ts.getUTCFullYear(), 2025);
    assert.equal(rows[1]!.blob[0], 0x01);
  });

  test("frozen: true freezes row structs, Date, Blob, and Option variants without freezing global none", async () => {
    const RowType = StructType({
      ts: DateTimeType,
      blob: BlobType,
      opt: OptionType(IntegerType),
      miss: OptionType(IntegerType),
      n: NullType,
      b: BooleanType,
    });
    const rows = await collectAsync(
      decodeCsvRowsFor(RowType, undefined, { frozen: true })([
        enc.encode("ts,blob,opt,n,b\n2025-01-01T00:00:00.000Z,0x0102,5,null,true\n"),
      ]),
    );
    assert.equal(rows.length, 1);
    const r = rows[0]!;
    assert.ok(Object.isFrozen(r));
    assert.ok(Object.isFrozen(r.ts));
    assert.ok(isFrozenValue(r.blob));
    assert.ok(Object.isFrozen(r.opt));
    assert.ok(Object.isFrozen(r.miss));
    assert.equal(Object.isFrozen(none), false);
    assert.deepEqual(r.opt, some(5n));
    assert.deepEqual(r.miss, none);
  });

  test("maxRowBytes and maxConsecutiveSkippedRows enforce limits across 1-byte chunks", async () => {
    const RowType = StructType({ a: StringType });

    // Oversized header
    await assert.rejects(
      async () => AsyncCsvReader.open(RowType, asyncOneByteChunks(enc.encode("abcdefghijk\n1\n")), undefined, { maxRowBytes: 5 }),
      (err: unknown) => err instanceof CsvError && /maximum size of 5 bytes/.test(err.message),
    );

    // Oversized data row
    await assert.rejects(
      async () => collectAsync(
        decodeCsvRowsFor(RowType, undefined, { maxRowBytes: 5 })(asyncOneByteChunks(enc.encode("a\nok\n123456\n"))),
      ),
      (err: unknown) => err instanceof CsvError && /maximum size of 5 bytes/.test(err.message),
    );

    // Consecutive skipped rows persists across 1-byte chunk boundaries and resets on valid row
    const okSkipped = await collectAsync(
      decodeCsvRowsFor(RowType, undefined, { maxConsecutiveSkippedRows: 2 })(
        asyncOneByteChunks(enc.encode("a\n\n\nx\n\n\ny\n")),
      ),
    );
    assert.deepEqual(okSkipped, [{ a: "x" }, { a: "y" }]);

    await assert.rejects(
      async () => collectAsync(
        decodeCsvRowsFor(RowType, undefined, { maxConsecutiveSkippedRows: 2 })(
          asyncOneByteChunks(enc.encode("a\n\n\n\nx\n")),
        ),
      ),
      (err: unknown) => err instanceof CsvError && /consecutive skipped rows/.test(err.message),
    );
  });

  test("AbortSignalLike, early break close, non-masking finally, 0-byte hasHeader:false, duplicate headers", async () => {
    const RowType = StructType({ a: IntegerType });

    // 0-byte input with hasHeader: false
    assert.deepEqual(
      await collectAsync(decodeCsvRowsFor(RowType, { hasHeader: false })([])),
      [],
    );

    // Duplicate header: first matching column wins
    assert.deepEqual(
      decodeCsvFor(RowType)(enc.encode("a,a\n1,2\n3,4")),
      [{ a: 1n }, { a: 3n }],
    );

    // Pre-aborted signal
    await assert.rejects(
      async () => collectAsync(
        decodeCsvRowsFor(RowType, undefined, { signal: { aborted: true, reason: new Error("stop-now") } })([enc.encode("a\n1\n")]),
      ),
      /stop-now/,
    );

    // Early break closes iterator
    let closed = false;
    async function* rowsStream(): AsyncGenerator<Uint8Array> {
      try {
        yield enc.encode("a\n1\n2\n3\n");
      } finally {
        closed = true;
      }
    }
    for await (const row of decodeCsvRowsFor(RowType)(rowsStream())) {
      assert.equal(row.a, 1n);
      break;
    }
    assert.equal(closed, true);

    // Non-masking finally: primary CsvError wins over return() throw
    const badClose: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]() {
        let sent = false;
        return {
          async next() {
            if (!sent) {
              sent = true;
              return { value: enc.encode("a\nnotanint\n"), done: false };
            }
            return { value: undefined as any, done: true };
          },
          async return() {
            throw new Error("secondary close error");
          },
        };
      },
    };
    await assert.rejects(
      async () => collectAsync(decodeCsvRowsFor(RowType)(badClose)),
      (err: unknown) => err instanceof CsvError && /expected integer/.test(err.message),
    );
  });

  test("quoteField with '$' escapeChar or quoteChar round-trips without JS $-substitution corruption", () => {
    const RowType = StructType({ a: StringType, b: StringType });
    const data = [
      { a: "hello, $world$ 'quoted' `tick` &amp", b: "a$$b$'c$`d$&e" },
      { a: "edge$", b: "$leading" },
    ];
    for (const [quoteChar, escapeChar] of [
      ["$", "$"],
      ["'", "$"],
      ['"', "$"],
      ["`", "$"],
      ["&", "$"],
    ] as const) {
      const ser = csvSerializeOptionsToValue({ quoteChar, escapeChar });
      const parse = csvParseOptionsToValue({ quoteChar, escapeChar });
      const encoded = encodeCsvFor(RowType, ser)(data);
      const decoded = decodeCsvFor(RowType, parse)(encoded);
      assert.deepEqual(decoded, data, `round-trip failed for quote=${quoteChar} escape=${escapeChar}`);
    }
  });

  test("closed CsvReader and AsyncCsvReader stop yielding buffered rows", async () => {
    const RowType = StructType({ v: IntegerType });
    const syncReader = CsvReader.openText(RowType, "v\n1\n2\n3\n");
    assert.equal(syncReader.more(), true);
    assert.deepEqual(syncReader.next(), { v: 1n });
    syncReader.close();
    assert.equal(syncReader.more(), false);
    assert.throws(() => syncReader.next(), /closed/);

    const asyncReader = await AsyncCsvReader.open(RowType, [enc.encode("v\n1\n2\n3\n")]);
    assert.equal(await asyncReader.more(), true);
    assert.deepEqual(await asyncReader.next(), { v: 1n });
    await asyncReader.close();
    assert.equal(await asyncReader.more(), false);
    await assert.rejects(async () => asyncReader.next(), /closed/);
  });

  test("sync CsvReader.open preserves primary CsvError when iterator.return() throws", () => {
    const RowType = StructType({ a: IntegerType, b: IntegerType });
    const badClose: Iterable<Uint8Array> = {
      [Symbol.iterator]() {
        let sent = false;
        return {
          next() {
            if (!sent) {
              sent = true;
              return { value: enc.encode("a\n1\n"), done: false };
            }
            return { value: undefined as any, done: true };
          },
          return() {
            throw new Error("secondary sync close failure");
          },
        };
      },
    };
    assert.throws(
      () => CsvReader.open(RowType, badClose),
      (err: unknown) => err instanceof CsvError && /missing required column 'b'/.test(err.message),
    );
  });

  test("AbortSignalLike aborts mid-chunk on single multi-row CSV chunk", async () => {
    const RowType = StructType({ v: IntegerType });
    const sig = { aborted: false, reason: new Error("csv-mid-chunk") };
    const singleChunk = enc.encode("v\n1\n2\n3\n4\n");
    const got: bigint[] = [];
    await assert.rejects(async () => {
      for await (const row of decodeCsvRowsFor(RowType, undefined, { signal: sig })([singleChunk])) {
        got.push(row.v);
        sig.aborted = true;
      }
    }, /csv-mid-chunk/);
    assert.deepEqual(got, [1n]);
  });

  test("embedded NUL in rejected cell or strict header renders as \\0 matching east-c", () => {
    const IntRow = StructType({ v: IntegerType });
    assert.throws(
      () => decodeCsvFor(IntRow)(new Uint8Array([0x76, 0x0a, 0x31, 0x00, 0x32, 0x0a])),
      (err: unknown) => err instanceof CsvError
        && err.message === "CSV error: expected integer, got '1\\02' at row 1, column 0 (v)",
    );
    assert.throws(
      () => decodeCsvFor(IntRow, csvParseOptionsToValue({ strict: true }))(
        new Uint8Array([0x76, 0x2c, 0x61, 0x00, 0x62, 0x0a, 0x31, 0x2c, 0x32, 0x0a]),
      ),
      (err: unknown) => err instanceof CsvError
        && err.message === "CSV error: unexpected column 'a\\0b' in strict mode",
    );
  });
});
