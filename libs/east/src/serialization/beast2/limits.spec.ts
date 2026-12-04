/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The limits a reader of someone else's blob sets on a decode: each is checked
 * as soon as the decode reads how much it would build, before it builds it, in
 * both containers a reader accepts. The crafted blobs declare more than they
 * carry — a run of a million entries holding three — so a decode that read on
 * would fail for want of bytes: a refusal naming the declared count is one
 * that came before any of them was built.
 *
 * A count no limit holds — a source-map stack's frames, a footer's segments —
 * is held by the bytes after it: the reader builds as it reads, so a blob
 * declaring more than it carries fails for want of bytes, under limits or
 * none, and never allocates for what it declared.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, DictType, FunctionType, IntegerType, SetType, StringType, StructType, type EastType } from "../../types.js";
import { toEastTypeValue } from "../../type_of_type.js";
import { isTypeValueEqual } from "../../type_value_equal.js";
import { SortedMap, SortedSet } from "../../index.js";
import { compareFor } from "../../comparison.js";
import { BufferWriter } from "../binary-utils.js";
import {
  Beast2LimitError, decodeBeast2, decodeBeast2For, decodeBeast2ForAsync, encodeBeast2For,
  readBeast2HeaderType, readBeast2LogicalBytes, readBeast2Type, type Beast2DecodeLimits,
} from "./index.js";
import { FOOTER_MAGIC_V5, MAGIC_BYTES_V5, TAG_NEW, writeSourceMapSectionV5 } from "./v5/codec.js";
import { writeFrame } from "./v5/frames.js";
import { sha256Hex } from "./v5/sha256.js";
import { TYPE_SECTION_STRUCTURAL, TYPE_SECTION_WELL_KNOWN_FALLBACK, writeTypeSection } from "./v5/type-section.js";
import { MAGIC_BYTES } from "./v4/container.js";
import { TypeTableBuilder, recursiveIdFromDigest, writeTypeTableSection } from "./v4/type-table.js";
import { writeStringTableSection } from "./v4/string-table.js";
import { writeSourceMapSection } from "./v4/sourcemap-table.js";
import { TAG_ARRAY } from "./v4/value-table.js";

const Ints = ArrayType(IntegerType);
const Tagged = StructType({ name: StringType, tags: ArrayType(StringType) });

/** A varint's bytes. */
function varint(n: number): number[] {
  const w = new BufferWriter();
  w.writeVarint(n);
  return [...w.toUint8Array()];
}

/** A v5 blob of `type` whose one frame holds `logical` as given: what a writer of its own makes. */
function v5Blob(type: EastType, logical: number[]): Uint8Array {
  const w = new BufferWriter();
  w.writeBytes(MAGIC_BYTES_V5);
  writeTypeSection(type, w);
  writeSourceMapSectionV5(null, w);
  writeFrame(w, Uint8Array.from(logical), "none");
  return w.toUint8Array();
}

/** A v4 blob of `type` holding `rows` in its value table, `value` as its value stream, and its
 *  strings section as given (`strings`, or raw bytes). `typeIndex` names a type's place in its table. */
function v4Blob(type: EastType, parts: {
  strings?: string[] | number[];
  rows: (typeIndex: (t: EastType) => number) => number[][];
  value: number[];
}): Uint8Array {
  const builder = new TypeTableBuilder();
  const root = builder.add(toEastTypeValue(type));
  const rows = parts.rows((t) => builder.add(toEastTypeValue(t)));
  const w = new BufferWriter();
  w.writeBytes(MAGIC_BYTES);
  writeTypeTableSection(root, builder.entries, w);
  const strings = parts.strings ?? [];
  if (strings.length > 0 && typeof strings[0] === "number") {
    w.writeVarint(strings.length);
    w.writeBytes(Uint8Array.from(strings as number[]));
  } else {
    writeStringTableSection(new Map((strings as string[]).map((s, i) => [s, i])), w);
  }
  writeSourceMapSection(null, new Map(), w);
  const table = new BufferWriter();
  table.writeVarint(rows.length);
  for (const row of rows) {
    table.writeVarint(row.length);
    table.writeBytes(Uint8Array.from(row));
  }
  const tableBytes = table.toUint8Array();
  w.writeVarint(tableBytes.length);
  w.writeBytes(tableBytes);
  w.writeBytes(Uint8Array.from(parts.value));
  return w.toUint8Array();
}

/** Asserts `run` throws a {@link Beast2LimitError} of `limit` that read `count`. */
function refuses(run: () => unknown, limit: keyof Beast2DecodeLimits, count: number): void {
  assert.throws(run, (err: unknown) => {
    assert.ok(err instanceof Beast2LimitError, `a Beast2LimitError, not ${String(err)}`);
    assert.equal(err.limit, limit);
    assert.equal(err.count, count);
    return true;
  });
}

const limitsOf = (limits: Beast2DecodeLimits) => ({ limits });

describe("beast2 decode limits: entries", () => {
  test("a decode given no limits reads a blob past any as it always has", () => {
    const value = Array.from({ length: 10_001 }, (_, i) => BigInt(i));
    for (const version of [4, 5] as const) {
      const bytes = encodeBeast2For(Ints, { version })(value);
      assert.deepEqual(decodeBeast2For(Ints)(bytes), value);
    }
  });

  test("a value under the limits decodes as a decode given none decodes it, in both containers", () => {
    const value = [{ name: "press", tags: ["a", "b"] }, { name: "hall", tags: [] }];
    for (const version of [4, 5] as const) {
      const bytes = encodeBeast2For(ArrayType(Tagged), { version })(value);
      assert.deepEqual(decodeBeast2For(ArrayType(Tagged), limitsOf({ maxEntries: 2, maxTotalEntries: 4 }))(bytes), value);
    }
  });

  test("a collection of one entry past maxEntries is refused, naming its type and count, in both containers", () => {
    const value = Array.from({ length: 10_001 }, (_, i) => BigInt(i));
    for (const version of [4, 5] as const) {
      const bytes = encodeBeast2For(Ints, { version })(value);
      assert.equal(decodeBeast2For(Ints, limitsOf({ maxEntries: 10_001 }))(bytes).length, 10_001);
      assert.throws(() => decodeBeast2For(Ints, limitsOf({ maxEntries: 10_000 }))(bytes), (err: unknown) => {
        assert.ok(err instanceof Beast2LimitError);
        assert.equal(err.limit, "maxEntries");
        assert.equal(err.count, 10_001);
        assert.ok(err.type !== null && isTypeValueEqual(err.type, toEastTypeValue(Ints)), "the refusal names the collection's type");
        return true;
      });
    }
  });

  test("a run declaring a million entries is refused as its count is read, before any entry is built (v5)", () => {
    // Root, nested in a struct, a Set and a Dict: each run carries three entries of the million it declares.
    refuses(() => decodeBeast2For(Ints, limitsOf({ maxEntries: 10_000 }))(v5Blob(Ints, [TAG_NEW, ...varint(1_000_000), 2, 4, 6])),
      "maxEntries", 1_000_000);
    refuses(() => decodeBeast2For(Tagged, limitsOf({ maxEntries: 10_000 }))(
      v5Blob(Tagged, [1, 0x61, TAG_NEW, ...varint(1_000_000), 1, 0x61, 1, 0x62])), "maxEntries", 1_000_000);
    const Keys = SetType(IntegerType);
    refuses(() => decodeBeast2For(StructType({ keys: Keys }), limitsOf({ maxEntries: 10_000 }))(
      v5Blob(StructType({ keys: Keys }), [TAG_NEW, ...varint(1_000_000), 2, 4])), "maxEntries", 1_000_000);
    const Named = DictType(StringType, IntegerType);
    refuses(() => decodeBeast2For(StructType({ named: Named }), limitsOf({ maxEntries: 10_000 }))(
      v5Blob(StructType({ named: Named }), [TAG_NEW, ...varint(1_000_000), 1, 0x61, 2])), "maxEntries", 1_000_000);
    // Without the limits the same bytes run out: the decode would have read on.
    assert.throws(() => decodeBeast2For(Ints)(v5Blob(Ints, [TAG_NEW, ...varint(1_000_000), 2, 4, 6])),
      (err: unknown) => !(err instanceof Beast2LimitError));
  });

  test("a collection's runs add up: the run that takes it past maxEntries is refused (v5)", () => {
    const runs = [TAG_NEW, ...varint(6_000), ...new Array<number>(6_000).fill(2), ...varint(6_000), 2, 0x00];
    refuses(() => decodeBeast2For(Ints, limitsOf({ maxEntries: 10_000 }))(v5Blob(Ints, runs)), "maxEntries", 12_000);
  });

  test("entries in all past maxTotalEntries are refused at the run that takes them past it (v5)", () => {
    const Grid = ArrayType(Ints);
    // Three rows of 400 entries each, each run held to 1,000 in all.
    const row = [TAG_NEW, ...varint(400), ...new Array<number>(400).fill(2), 0x00];
    const bytes = v5Blob(Grid, [TAG_NEW, 3, ...row, ...row, ...row, 0x00]);
    assert.equal(decodeBeast2For(Grid, limitsOf({ maxTotalEntries: 1_203 }))(bytes).length, 3);
    refuses(() => decodeBeast2For(Grid, limitsOf({ maxTotalEntries: 1_000 }))(bytes), "maxTotalEntries", 1_203);
  });

  test("Set and Dict entries are held to the limits as Array entries are (v5)", () => {
    const cmp = compareFor(IntegerType);
    const set = new SortedSet([1n, 2n, 3n], cmp);
    const dict = new SortedMap<bigint, string>([[1n, "a"], [2n, "b"], [3n, "c"]], cmp);
    refuses(() => decodeBeast2For(SetType(IntegerType), limitsOf({ maxEntries: 2 }))(encodeBeast2For(SetType(IntegerType))(set)),
      "maxEntries", 3);
    const Named = DictType(IntegerType, StringType);
    refuses(() => decodeBeast2For(Named, limitsOf({ maxTotalEntries: 2 }))(encodeBeast2For(Named)(dict)), "maxTotalEntries", 3);
  });

  test("the async decode and the self-describing decode hold to the limits too", async () => {
    const bytes = v5Blob(Ints, [TAG_NEW, ...varint(1_000_000), 2, 4, 6]);
    await assert.rejects(decodeBeast2ForAsync(Ints, limitsOf({ maxEntries: 10_000 }))(bytes),
      (err: unknown) => err instanceof Beast2LimitError && err.count === 1_000_000);
    refuses(() => decodeBeast2(bytes, limitsOf({ maxEntries: 10_000 })), "maxEntries", 1_000_000);
  });

  test("a v4 container declaring a million entries is refused as its table is read, before it allocates them", () => {
    const bytes = v4Blob(Ints, {
      rows: (typeIndex) => [[TAG_ARRAY, typeIndex(IntegerType), ...varint(1_000_000), 2, 4, 6]],
      value: [0],
    });
    refuses(() => decodeBeast2For(Ints, limitsOf({ maxEntries: 10_000 }))(bytes), "maxEntries", 1_000_000);
    refuses(() => decodeBeast2For(Ints, limitsOf({ maxTotalEntries: 10_000 }))(bytes), "maxTotalEntries", 1_000_000);
    refuses(() => decodeBeast2(bytes, limitsOf({ maxEntries: 10_000 })), "maxEntries", 1_000_000);
  });

  test("a v4 table of more rows than maxTotalEntries is refused before it is allocated", () => {
    // A strings table declaring a million strings, holding one.
    const strings = v4Blob(StringType, { strings: [...varint(1_000_000), 1, 0x61], rows: () => [], value: [0] });
    refuses(() => decodeBeast2For(StringType, limitsOf({ maxTotalEntries: 10_000 }))(strings), "maxTotalEntries", 1_000_000);
    // A value table of three empty arrays, under a limit of two.
    const rows = v4Blob(Ints, {
      rows: (typeIndex) => [0, 1, 2].map(() => [TAG_ARRAY, typeIndex(IntegerType), 0]),
      value: [0],
    });
    assert.deepEqual(decodeBeast2For(Ints, limitsOf({ maxTotalEntries: 3 }))(rows), []);
    refuses(() => decodeBeast2For(Ints, limitsOf({ maxTotalEntries: 2 }))(rows), "maxTotalEntries", 3);
  });

  test("a limit that is not a whole number at least 0 is refused as the decode starts", () => {
    const bytes = encodeBeast2For(Ints)([1n]);
    for (const maxEntries of [-1, 1.5, Number.NaN]) {
      assert.throws(() => decodeBeast2For(Ints, limitsOf({ maxEntries }))(bytes), RangeError);
    }
  });
});

/** A v5 blob whose type section is `section` as given (`varint(len)` and the payload), then `logical` in one frame.
 *  `kind` is the bytes before it: a structural section's kind, or a well-known one's kind, id and hash. */
function v5WithSection(section: number[], logical: number[], kind: number[] = [TYPE_SECTION_STRUCTURAL]): Uint8Array {
  const w = new BufferWriter();
  w.writeBytes(MAGIC_BYTES_V5);
  w.writeBytes(Uint8Array.from(kind));
  w.writeBytes(Uint8Array.from(section));
  writeSourceMapSectionV5(null, w);
  writeFrame(w, Uint8Array.from(logical), "none");
  return w.toUint8Array();
}

/** A struct type section's payload naming one field, `name`, an `Array` of itself: a recursive type no code builds. */
function selfArray(name: string): number[] {
  const nameBytes = [...new TextEncoder().encode(name)];
  // root 0, 3 entries: the wrapper (its body entry 2), Array<ref 0>, Struct { name: entry 1 }.
  const payload = [0, 3, 0x12, 2, 0x0a, 0, 0x09, 1, ...varint(nameBytes.length), ...nameBytes, 1];
  return [...varint(payload.length), ...payload];
}

/** The SHA-256 a recursive type's id is the first 62 bits of, computed without naming the id. */
function digestOf(type: Parameters<TypeTableBuilder["add"]>[0]): string {
  const builder = new TypeTableBuilder();
  const root = builder.add(type);
  const w = new BufferWriter();
  writeTypeTableSection(root, builder.entries, w);
  return sha256Hex(w.toUint8Array());
}

describe("beast2 decode limits: the type section", () => {
  test("a type section past maxTypeSectionBytes is refused as its length is read, before its bytes are, in both containers", () => {
    // Each declares a million bytes and holds two.
    const v5 = v5WithSection([...varint(1_000_000), 0, 1], [0]);
    refuses(() => decodeBeast2For(Ints, limitsOf({ maxTypeSectionBytes: 1024 }))(v5), "maxTypeSectionBytes", 1_000_000);
    refuses(() => decodeBeast2(v5, limitsOf({ maxTypeSectionBytes: 1024 })), "maxTypeSectionBytes", 1_000_000);
    // A well-known id this runtime has not, whose structural fallback is the section read.
    const fallback = v5WithSection([...varint(1_000_000), 0, 1], [0], [TYPE_SECTION_WELL_KNOWN_FALLBACK, ...varint(999), 0, 0, 0, 0, 0, 0, 0, 0]);
    refuses(() => decodeBeast2For(Ints, limitsOf({ maxTypeSectionBytes: 1024 }))(fallback), "maxTypeSectionBytes", 1_000_000);
    const v4 = Uint8Array.from([...MAGIC_BYTES, ...varint(1_000_000), 0, 1]);
    refuses(() => decodeBeast2For(Ints, limitsOf({ maxTypeSectionBytes: 1024 }))(v4), "maxTypeSectionBytes", 1_000_000);
    // Without the limit the read goes on, and fails for want of the bytes.
    assert.throws(() => decodeBeast2For(Ints)(v5), (err: unknown) => !(err instanceof Beast2LimitError));
  });

  test("the async decode, logical-size walk, readBeast2Type, and readBeast2HeaderType hold the type section to the limit too", async () => {
    const v5 = v5WithSection([...varint(1_000_000), 0, 1], [0]);
    const v4 = Uint8Array.from([...MAGIC_BYTES, ...varint(1_000_000), 0, 1]);
    await assert.rejects(decodeBeast2ForAsync(Ints, limitsOf({ maxTypeSectionBytes: 1024 }))(v5),
      (err: unknown) => err instanceof Beast2LimitError && err.limit === "maxTypeSectionBytes");
    refuses(() => readBeast2LogicalBytes(v5, { maxTypeSectionBytes: 1024 }), "maxTypeSectionBytes", 1_000_000);
    assert.throws(() => readBeast2LogicalBytes(v5), (err: unknown) => !(err instanceof Beast2LimitError));
    refuses(() => readBeast2Type(v5, { maxTypeSectionBytes: 1024 }), "maxTypeSectionBytes", 1_000_000);
    refuses(() => readBeast2Type(v4, { maxTypeSectionBytes: 1024 }), "maxTypeSectionBytes", 1_000_000);

    // readBeast2HeaderType stops on the first probe when maxTypeSectionBytes is exceeded
    let rangeReads = 0;
    const huge = new Uint8Array(2 * 1024 * 1024);
    huge.set(v5, 0);
    refuses(() => readBeast2HeaderType({
      size: huge.length,
      read(offset, length) {
        rangeReads++;
        return huge.subarray(offset, offset + length);
      },
    }, { maxTypeSectionBytes: 1024 }), "maxTypeSectionBytes", 1_000_000);
    assert.equal(rangeReads, 1, "readBeast2HeaderType must fail on first probe instead of reading further ranges");

    // readBeast2Type with maxTypeSectionBytes does not populate the process type-section cache
    const rec = v5WithSection(selfArray("bounded_read_type_hall"), [0, 0]);
    const t1 = readBeast2Type(rec, { maxTypeSectionBytes: 1024 });
    const t2 = readBeast2Type(rec, { maxTypeSectionBytes: 1024 });
    assert.notStrictEqual(t1, t2, "bounded readBeast2Type skips the process cache");
    assert.ok(isTypeValueEqual(t1, t2));
  });

  test("a section within the bound decodes as a decode given none decodes it", () => {
    const value = [{ name: "press", tags: ["a"] }];
    for (const version of [4, 5] as const) {
      const bytes = encodeBeast2For(ArrayType(Tagged), { version })(value);
      assert.deepEqual(decodeBeast2For(ArrayType(Tagged), limitsOf({ maxTypeSectionBytes: 1024 }))(bytes), value);
    }
  });

  test("a bounded read holds the entries a section declares to its bytes before it allocates them", () => {
    // Twelve bytes of payload declaring a million entries.
    const section = [12, 0, ...varint(1_000_000), ...new Array<number>(12 - 1 - varint(1_000_000).length).fill(0)];
    assert.throws(() => decodeBeast2(v5WithSection(section, [0]), limitsOf({ maxTypeSectionBytes: 1024 })),
      /Type table declares 1000000 entries in 12 bytes/);
  });

  test("a bounded read keeps no section in the process's cache: each parses its own, and a read without the bound caches it", () => {
    // Object identity is what the cache shares, so it is compared here, not the types' values.
    const bytes = v5WithSection(selfArray("bounded_cache_hall"), [0, 0]);
    const first = decodeBeast2(bytes, limitsOf({ maxTypeSectionBytes: 1024 })).type;
    const second = decodeBeast2(bytes, limitsOf({ maxTypeSectionBytes: 1024 })).type;
    assert.notStrictEqual(first, second, "a bounded read parses the section again: none was cached");
    assert.ok(isTypeValueEqual(first, second));
    const cached = decodeBeast2(bytes).type;
    assert.strictEqual(decodeBeast2(bytes).type, cached, "a read without the bound caches it");
    assert.strictEqual(decodeBeast2(bytes, limitsOf({ maxTypeSectionBytes: 1024 })).type, cached, "and a bounded read finds it there");
  });

  test("a bounded read registers no recursive type's id with the process; a read without the bound does", () => {
    const bounded = decodeBeast2(v5WithSection(selfArray("bounded_id_press"), [0, 0]), limitsOf({ maxTypeSectionBytes: 1024 })).type;
    const digest = digestOf(bounded);
    // A digest sharing the id's bits is refused only when the first was registered.
    const twin = (d: string) => `${d.slice(0, 16)}${d[16] === "0" ? "1" : "0"}${d.slice(17)}`;
    assert.doesNotThrow(() => recursiveIdFromDigest(twin(digest)), "the bounded read left the id free");
    const unbounded = decodeBeast2(v5WithSection(selfArray("unbounded_id_press"), [0, 0])).type;
    assert.throws(() => recursiveIdFromDigest(twin(digestOf(unbounded))), /Two recursive types have the id/);
  });
});

describe("beast2 decode limits: back-references", () => {
  const Pair = StructType({ a: Ints, b: Ints });
  const noBackReferences = limitsOf({ backReferences: false });

  test("one container held twice is read as one container, under other limits too, and refused by a decode reading no back-reference", async () => {
    const shared = [1n, 2n];
    for (const version of [4, 5] as const) {
      const bytes = encodeBeast2For(Pair, { version })({ a: shared, b: shared });
      // Object identity is what a back-reference makes, so it is compared here.
      const read = decodeBeast2For(Pair)(bytes);
      assert.strictEqual(read.a, read.b, `v${version}: one container stands at both places`);
      const limited = decodeBeast2For(Pair, limitsOf({ maxEntries: 10, maxTotalEntries: 10, backReferences: true }))(bytes);
      assert.strictEqual(limited.a, limited.b, `v${version}: other limits read it as before`);
      // Its first container, defined first (v5) or the table's first row (v4), is named again.
      refuses(() => decodeBeast2For(Pair, noBackReferences)(bytes), "backReferences", 0);
      refuses(() => decodeBeast2(bytes, noBackReferences), "backReferences", 0);
    }
    await assert.rejects(decodeBeast2ForAsync(Pair, noBackReferences)(encodeBeast2For(Pair)({ a: shared, b: shared })),
      (err: unknown) => err instanceof Beast2LimitError && err.limit === "backReferences");
  });

  test("a container held twice by another is refused too: a v5 REF inside it, a v4 row naming a row twice", () => {
    const Grid = ArrayType(Ints);
    const shared = [1n];
    for (const version of [4, 5] as const) {
      const bytes = encodeBeast2For(Grid, { version })([shared, shared]);
      const read = decodeBeast2For(Grid)(bytes);
      assert.strictEqual(read[0], read[1]);
      // The inner container is the second defined (v5) and the table's second row (v4).
      refuses(() => decodeBeast2For(Grid, noBackReferences)(bytes), "backReferences", 1);
    }
  });

  test("a value naming each container once decodes as a decode given none decodes it, in both containers", () => {
    const pair = { a: [1n], b: [2n] };
    const tagged = [{ name: "press", tags: ["a", "b"] }, { name: "hall", tags: [] }];
    for (const version of [4, 5] as const) {
      assert.deepEqual(decodeBeast2For(Pair, noBackReferences)(encodeBeast2For(Pair, { version })(pair)), pair);
      assert.deepEqual(decodeBeast2For(ArrayType(Tagged), noBackReferences)(encodeBeast2For(ArrayType(Tagged), { version })(tagged)), tagged);
    }
  });

  test("a v4 row named as a type it is not is refused by a decode reading no back-reference", () => {
    // Field `a`, an Array of String, names row 0, an Array of Integer; `b` names row 1, an Array of String.
    const Mixed = StructType({ a: ArrayType(StringType), b: Ints });
    const bytes = v4Blob(Mixed, {
      strings: ["press"],
      rows: (typeIndex) => [[TAG_ARRAY, typeIndex(IntegerType), 1, 2], [TAG_ARRAY, typeIndex(StringType), 1, 0]],
      value: [0, 1],
    });
    assert.throws(() => decodeBeast2For(Mixed, noBackReferences)(bytes), /the value table's row 0 is a .*, named as a /);
  });
});

/** A count of 2^32: a reader that sized an array by it would throw `Invalid array length` before reading anything. */
const TWO_TO_32 = 2 ** 32;

/** Every limit set, as a server reads a body a client sent. */
const everyLimit = limitsOf({ maxEntries: 10_000, maxTotalEntries: 10_000, maxTypeSectionBytes: 1024, backReferences: false });

/** Asserts `run` fails with the reader's own error, matching `message`: never the `RangeError` that sizing an array by a count of 2^32 throws. */
function runsOut(run: () => unknown, message: RegExp): void {
  assert.throws(run, (err: unknown) => {
    assert.ok(err instanceof Error && !(err instanceof RangeError), `the reader's own error, not ${String(err)}`);
    assert.match(err.message, message);
    return true;
  });
}

/** A v5 header of `type` whose source map section holds one stack declaring `frames` frames, none of them there, and nothing after it. */
function declaringStack(type: EastType, frames: number): Uint8Array {
  const payload = [...varint(1), ...varint(frames)];
  const w = new BufferWriter();
  w.writeBytes(MAGIC_BYTES_V5);
  writeTypeSection(type, w);
  w.writeBytes(Uint8Array.from([...varint(payload.length), ...payload]));
  return w.toUint8Array();
}

describe("beast2 decode limits: counts no limit holds", () => {
  test("a header's stack declaring 2^32 frames is read frame by frame, and runs out of bytes at the first, under limits or none", async () => {
    const bytes = declaringStack(Ints, TWO_TO_32);
    const underflow = new RegExp(`^Buffer underflow reading varint at offset ${bytes.length}$`);
    for (const options of [undefined, everyLimit]) {
      runsOut(() => decodeBeast2For(Ints, options)(bytes), underflow);
      runsOut(() => decodeBeast2(bytes, options), underflow);
      // The walk a reader bounds a body by before decoding it reads the section too.
      runsOut(() => readBeast2LogicalBytes(bytes, options?.limits), underflow);
      await assert.rejects(decodeBeast2ForAsync(Ints, options)(bytes),
        (err: unknown) => err instanceof Error && !(err instanceof RangeError) && underflow.test(err.message));
    }
  });

  test("a function value's delta declaring a stack of 2^32 frames runs out of bytes at its first frame, under limits or none", () => {
    const Fn = FunctionType([], IntegerType);
    // One new stack, of 2^32 frames, none of them there: its first frame is read at offset 6 of the frame's logical bytes.
    const bytes = v5Blob(Fn, [...varint(1), ...varint(TWO_TO_32)]);
    for (const options of [undefined, everyLimit]) {
      runsOut(() => decodeBeast2For(Fn, options)(bytes), /^Buffer underflow reading varint at offset 6$/);
    }
  });

  test("a footer's index declaring 2^32 segments is read segment by segment, and its first is refused, under limits or none", () => {
    // An empty Array, then an index section of no flags and 2^32 segments, none of them there, and a footer naming it.
    const w = new BufferWriter();
    w.writeBytes(v5Blob(Ints, [TAG_NEW, 0x00]));
    const indexAt = w.size;
    w.writeBytes(Uint8Array.from([0x00, ...varint(TWO_TO_32)]));
    for (let i = 0, at = indexAt; i < 8; i++, at = Math.floor(at / 256)) w.writeUint8(at % 256);
    w.writeBytes(FOOTER_MAGIC_V5);
    const bytes = w.toUint8Array();
    // The first segment is read from the footer, whose first byte is the index's own offset.
    for (const options of [undefined, everyLimit]) {
      runsOut(() => decodeBeast2For(Ints, options)(bytes), new RegExp(`index segment offset ${indexAt} overlaps the index section`));
    }
  });
});
