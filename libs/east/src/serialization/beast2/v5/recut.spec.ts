/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Re-cutting, held to the Writer: whatever pieces a value arrives in — the
 * Writer's segments of parts of it, or elements, split anywhere — the re-cut
 * writes the segments the Writer writes for the whole value, and an edit
 * costs the segments around it. A segment it reads is held to the Writer's
 * bytes, element by element, and no element is decoded to be moved.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ArrayType, BlobType, DateTimeType, DictType, FloatType, FunctionType, IntegerType, SetType, StringType, StructType, type EastType,
} from "../../../types.js";
import { compareFor } from "../../../comparison.js";
import { toEastTypeValue } from "../../../type_of_type.js";
import { East, SortedMap, SortedSet } from "../../../index.js";
import { BufferWriter } from "../../binary-utils.js";
import {
  Beast2ElementWriter,
  Beast2SegmentError,
  ELEMENT_MAX_BYTES,
  carveBeast2,
  encodeBeast2FenceFor,
  encodeBeast2PagedFor,
  openBeast2PagesFor,
  readBeast2Extents,
  recutBeast2For,
  segmentKeyTypeOf,
  spliceBeast2,
  spliceBeast2Tail,
  type Beast2RecutOptions,
  type Beast2RecutPiece,
  type Beast2RecutStats,
  type Beast2Segment,
  type Beast2SegmentRef,
} from "../index.js";
import { Recutter, elementReaderFor } from "./recut.js";
import { tooLong, wideCases } from "./segmented.spec.fixtures.js";

const RowType = StructType({ id: IntegerType, name: StringType });
const TableType = DictType(StringType, RowType);
const NamesType = SetType(StringType);
const RowsType = ArrayType(RowType);
const WideType = DictType(StringType, BlobType);

type Row = { id: bigint; name: string };

/** A segment reference whose `read` is counted, and whose bytes the test's own
 *  sink takes without counting. */
type Ref = Beast2SegmentRef & { carve(): Uint8Array };

/** xorshift32 — a fixed stream, so a failure reproduces exactly. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s;
  };
}

const row = (i: number): Row => ({ id: BigInt(i), name: `row-${i}` });
const key = (i: number): string => `k${String(i).padStart(7, "0")}`;

/** References to every segment of a blob the Writer wrote. */
function refsOf(type: EastType, blob: Uint8Array, reads: { count: number } = { count: 0 }): Ref[] {
  const extents = readBeast2Extents(blob);
  const keyType = segmentKeyTypeOf(type);
  const pages = openBeast2PagesFor(type)(blob);
  const fenceOf = keyType === null ? null : encodeBeast2FenceFor(keyType);
  const fences = extents.counts.map((_, i) => fenceOf === null ? new Uint8Array(0) : fenceOf(pages.fence(i)));
  return extents.counts.map((count, i) => ({
    count,
    fence: fences[i]!,
    ...(fenceOf !== null && i + 1 < fences.length && { nextFence: fences[i + 1]! }),
    read: () => {
      reads.count++;
      return carveBeast2(blob, i, i + 1, extents);
    },
    carve: () => carveBeast2(blob, i, i + 1, extents),
  }));
}

/** The whole a re-cut writes, spliced into one blob, and what it came to. The
 *  sink awaits, as a store's would. */
async function recut(type: EastType, pieces: Beast2RecutPiece<EastType, Ref>[], options?: Beast2RecutOptions): Promise<{ blob: Uint8Array; stats: Beast2RecutStats }> {
  const parts: Uint8Array[] = [];
  const stats = await recutBeast2For<EastType, Ref>(type, options)(pieces, {
    written: async (segment) => { await Promise.resolve(); parts.push(segment.blob); },
    carried: async (segment) => { await Promise.resolve(); parts.push(segment.carve()); },
  });
  const blob = parts.length > 0
    ? spliceBeast2(parts)
    : new Uint8Array(Buffer.concat([stats.header, spliceBeast2Tail([], stats.header.length)]));
  return { blob, stats };
}

/** One way a value arrives: its elements, and how to build a part of it. */
type Case = {
  name: string;
  type: EastType;
  elements: unknown[];
  valueOf: (part: unknown[]) => unknown;
  options?: Beast2RecutOptions;
};

const cases: Case[] = [
  {
    name: "a Dict",
    type: TableType,
    elements: Array.from({ length: 20_000 }, (_, i) => [key(i), row(i)]),
    valueOf: (part) => new SortedMap(part as [string, Row][], compareFor(StringType)),
  },
  {
    name: "a Set",
    type: NamesType,
    elements: Array.from({ length: 20_000 }, (_, i) => key(i)),
    valueOf: (part) => new SortedSet(part as string[], compareFor(StringType)),
  },
  {
    name: "an Array",
    type: RowsType,
    elements: Array.from({ length: 20_000 }, (_, i) => row(i)),
    valueOf: (part) => part,
  },
  {
    name: "a Dict of wide rows",
    type: WideType,
    elements: Array.from({ length: 48 }, (_, i) => [key(i), new Uint8Array(256 * 1024).fill(i)]),
    valueOf: (part) => new SortedMap(part as [string, Uint8Array][], compareFor(StringType)),
    options: { codec: "none" },
  },
];

/** A case's elements cut at `at` into pieces: each the Writer's segments of
 *  its part, or the part's elements. */
function piecesOf(c: Case, at: number[], asSegments: (piece: number) => boolean): Beast2RecutPiece<EastType, Ref>[] {
  const bounds = [0, ...at, c.elements.length];
  const pieces: Beast2RecutPiece<EastType, Ref>[] = [];
  for (let p = 0; p + 1 < bounds.length; p++) {
    const part = c.elements.slice(bounds[p], bounds[p + 1]);
    pieces.push(asSegments(p)
      ? { segments: refsOf(c.type, encodeBeast2PagedFor(c.type, c.options)(c.valueOf(part) as never)) }
      : { elements: part });
  }
  return pieces;
}

describe("beast2 v5 recut", () => {
  for (const c of cases) {
    test(`writes what the Writer writes for ${c.name}, from pieces cut anywhere`, async () => {
      const expected = encodeBeast2PagedFor(c.type, c.options)(c.valueOf(c.elements) as never);
      const next = rng(0x7ec0 + c.elements.length);
      for (let round = 0; round < 8; round++) {
        const at = Array.from({ length: next() % 6 }, () => next() % (c.elements.length + 1)).sort((a, b) => a - b);
        const flags = Array.from({ length: at.length + 1 }, () => next() % 3 !== 0);
        const { blob } = await recut(c.type, piecesOf(c, at, (p) => flags[p]!), c.options);
        assert.deepEqual(blob, expected, `round ${round}: cut at [${at.join(", ")}], segments [${flags.join(", ")}]`);
      }
    });
  }

  test("carries every segment when the pieces are runs of the whole's own segments, reading none", async () => {
    const blob = encodeBeast2PagedFor(TableType)(cases[0]!.valueOf(cases[0]!.elements) as never);
    const reads = { count: 0 };
    const refs = refsOf(TableType, blob, reads);
    assert.ok(refs.length > 7, `${refs.length} segments`);
    const { blob: out, stats } = await recut(TableType, [
      { segments: refs.slice(0, 3) },
      { elements: [] },
      { segments: refs.slice(3, 7) },
      { segments: refs.slice(7) },
    ]);
    assert.deepEqual(out, blob);
    assert.equal(stats.carried, refs.length);
    assert.equal(stats.written, 0);
    assert.equal(reads.count, 0);
  });

  test("re-cuts one segment for a one-row Dict edit, deciding the seams from fences alone", async () => {
    const before = new SortedMap(Array.from({ length: 20_000 }, (_, i) => [key(i), row(i)] as [string, Row]), compareFor(StringType));
    const blob = encodeBeast2PagedFor(TableType)(before);
    const pages = openBeast2PagesFor(TableType)(blob);
    const reads = { count: 0 };
    const refs = refsOf(TableType, blob, reads);
    const edited = { id: 9_000n, name: "edited" };
    const i = pages.segmentFor(key(9_000));
    const elements = [...(pages.segment(i) as Map<string, Row>)].map(([k, v]) => [k, k === key(9_000) ? edited : v]);

    const { blob: out, stats } = await recut(TableType, [
      { segments: refs.slice(0, i) },
      { elements },
      { segments: refs.slice(i + 1) },
    ]);
    const after = new SortedMap(before, compareFor(StringType));
    after.set(key(9_000), edited);
    assert.deepEqual(out, encodeBeast2PagedFor(TableType)(after));
    assert.equal(stats.written, 1);
    assert.equal(stats.carried, refs.length - 1);
    assert.equal(reads.count, 0);
  });

  test("re-cuts O(1) segments for an Array edit, reading only the segments at its seams", async () => {
    const rows = Array.from({ length: 20_000 }, (_, i) => row(i));
    const blob = encodeBeast2PagedFor(RowsType)(rows);
    const pages = openBeast2PagesFor(RowsType)(blob);
    const reads = { count: 0 };
    const refs = refsOf(RowsType, blob, reads);
    let i = 0;
    let start = 0;
    while (start + pages.counts[i]! <= 9_000) start += pages.counts[i++]!;
    const elements = [...(pages.segment(i) as Row[])];
    elements[9_000 - start] = { id: 9_000n, name: "edited" };

    const { blob: out, stats } = await recut(RowsType, [
      { segments: refs.slice(0, i) },
      { elements },
      { segments: refs.slice(i + 1) },
    ]);
    const after = rows.slice();
    after[9_000] = { id: 9_000n, name: "edited" };
    assert.deepEqual(out, encodeBeast2PagedFor(RowsType)(after));
    assert.ok(stats.written <= 2, `${stats.written} segments written`);
    assert.ok(reads.count <= 2, `${reads.count} segments read`);
  });

  test("writes no segment for an empty whole, under the Writer's header", async () => {
    const { blob, stats } = await recut(TableType, [{ elements: [] }, { segments: [] }]);
    assert.deepEqual(blob, encodeBeast2PagedFor(TableType)(new SortedMap<string, Row>(undefined, compareFor(StringType))));
    assert.equal(stats.carried + stats.written, 0);
  });

  test("keeps the whole's order while written segments are framed on the pool", async () => {
    const next = rng(0x9a11);
    const items = Array.from({ length: 24_000 }, () => {
      let s = "";
      for (let k = 8 + (next() % 1400); k > 0; k--) s += String.fromCharCode(97 + (next() % 26));
      return s;
    });
    const type = ArrayType(StringType);
    const tail = encodeBeast2PagedFor(type)(items.slice(12_000));
    const { blob } = await recut(type, [{ elements: items.slice(0, 12_000) }, { segments: refsOf(type, tail) }], { parallel: true });
    assert.deepEqual(blob, encodeBeast2PagedFor(type)(items));
  });

  test("refuses a piece whose keys do not ascend", async () => {
    await assert.rejects(recut(TableType, [{ elements: [[key(2), row(2)], [key(1), row(1)]] }]), /must ascend strictly in East order/);
    await assert.rejects(recut(NamesType, [{ elements: [key(1), key(1)] }]), /must ascend strictly in East order/);
  });

  test("refuses a segment that is not the one its reference describes", async () => {
    const blob = encodeBeast2PagedFor(TableType)(cases[0]!.valueOf(cases[0]!.elements.slice(0, 5_000)) as never);
    const refs = refsOf(TableType, blob);
    const opening = { elements: [[key(0), row(0)]] };
    await assert.rejects(recut(TableType, [opening, { segments: [{ ...refs[1]!, count: refs[1]!.count + 1 }] }]), /reference says/);
    await assert.rejects(recut(TableType, [opening, { segments: [{ ...refs[1]!, count: 0 }] }]), /at least one element/);

    const names = encodeBeast2PagedFor(NamesType)(new SortedSet([key(1)], compareFor(StringType)));
    await assert.rejects(recut(TableType, [opening, { segments: refsOf(NamesType, names) }]), /recut: a segment holds/);
  });

  test("refuses a type that is not a collection", () => {
    assert.throws(() => recutBeast2For(IntegerType), /Array, Set or Dict/);
  });

  describe("how long an element may be", () => {
    /** The Writer's segments of elements of any length, as references. */
    const segmentsOf = (type: EastType, elements: readonly unknown[]): Ref[] => {
      const segments: Beast2Segment[] = [];
      const writer = new Beast2ElementWriter(type, { segment: (segment) => { segments.push(segment); } }, { codec: "none", anyLength: true });
      for (const element of elements) writer.add(element as never);
      writer.finish();
      return segments.map((segment) => ({ count: segment.count, fence: segment.fence, read: () => segment.blob, carve: () => segment.blob }));
    };
    const wholeOf = (type: EastType, elements: readonly unknown[]): Uint8Array => spliceBeast2(segmentsOf(type, elements).map((ref) => ref.carve()));

    for (const c of wideCases) {
      test(`takes ${c.name} of the limit, and refuses one a byte longer and goes on`, async () => {
        const { blob } = await recut(c.type, [{ elements: [c.at(0, 8), c.at(1, ELEMENT_MAX_BYTES)] }, { elements: [c.at(2, 8)] }], { codec: "none" });
        assert.ok(Buffer.compare(blob, wholeOf(c.type, [c.at(0, 8), c.at(1, ELEMENT_MAX_BYTES), c.at(2, 8)])) === 0);
        await assert.rejects(recut(c.type, [{ elements: [c.at(0, 8), c.at(1, ELEMENT_MAX_BYTES + 1)] }], { codec: "none" }), tooLong(c.named(1), ELEMENT_MAX_BYTES + 1));

        const typeValue = toEastTypeValue(c.type);
        const parts: Uint8Array[] = [];
        const recutter = new Recutter<Ref>(typeValue, elementReaderFor(typeValue), {
          written: (segment) => { parts.push(segment.blob); },
          carried: (segment) => { parts.push(segment.carve()); },
        }, { codec: "none" });
        const refuses = (): Promise<void> => assert.rejects(recutter.element(c.at(1, ELEMENT_MAX_BYTES + 1)), tooLong(c.named(1), ELEMENT_MAX_BYTES + 1));
        await refuses();
        await recutter.element(c.at(0, 8));
        await refuses();
        await refuses();
        await recutter.element(c.at(1, 200));
        await recutter.element(c.at(2, 8));
        await recutter.finish();
        assert.ok(Buffer.compare(spliceBeast2(parts), wholeOf(c.type, [c.at(0, 8), c.at(1, 200), c.at(2, 8)])) === 0);
      });

      test(`moves ${c.name} longer than one may be, which a segment holds`, async () => {
        const held = [c.at(1, 8), c.at(2, ELEMENT_MAX_BYTES + 1), c.at(3, 8)];
        const { blob, stats } = await recut(c.type, [{ elements: [c.at(0, 8)] }, { segments: segmentsOf(c.type, held) }], { codec: "none" });
        assert.ok(Buffer.compare(blob, wholeOf(c.type, [c.at(0, 8), ...held])) === 0);
        assert.equal(stats.written, 1, "the segment that holds it is cut again, with the element before it");
        assert.equal(stats.carried, 1);
      });
    }
  });

  describe("a segment it reads", () => {
    // A row with a field of each kind the Writer writes one way and a decoder
    // reads more than one way.
    const Held = StructType({ id: IntegerType, xs: ArrayType(IntegerType), at: DateTimeType, x: FloatType, name: StringType });
    const HeldTable = DictType(StringType, Held);
    type HeldRow = { id: bigint; xs: bigint[]; at: Date; x: number; name: string };
    const held = (i: number): HeldRow => ({ id: BigInt(i), xs: [1n, 2n], at: new Date(0), x: 1.5, name: "a" });
    const keyBytes = encodeBeast2FenceFor(StringType);

    /** Bytes written with a writer's own calls. */
    const bytesOf = (write: (writer: BufferWriter) => void): Uint8Array => {
      const writer = new BufferWriter();
      write(writer);
      return writer.toUint8Array().slice();
    };
    /** The fields of {@link held}'s row as the Writer writes them, in order. */
    const fields = (i: number): Record<keyof HeldRow, Uint8Array> => ({
      id: bytesOf((w) => w.writeZigzag(BigInt(i))),
      xs: new Uint8Array([0x00, 0x02, 0x02, 0x04, 0x00]),
      at: bytesOf((w) => w.writeZigzag(0n)),
      x: bytesOf((w) => w.writeFloat64LE(1.5)),
      name: new Uint8Array([0x01, 0x61]),
    });
    /** A pair's bytes and its key's length: row `i`, with the fields given in
     *  place of the Writer's. */
    const pair = (i: number, instead: Partial<Record<keyof HeldRow, Uint8Array>> = {}): [bytes: Uint8Array, keyLength: number] => {
      const k = keyBytes(key(i));
      const parts = { ...fields(i), ...instead };
      return [new Uint8Array(Buffer.concat([k, parts.id, parts.xs, parts.at, parts.x, parts.name])), k.length];
    };
    /** The Writer's segments of elements given as their bytes, whatever the
     *  bytes are: how a test makes a segment no Writer wrote. */
    const segmentsOfBytes = (elements: [bytes: Uint8Array, keyLength: number][]): Ref[] => {
      const segments: Beast2Segment[] = [];
      const writer = new Beast2ElementWriter(HeldTable, { segment: (segment) => { segments.push(segment); } });
      for (const [bytes, keyLength] of elements) writer.addEncoded(bytes, keyLength);
      writer.finish();
      return segments.map((segment) => ({ count: segment.count, fence: segment.fence, read: () => segment.blob, carve: () => segment.blob }));
    };
    /** A re-cut of one element and then a segment of rows 1 to 3, which it
     *  reads: the whole does not start a segment where the piece does. */
    const recutReading = (rows: [bytes: Uint8Array, keyLength: number][]): Promise<{ blob: Uint8Array; stats: Beast2RecutStats }> =>
      recut(HeldTable, [{ elements: [[key(0), held(0)]] }, { segments: segmentsOfBytes(rows) }]);

    test("is moved by its bytes when they are the Writer's", async () => {
      const whole = new SortedMap(Array.from({ length: 4 }, (_, i): [string, HeldRow] => [key(i), held(i)]), compareFor(StringType));
      // The bytes this test writes by hand are the ones the Writer writes.
      assert.deepEqual(pair(2)[0], new Uint8Array(Buffer.concat([keyBytes(key(2)), encodeBeast2FenceFor(Held)(held(2))])));
      const { blob, stats } = await recutReading([pair(1), pair(2), pair(3)]);
      assert.deepEqual(blob, encodeBeast2PagedFor(HeldTable)(whole));
      assert.equal(stats.carried, 0);
    });

    test("is refused when an element decodes but is not the bytes the Writer writes for it", async () => {
      const refused = (instead: Partial<Record<keyof HeldRow, Uint8Array>>, message: RegExp): Promise<void> =>
        assert.rejects(recutReading([pair(1), pair(2, instead), pair(3)]), (err: unknown) => {
          assert.ok(err instanceof Beast2SegmentError, `a Beast2SegmentError, not ${String(err)}`);
          assert.match(err.message, message);
          return true;
        });
      // 2 is zigzag 4, one byte: not 0x84 0x00.
      await refused({ id: new Uint8Array([0x84, 0x00]) }, /an Integer is not a minimal varint/);
      // [1, 2] as two runs, where the Writer writes one.
      await refused({ xs: new Uint8Array([0x00, 0x01, 0x02, 0x01, 0x04, 0x00]) }, /an Array's elements are not written in one run/);
      // A millisecond past the last date a Date holds.
      await refused({ at: bytesOf((w) => w.writeZigzag(8_640_000_000_000_001n)) }, /a DateTime is outside the dates a Date holds/);
      // The negative NaN, which a decoder reads as NaN.
      await refused({ x: new Uint8Array([0, 0, 0, 0, 0, 0, 0xf8, 0xff]) }, /a Float is a NaN other than the one the Writer writes/);
      // U+0000 as two bytes.
      await refused({ name: new Uint8Array([0x02, 0xc0, 0x80]) }, /a String is not well-formed UTF-8/);

      // And in a key: its length as two bytes.
      const k = keyBytes(key(2));
      const padded = new Uint8Array(Buffer.concat([new Uint8Array([0x80 | k[0]!, 0x00]), k.subarray(1)]));
      const row = encodeBeast2FenceFor(Held)(held(2));
      await assert.rejects(recutReading([pair(1), [new Uint8Array(Buffer.concat([padded, row])), padded.length], pair(3)]), (err: unknown) =>
        err instanceof Beast2SegmentError && /a String's length is not a minimal varint/.test(err.message));
    });

    test("is refused when an element aliases a container of the element before it", async () => {
      // Row 2's `xs` as an alias to row 1's: a segment from before aliasing
      // was scoped to an element.
      await assert.rejects(recutReading([pair(1), pair(2, { xs: new Uint8Array([0x01, 0x01]) }), pair(3)]), (err: unknown) =>
        err instanceof Beast2SegmentError && /a container alias reaches outside its root element/.test(err.message));
    });

    test("is decoded to be stepped over when its elements hold a function, and moved by its bytes all the same", async () => {
      const Handlers = DictType(StringType, StructType({ id: IntegerType, run: FunctionType([IntegerType], IntegerType) }));
      const triple = East.compile(East.function([IntegerType], IntegerType, ($, x) => x.multiply(3n)), []);
      const elements = Array.from({ length: 40 }, (_, i): [string, { id: bigint; run: unknown }] => [key(i), { id: BigInt(i), run: triple }]);
      const valueOf = (part: typeof elements): never => new SortedMap(part, compareFor(StringType)) as never;
      const tail = encodeBeast2PagedFor(Handlers)(valueOf(elements.slice(1)));
      const reads = { count: 0 };
      const { blob, stats } = await recut(Handlers, [{ elements: elements.slice(0, 1) }, { segments: refsOf(Handlers, tail, reads) }]);
      assert.deepEqual(blob, encodeBeast2PagedFor(Handlers)(valueOf(elements)));
      assert.ok(reads.count >= 1, "the piece's segment was read");
      assert.equal(stats.carried, 0);
    });
  });
});
