/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The canonical skipper, held to the encoder: it steps over exactly what the
 * encoder writes for any value, aliasing among its containers included, and
 * refuses what a decoder reads but the encoder would never write. The lenient
 * one steps over what the decoder reads, too. The walker of a collection's
 * root elements is the same walk an element at a time, and says where each
 * element's key ends.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ArrayType, BooleanType, DateTimeType, DictType, FloatType, FunctionType, IntegerType, NullType, RefType, SetType, StringType,
  StructType, VariantType, type EastType,
} from "../../../types.js";
import type { EastTypeValue } from "../../../type_of_type.js";
import { ref } from "../../../containers/ref.js";
import { generateFuzzValues } from "../../../fuzz.js";
import { BufferReader, BufferWriter } from "../../binary-utils.js";
import { encodeBeast2FenceFor } from "./boundary.js";
import { Beast2NotCanonicalError, canonicalElementWalkerFor, canonicalSkipperFor, canonicalVarint } from "./canonical.js";

/** Where the skipper leaves a reader over `bytes`, or its refusal. */
function skip(type: EastType, bytes: Uint8Array): number {
  const reader = new BufferReader(bytes, 0);
  canonicalSkipperFor(type)(reader, []);
  return reader.offset;
}

/** Bytes written with a writer's own calls. */
function bytesOf(write: (writer: BufferWriter) => void): Uint8Array {
  const writer = new BufferWriter();
  write(writer);
  return writer.toUint8Array().slice();
}

describe("canonicalSkipperFor", () => {
  test("steps over exactly what the encoder writes, for every random type", () => {
    const cases = generateFuzzValues({ numTypes: 120, numSamples: 6, seed: 0xca70, includeFunctions: false, nestedRecursive: true, includeTypeValues: true });
    assert.ok(cases.length >= 100, `the fuzz made ${cases.length} types`);
    for (const c of cases) {
      const encode = encodeBeast2FenceFor(c.type);
      for (const value of c.values) {
        const bytes = encode(value);
        assert.equal(skip(c.type, bytes), bytes.length, `${c.typeName}: every byte of the value, and no more`);
      }
    }
  });

  test("steps over a value whose containers alias one another, as the encoder writes them", () => {
    const Pair = StructType({ left: ArrayType(IntegerType), right: ArrayType(IntegerType) });
    const shared = [1n, 2n];
    const pair = encodeBeast2FenceFor(Pair)({ left: shared, right: shared });
    assert.equal(skip(Pair, pair), pair.length);

    const Cells = StructType({ x: RefType(IntegerType), y: RefType(IntegerType) });
    const cell = ref(7n);
    const cells = encodeBeast2FenceFor(Cells)({ x: cell, y: cell });
    assert.equal(skip(Cells, cells), cells.length);
  });

  test("refuses what a decoder reads but the encoder would never write", () => {
    const refused = (type: EastType, bytes: Uint8Array, message: RegExp): void => {
      assert.throws(() => skip(type, bytes), (err: unknown) => err instanceof Beast2NotCanonicalError && message.test(err.message));
    };
    // 5 is zigzag 10: one byte, 0x0A — not 0x8A 0x00.
    refused(IntegerType, new Uint8Array([0x8a, 0x00]), /an Integer is not a minimal varint/);
    refused(IntegerType, new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x02]), /an Integer is larger than 64 bits/);
    refused(BooleanType, new Uint8Array([0x02]), /a Boolean is neither 0 nor 1/);
    // U+0000 as two bytes, a surrogate, a code point past U+10FFFF, a lone continuation.
    refused(StringType, new Uint8Array([0x02, 0xc0, 0x80]), /a String is not well-formed UTF-8/);
    refused(StringType, new Uint8Array([0x03, 0xed, 0xa0, 0x80]), /a String is not well-formed UTF-8/);
    refused(StringType, new Uint8Array([0x04, 0xf4, 0x90, 0x80, 0x80]), /a String is not well-formed UTF-8/);
    refused(StringType, new Uint8Array([0x01, 0x80]), /a String is not well-formed UTF-8/);
    // The encoder writes 0x7FF8000000000000 for every NaN.
    refused(FloatType, new Uint8Array([0, 0, 0, 0, 0, 0, 0xf8, 0xff]), /a NaN other than the one the Writer writes/);
    refused(FloatType, new Uint8Array([1, 0, 0, 0, 0, 0, 0xf0, 0x7f]), /a NaN other than the one the Writer writes/);
    // 8.64e15 ms is the last date a Date holds.
    refused(DateTimeType, bytesOf((w) => w.writeZigzag(8_640_000_000_000_001n)), /a DateTime is outside the dates a Date holds/);
    // [1, 2] as two runs, where the encoder writes one.
    refused(ArrayType(IntegerType), new Uint8Array([0x00, 0x01, 0x02, 0x01, 0x04, 0x00]), /an Array's elements are not written in one run/);
    refused(SetType(StringType), bytesOf((w) => { w.writeUint8(0); w.writeVarint(2); w.writeStringUtf8Varint("b"); w.writeStringUtf8Varint("a"); w.writeVarint(0); }),
      /a Set's elements do not strictly ascend/);
    refused(DictType(StringType, IntegerType), bytesOf((w) => { w.writeUint8(0); w.writeVarint(2); w.writeStringUtf8Varint("a"); w.writeZigzag(1n); w.writeStringUtf8Varint("a"); w.writeZigzag(2n); w.writeVarint(0); }),
      /a Dict's keys do not strictly ascend/);
    // `right` aliases `left`, an Array of another type.
    refused(StructType({ left: ArrayType(IntegerType), right: ArrayType(StringType) }), new Uint8Array([0x00, 0x01, 0x02, 0x00, 0x01, 0x01]),
      /a container alias names a container of another type/);
    // An alias to a container before the value's own.
    refused(ArrayType(IntegerType), new Uint8Array([0x01, 0x01]), /a container alias reaches outside its root element/);
    refused(ArrayType(IntegerType), new Uint8Array([0x02]), /a container's tag is 0x2, neither NEW nor REF/);
    // Nulls cost no bytes, so their count is bounded as every decoder bounds it.
    refused(ArrayType(NullType), bytesOf((w) => { w.writeUint8(0); w.writeVarint(2 ** 28 + 1); w.writeVarint(0); }), /an Array holds more elements than a reader takes/);
    refused(VariantType({ a: IntegerType, b: StringType }), new Uint8Array([0x02]), /a Variant's case 2 is not one of its 2/);
    refused(FunctionType([], IntegerType), new Uint8Array([0x00]), /a function value/);
  });

  test("a lenient skipper reads what the decoder reads, and refuses the rest as the strict one does", () => {
    const lenient = (type: EastType, bytes: Uint8Array, defs: EastTypeValue[] = []): number => {
      const reader = new BufferReader(bytes, 0);
      canonicalSkipperFor(type, { lenient: true })(reader, defs);
      return reader.offset;
    };
    const refused = (type: EastType, bytes: Uint8Array, message: RegExp): void => {
      assert.throws(() => lenient(type, bytes), (err: unknown) => err instanceof Beast2NotCanonicalError && message.test(err.message));
    };
    // Varints that are not minimal, padded to ten bytes for an Integer.
    assert.equal(lenient(IntegerType, new Uint8Array([0x8a, 0x00])), 2);
    assert.equal(lenient(IntegerType, new Uint8Array([0x8a, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00])), 10);
    assert.equal(lenient(StringType, new Uint8Array([0x81, 0x00, 0x61])), 3);
    // A DateTime padded past eight bytes is measured, not refused by length.
    assert.equal(lenient(DateTimeType, new Uint8Array([0x82, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00])), 9);
    // The negative NaN, which the decoder reads as NaN.
    assert.equal(lenient(FloatType, new Uint8Array([0, 0, 0, 0, 0, 0, 0xf8, 0xff])), 8);
    // [1, 2] as two runs.
    assert.equal(lenient(ArrayType(IntegerType), new Uint8Array([0x00, 0x01, 0x02, 0x01, 0x04, 0x00])), 6);
    // An alias into an earlier row, when the rows share their definitions.
    const shared: EastTypeValue[] = [];
    assert.equal(lenient(ArrayType(IntegerType), new Uint8Array([0x00, 0x01, 0x02, 0x00]), shared), 4);
    assert.equal(lenient(ArrayType(IntegerType), new Uint8Array([0x01, 0x01]), shared), 2);

    refused(ArrayType(IntegerType), new Uint8Array([0x01, 0x01]), /a container alias reaches outside its segment/);
    refused(FloatType, new Uint8Array([1, 0, 0, 0, 0, 0, 0xf0, 0x7f]), /a NaN other than the one the Writer writes/);
    refused(BooleanType, new Uint8Array([0x02]), /a Boolean is neither 0 nor 1/);
    refused(StringType, new Uint8Array([0x01, 0x80]), /a String is not well-formed UTF-8/);
    refused(IntegerType, new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x02]), /an Integer is larger than 64 bits/);
    refused(DateTimeType, bytesOf((w) => w.writeZigzag(8_640_000_000_000_001n)), /a DateTime is outside the dates a Date holds/);
    refused(SetType(StringType), bytesOf((w) => { w.writeUint8(0); w.writeVarint(1); w.writeStringUtf8Varint("b"); w.writeVarint(1); w.writeStringUtf8Varint("a"); w.writeVarint(0); }),
      /a Set's elements do not strictly ascend/);
  });

  test("reads a varint only as the encoder writes it", () => {
    assert.equal(canonicalVarint(new BufferReader(new Uint8Array([0x7f]), 0), "a length"), 127);
    assert.equal(canonicalVarint(new BufferReader(bytesOf((w) => w.writeVarint(Number.MAX_SAFE_INTEGER)), 0), "a length"), Number.MAX_SAFE_INTEGER);
    assert.throws(() => canonicalVarint(new BufferReader(new Uint8Array([0xff, 0x00]), 0), "a length"), /a length is not a minimal varint/);
    assert.throws(() => canonicalVarint(new BufferReader(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]), 0), "a length"), /larger than a safe integer/);
    assert.throws(() => canonicalVarint(new BufferReader(new Uint8Array([0x80]), 0), "a length"), /a length runs past the end of its bytes/);
  });
});

/** Byte strings one after another. */
function joined(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

describe("canonicalElementWalkerFor", () => {
  const Row = StructType({ n: IntegerType, xs: ArrayType(IntegerType) });
  const rowBytes = encodeBeast2FenceFor(Row);
  const keyBytes = encodeBeast2FenceFor(StringType);

  test("steps over a Dict's pair, a Set's element and an Array's, and says how long each key is", () => {
    // Three root elements one after another, as a segment holds them.
    const pairs = [["a", { n: 1n, xs: [] }], ["bcd", { n: -7n, xs: [1n, 2n, 3n] }], ["e", { n: 0n, xs: [9n] }]] as const;
    const dict = joined(...pairs.flatMap(([k, v]) => [keyBytes(k), rowBytes(v)]));
    const walkPair = canonicalElementWalkerFor(DictType(StringType, Row));
    const reader = new BufferReader(dict, 0);
    for (const [k, v] of pairs) {
      const start = reader.offset;
      assert.equal(walkPair(reader, []), keyBytes(k).length, `the key ${k}`);
      assert.equal(reader.offset - start, keyBytes(k).length + rowBytes(v).length, `the pair at ${k}`);
    }
    assert.equal(reader.offset, dict.length);

    // A Set's element is its key, whole.
    const set = joined(keyBytes("a"), keyBytes("bcd"));
    const walkElement = canonicalElementWalkerFor(SetType(StringType));
    const setReader = new BufferReader(set, 0);
    assert.equal(walkElement(setReader, []), keyBytes("a").length);
    assert.equal(walkElement(setReader, []), keyBytes("bcd").length);
    assert.equal(setReader.offset, set.length);

    // An Array's element has no key.
    const array = joined(rowBytes(pairs[1][1]), rowBytes(pairs[2][1]));
    const walkItem = canonicalElementWalkerFor(ArrayType(Row));
    const arrayReader = new BufferReader(array, 0);
    assert.equal(walkItem(arrayReader, []), 0);
    assert.equal(arrayReader.offset, rowBytes(pairs[1][1]).length);
    assert.equal(walkItem(arrayReader, []), 0);
    assert.equal(arrayReader.offset, array.length);
  });

  test("steps over exactly what the encoder writes for a pair of any random key and value types", () => {
    const cases = generateFuzzValues({ numTypes: 60, numSamples: 4, seed: 0xe1e7, includeFunctions: false, nestedRecursive: true, includeTypeValues: true });
    for (const c of cases) {
      const encode = encodeBeast2FenceFor(c.type);
      const walk = canonicalElementWalkerFor(DictType(StringType, c.type));
      for (const value of c.values) {
        const pair = joined(keyBytes("key"), encode(value));
        const reader = new BufferReader(pair, 0);
        assert.equal(walk(reader, []), keyBytes("key").length, c.typeName);
        assert.equal(reader.offset, pair.length, `${c.typeName}: every byte of the pair, and no more`);
      }
    }
  });

  test("refuses an element the Writer would write otherwise, in its key or in its value, and a lenient walker reads it", () => {
    const type = DictType(StringType, Row);
    const strict = canonicalElementWalkerFor(type);
    const lenient = canonicalElementWalkerFor(type, { lenient: true });
    const refused = (bytes: Uint8Array, message: RegExp): void => {
      assert.throws(() => strict(new BufferReader(bytes, 0), []), (err: unknown) => err instanceof Beast2NotCanonicalError && message.test(err.message));
      const reader = new BufferReader(bytes, 0);
      lenient(reader, []);
      assert.equal(reader.offset, bytes.length, "the lenient walker reads it whole");
    };
    // n = 5 as two bytes, where the encoder writes one.
    refused(joined(keyBytes("a"), new Uint8Array([0x8a, 0x00]), new Uint8Array([0x00, 0x00])), /an Integer is not a minimal varint/);
    // xs = [1, 2] as two runs.
    refused(joined(keyBytes("a"), new Uint8Array([0x0a]), new Uint8Array([0x00, 0x01, 0x02, 0x01, 0x04, 0x00])), /an Array's elements are not written in one run/);
    // The key's length as two bytes.
    refused(joined(new Uint8Array([0x81, 0x00, 0x61]), rowBytes({ n: 5n, xs: [] })), /a String's length is not a minimal varint/);
  });

  test("an element's aliasing is its own: an alias to a container of the element before it is refused, and read by a lenient walker that shares its definitions", () => {
    const type = ArrayType(ArrayType(IntegerType));
    // [1] as a new container, then an alias to it: two root elements.
    const elements = new Uint8Array([0x00, 0x01, 0x02, 0x00, 0x01, 0x01]);
    const strict = canonicalElementWalkerFor(type);
    const reader = new BufferReader(elements, 0);
    strict(reader, []);
    assert.equal(reader.offset, 4);
    assert.throws(() => strict(reader, []), /a container alias reaches outside its root element/);

    const lenient = canonicalElementWalkerFor(type, { lenient: true });
    const shared: EastTypeValue[] = [];
    const loose = new BufferReader(elements, 0);
    lenient(loose, shared);
    lenient(loose, shared);
    assert.equal(loose.offset, elements.length);
  });

  test("refuses a type that is not a collection", () => {
    assert.throws(() => canonicalElementWalkerFor(IntegerType), (err: unknown) => err instanceof TypeError && /an Array's, a Set's or a Dict's, not a Integer's/.test(err.message));
  });

  test("refuses every element of a type that holds a function", () => {
    const walk = canonicalElementWalkerFor(DictType(StringType, StructType({ n: IntegerType, run: FunctionType([], IntegerType) })));
    const bytes = joined(keyBytes("a"), new Uint8Array([0x0a, 0x00]));
    assert.throws(() => walk(new BufferReader(bytes, 0), []), /a function value, whose captures' types only its decoded IR says/);
  });
});
