/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the specs of segmented collections draw their blobs from: a collection's
 * rows cut into segments by hand, a table of numbered rows, a row of random
 * fields, and elements of a length a spec chooses.
 */

import { compareFor } from "../../../comparison.js";
import { SortedMap } from "../../../containers/sortedmap.js";
import { EastError } from "../../../error.js";
import { ArrayType, BlobType, DictType, IntegerType, SetType, StringType, StructType, type EastType } from "../../../types.js";
import { randomType } from "../../../fuzz.js";
import { SEGMENT_MAX_BYTES, encodeBeast2SegmentsFor, type Beast2Codec } from "../index.js";

/**
 * A collection's rows cut into segments of `per`: a geometry a spec chooses,
 * where the cut rule would hold a small value in one segment.
 *
 * @param type - the collection's type
 * @param rows - its rows, in canonical order: an Array's elements, a Set's, a Dict's `[key, value]` pairs
 * @param per - the rows a segment holds
 * @param codec - the frames' codec; the writer's own without it
 * @returns the collection's bytes
 */
export function segmented(type: EastType, rows: readonly unknown[], per: number, codec?: Beast2Codec): Uint8Array {
  const batches: unknown[] = [];
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    batches.push(type.type === "Dict" ? new Map(chunk as [unknown, unknown][]) : type.type === "Set" ? new Set(chunk) : chunk);
  }
  return encodeBeast2SegmentsFor(type, codec === undefined ? undefined : { codec })(batches as never);
}

/**
 * A canonical Dict of `n` rows, keyed `offset` to `offset + n - 1`, each its
 * key and `row-<key>`.
 *
 * @param n - how many rows
 * @param offset - the first row's key
 * @returns the table
 */
export function makeTable(n: number, offset = 0): SortedMap<bigint, { id: bigint; name: string }> {
  const entries: [bigint, { id: bigint; name: string }][] = [];
  for (let i = 0; i < n; i++) {
    const id = BigInt(i + offset);
    entries.push([id, { id, name: `row-${i + offset}` }]);
  }
  return new SortedMap(entries, compareFor(IntegerType));
}

/**
 * A row of 1 to 6 random fields, nested recursion included.
 *
 * @param draw - the stream the field count is drawn from
 * @returns the row's type
 */
export function randomRow(draw: () => number): EastType {
  const fields: Record<string, EastType> = {};
  const n = 1 + Math.floor(draw() * 6);
  for (let i = 0; i < n; i++) {
    fields[`f${i}`] = randomType(1, { includeRecursive: false, includeFunctions: false, nestedRecursive: true });
  }
  return StructType(fields);
}

/**
 * A Blob that is `bytes` long in its canonical bytes: its length's varint, then
 * its own.
 *
 * @param bytes - how many canonical bytes, two at least
 * @param fill - every byte of the Blob
 * @returns the Blob
 */
export function blobOfBytes(bytes: number, fill: number): Uint8Array {
  for (let width = 1; width <= 5; width++) {
    const length = bytes - width;
    if (length >= 2 ** (7 * (width - 1)) && length < 2 ** (7 * width)) return new Uint8Array(length).fill(fill);
  }
  throw new Error(`no Blob is ${bytes} canonical bytes long`);
}

/** A collection of each root, whose elements a spec makes as long as it likes. */
export type WideCase = {
  /** What an element of it is called. */
  name: string;
  /** The collection's type. */
  type: EastType;
  /** Element `i`, from 0 to 127, of exactly `bytes` canonical bytes. The
   *  elements ascend with `i`, whatever their lengths. */
  at: (i: number, bytes: number) => unknown;
  /** What a refusal calls element `i`. */
  named: (i: number) => string;
};

/** An Array, a Set and a Dict of Blobs, the Dict's keys five canonical bytes
 *  each. */
export const wideCases: readonly WideCase[] = [
  { name: "an Array's element", type: ArrayType(BlobType), at: (i, bytes) => blobOfBytes(bytes, i + 1), named: () => "an element" },
  { name: "a Set's element", type: SetType(BlobType), at: (i, bytes) => blobOfBytes(bytes, i + 1), named: () => "an element" },
  {
    name: "a Dict's pair",
    type: DictType(StringType, BlobType),
    at: (i, bytes) => [`k${String(i).padStart(3, "0")}`, blobOfBytes(bytes - 5, i + 1)],
    named: (i) => `the element at key "k${String(i).padStart(3, "0")}"`,
  },
];

/**
 * The elements of a segment as long as the cut rule lets one be, with a last
 * element of `last` bytes: one byte fewer than `SEGMENT_MAX_BYTES` before it.
 * There are 128, the fewest whose count takes two bytes.
 *
 * @param c - the collection
 * @param last - the last element's canonical bytes
 * @returns the elements, in order
 */
export function longestSegment(c: WideCase, last: number): unknown[] {
  const small = Array.from({ length: 126 }, (_, i) => c.at(i, 8));
  return [...small, c.at(126, SEGMENT_MAX_BYTES - 1 - small.length * 8), c.at(127, last)];
}

/**
 * Whether an error is the refusal of an element that is too long: East's own
 * error, in exactly its words.
 *
 * @param named - what the refusal calls the element
 * @param bytes - how many canonical bytes it holds
 * @returns the check, for `assert.throws` and `assert.rejects`
 */
export const tooLong = (named: string, bytes: number) => (err: unknown): boolean =>
  err instanceof EastError && err.message === `beast2: ${named} holds ${bytes} bytes, more than the 67108864 one may`;
