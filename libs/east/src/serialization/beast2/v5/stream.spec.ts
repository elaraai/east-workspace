/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How long an element of a collection may be, as the element writer is given
 * it: one of the limit is written, one a byte longer is refused by its key, and
 * the writer goes on as if it had not been given it. Where the writer cuts is
 * `boundary.spec.ts`'s.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, BlobType, DictType, IntegerType, StringType, StructType, type EastType } from "../../../types.js";
import { toEastTypeValue } from "../../../type_of_type.js";
import { BufferWriter } from "../../binary-utils.js";
import {
  Beast2ElementWriter,
  ELEMENT_MAX_BYTES,
  decodeBeast2For,
  encodeBeast2FenceFor,
  encodeBeast2PagedFor,
  type Beast2ElementWriterOptions,
  type Beast2Segment,
} from "../index.js";
import { elementEncoderFor } from "./stream.js";
import { segmented, tooLong, wideCases } from "./segmented.spec.fixtures.js";

/** How an element is given to a writer: as a value, or in its canonical bytes. */
type Way = "add" | "addEncoded";

/** A writer of a collection, its segments as they come out, and how an element
 *  is given to it. */
function writing(type: EastType, way: Way, options: Beast2ElementWriterOptions = {}): { give: (element: unknown) => void; finish: () => Beast2Segment[] } {
  const segments: Beast2Segment[] = [];
  const writer = new Beast2ElementWriter(type, { segment: (segment) => { segments.push(segment); } }, { codec: "none", ...options });
  const encode = elementEncoderFor(toEastTypeValue(type), null);
  return {
    give: (element) => {
      if (way === "add") {
        writer.add(element as never);
        return;
      }
      const bytes = new BufferWriter();
      const keyLength = encode(element, bytes);
      writer.addEncoded(bytes.toUint8Array(), keyLength);
    },
    finish: () => {
      writer.finish();
      return segments;
    },
  };
}

/** Every segment of a collection given element by element. */
function written(type: EastType, way: Way, elements: readonly unknown[], options?: Beast2ElementWriterOptions): Beast2Segment[] {
  const { give, finish } = writing(type, way, options);
  for (const element of elements) give(element);
  return finish();
}

/** Holds one collection's segments to another's, byte for byte. */
function assertSame(actual: readonly Beast2Segment[], expected: readonly Beast2Segment[]): void {
  assert.deepEqual(actual.map(({ count, logicalBytes }) => ({ count, logicalBytes })), expected.map(({ count, logicalBytes }) => ({ count, logicalBytes })));
  actual.forEach((segment, i) => assert.ok(Buffer.compare(segment.blob, expected[i]!.blob) === 0, `segment ${i}`));
}

describe("beast2 v5 element writer: how long an element may be", () => {
  for (const c of wideCases) {
    for (const way of ["add", "addEncoded"] as const) {
      test(`${way} writes ${c.name} of the limit`, () => {
        const segments = written(c.type, way, [c.at(0, 8), c.at(1, ELEMENT_MAX_BYTES), c.at(2, 8)]);
        // The wide one joins the segment that is open, and closes it.
        assert.deepEqual(segments.map(({ count, logicalBytes }) => [count, logicalBytes]), [[2, 8 + ELEMENT_MAX_BYTES], [1, 8]]);
      });

      test(`${way} refuses ${c.name} a byte longer, and goes on as if it had not been given it`, () => {
        const { give, finish } = writing(c.type, way);
        const refuses = (): void => assert.throws(() => give(c.at(1, ELEMENT_MAX_BYTES + 1)), tooLong(c.named(1), ELEMENT_MAX_BYTES + 1));
        refuses();
        give(c.at(0, 8));
        refuses();
        refuses();
        give(c.at(1, 200));
        give(c.at(2, 8));
        assertSame(finish(), written(c.type, way, [c.at(0, 8), c.at(1, 200), c.at(2, 8)]));
      });

      test(`${way} takes ${c.name} of any length where the writer is made for it`, () => {
        const segments = written(c.type, way, [c.at(0, 8), c.at(1, ELEMENT_MAX_BYTES + 1), c.at(2, 8)], { anyLength: true });
        assert.deepEqual(segments.map(({ count, logicalBytes }) => [count, logicalBytes]), [[2, 8 + ELEMENT_MAX_BYTES + 1], [1, 8]]);
      });
    }
  }

  test("names a Dict's pair by a key of at most 200 bytes, as East prints it, and leaves a longer one out", () => {
    const refusalOf = (keyType: EastType, key: unknown): { keyLength: number; give: () => void } => {
      const keyBytes = encodeBeast2FenceFor(keyType)(key as never);
      const element = new Uint8Array(ELEMENT_MAX_BYTES + 1);
      element.set(keyBytes);
      const writer = new Beast2ElementWriter(DictType(keyType, BlobType), { segment: () => {} });
      return { keyLength: keyBytes.length, give: () => writer.addEncoded(element, keyBytes.length) };
    };
    const shown = refusalOf(StringType, "x".repeat(198));
    assert.equal(shown.keyLength, 200);
    assert.throws(shown.give, tooLong(`the element at key "${"x".repeat(198)}"`, ELEMENT_MAX_BYTES + 1));
    const left = refusalOf(StringType, "x".repeat(199));
    assert.equal(left.keyLength, 201);
    assert.throws(left.give, tooLong("an element", ELEMENT_MAX_BYTES + 1));

    assert.throws(refusalOf(IntegerType, -42n).give, tooLong("the element at key -42", ELEMENT_MAX_BYTES + 1));
    assert.throws(refusalOf(StringType, `a "quoted" key`).give, tooLong(`the element at key "a \\"quoted\\" key"`, ELEMENT_MAX_BYTES + 1));
    assert.throws(refusalOf(StructType({ source: StringType, id: IntegerType }), { source: "own", id: 7n }).give,
      tooLong(`the element at key (source="own", id=7)`, ELEMENT_MAX_BYTES + 1));
  });

  test("refuses a whole collection that holds a longer one", () => {
    const [array] = wideCases;
    assert.throws(() => encodeBeast2PagedFor(ArrayType(BlobType))([array!.at(0, ELEMENT_MAX_BYTES + 1) as Uint8Array]), tooLong("an element", ELEMENT_MAX_BYTES + 1));
  });

  test("is not asked by the writer whose caller cuts the segments: its blob is decoded whole", () => {
    const [array] = wideCases;
    const element = array!.at(0, ELEMENT_MAX_BYTES + 1) as Uint8Array;
    const decoded = decodeBeast2For(ArrayType(BlobType))(segmented(ArrayType(BlobType), [element], 1, "none"));
    assert.deepEqual(decoded.map((blob) => blob.length), [element.length]);
  });
});
