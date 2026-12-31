/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Patching, held to its definition: a patch of a stored collection writes the
 * segments the Writer writes for `applyFor` of its value — every segment, byte
 * for byte — and reads exactly the segments it must. Every case here asserts
 * both, with the segments it reads worked out apart from the patch: from the
 * fences and the operations' keys, and from the segments of the result.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ArrayType,
  BlobType,
  BooleanType,
  DateTimeType,
  DictType,
  FloatType,
  IntegerType,
  NullType,
  OptionType,
  SetType,
  StringType,
  StructType,
  VariantType,
  type EastType,
  type ValueTypeOf,
} from "../../../types.js";
import { compareFor, equalFor, lessFor } from "../../../comparison.js";
import { printFor } from "../../east.js";
import { SortedMap, SortedSet, decodeBeast2For, isFrozenValue, none, some, variant, type option } from "../../../index.js";
import { ConflictError, applyFor, diffFor } from "../../../patch/index.js";
import { generateFuzzValues } from "../../../fuzz.js";
import { toEastTypeValue } from "../../../type_of_type.js";
import { BufferWriter } from "../../binary-utils.js";
import { buildV5Encoder, createV5EncodeContext } from "./codec.js";
import {
  Beast2ElementWriter,
  Beast2SegmentError,
  ELEMENT_MAX_BYTES,
  SEGMENT_MAX_BYTES,
  SEGMENT_MAX_COUNT,
  SEGMENT_MIN_BYTES,
  SEGMENT_MIN_COUNT,
  SEGMENT_TARGET_BYTES,
  SEGMENT_TARGET_COUNT,
  decodeBeast2FenceFor,
  encodeBeast2FenceFor,
  encodeBeast2PagedFor,
  patchBeast2For,
  patchBeast2LanderFor,
  patchBeast2LandingFor,
  segmentBoundaryHash,
  segmentKeyTypeOf,
  spliceBeast2,
  spliceBeast2Tail,
  type Beast2ElementWriterOptions,
  type Beast2PatchFold,
  type Beast2PatchOps,
  type Beast2PatchOptions,
  type Beast2PatchStats,
  type Beast2Segment,
  type Beast2SegmentRef,
} from "../index.js";
import { tooLong, wideCases } from "./segmented.spec.fixtures.js";

// =============================================================================
// The harness
// =============================================================================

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

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;
const ascending = (a: number, b: number): number => a - b;

/** The Writer's segments of a collection given as its elements, in order. */
function writeSegments(type: EastType, elements: Iterable<unknown>, options?: Beast2ElementWriterOptions): { segments: Beast2Segment[]; header: Uint8Array } {
  const segments: Beast2Segment[] = [];
  const writer = new Beast2ElementWriter(type, { segment: (segment) => { segments.push(segment); } }, options);
  for (const element of elements) writer.add(element as never);
  writer.finish();
  return { segments, header: writer.header };
}

/** The Writer's segments of a value: a Set iterates as its elements, a Dict as
 *  its pairs. */
const segmentsOf = (type: EastType, value: unknown, options?: Beast2ElementWriterOptions): { segments: Beast2Segment[]; header: Uint8Array } =>
  writeSegments(type, value as Iterable<unknown>, options);

/** A segment of the base, by reference: where it stood, and its bytes for the
 *  test's own sink, which takes them without a read. */
type Ref = Beast2SegmentRef & { readonly index: number; readonly blob: Uint8Array };

/** References to a base's segments. Every read is recorded, by position. */
function refsOf(base: readonly Beast2Segment[], reads: number[], logical: boolean): Ref[] {
  return base.map((segment, index) => ({
    count: segment.count,
    fence: segment.fence,
    ...(logical && { logicalBytes: segment.logicalBytes }),
    read: async () => {
      await Promise.resolve();
      reads.push(index);
      return segment.blob;
    },
    index,
    blob: segment.blob,
  }));
}

/** What a patch gave its sink, and what it read. */
type Run = {
  /** The result's segments, in order. */
  out: Uint8Array[];
  /** The base segments carried over, by position. */
  carried: number[];
  stats: Beast2PatchStats;
  /** The base segments read, by position, in the order they were read. */
  reads: number[];
};

/** Patches a base given by reference. The sink awaits, as a store's would. */
async function patchRefs(type: EastType, refs: readonly Ref[], ops: Beast2PatchOps, options?: Beast2PatchOptions): Promise<Omit<Run, "reads">> {
  const out: Uint8Array[] = [];
  const carried: number[] = [];
  const stats = await patchBeast2For<EastType, Ref>(type, options)(refs, ops, {
    written: async (segment) => { await Promise.resolve(); out.push(segment.blob); },
    carried: async (segment) => { await Promise.resolve(); carried.push(segment.index); out.push(segment.blob); },
  });
  return { out, carried, stats };
}

/** Patches a base. `logical` gives each reference its segment's logical size,
 *  as a caller that kept it would. */
async function run(type: EastType, base: readonly Beast2Segment[], ops: Beast2PatchOps, options: Beast2PatchOptions & { logical?: boolean } = {}): Promise<Run> {
  const { logical = false, ...patchOptions } = options;
  const reads: number[] = [];
  return { ...await patchRefs(type, refsOf(base, reads, logical), ops, patchOptions), reads };
}

/**
 * Where an operation lands, worked out apart from the patch: in the segment
 * whose fence is the greatest at or below its key, found here by bisection,
 * which is the first when the key is below every fence. An operation on a
 * collection of no segment lands in none.
 */
function landsIn(type: EastType, base: readonly Beast2Segment[]): (key: unknown) => number | null {
  const keyType = segmentKeyTypeOf(type)!;
  const compare = compareFor(keyType) as (a: unknown, b: unknown) => number;
  const decodeFence = decodeBeast2FenceFor(keyType);
  const fences = base.map((segment) => decodeFence(segment.fence));
  return (key) => {
    if (base.length === 0) return null;
    let lo = 0;
    let hi = base.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (compare(fences[mid], key) <= 0) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
}

/**
 * The segments a patch must read, worked out apart from it.
 *
 * Those its operations land in ({@link landsIn}). Of the others: a segment
 * that is not a segment of the result has to be opened, since its elements are
 * cut again; and one that is, is opened only for its logical size, when the
 * caller did not give it and the key after it in the result is not the one
 * that followed it in the base.
 */
function mustRead(type: EastType, base: readonly Beast2Segment[], expected: readonly Beast2Segment[], keys: Iterable<unknown>, logical: boolean): { landing: number[]; reads: number[] } {
  const landsAt = landsIn(type, base);
  const landing = new Set<number>();
  for (const key of keys) {
    const at = landsAt(key);
    if (at !== null) landing.add(at);
  }
  const resultAt = new Map(expected.map((segment, i) => [hex(segment.fence), i]));
  const reads = new Set(landing);
  base.forEach((segment, i) => {
    if (landing.has(i)) return;
    const at = resultAt.get(hex(segment.fence));
    if (at === undefined || !sameBytes(expected[at]!.blob, segment.blob)) {
      reads.add(i);
      return;
    }
    const after = expected[at + 1];
    const followed = base[i + 1];
    if (!logical && after !== undefined && (followed === undefined || !sameBytes(after.fence, followed.fence))) reads.add(i);
  });
  return { landing: [...landing].sort(ascending), reads: [...reads].sort(ascending) };
}

/** Holds a result's segments to the Writer's, one by one. */
function assertSegments(actual: readonly Uint8Array[], expected: readonly Beast2Segment[], what: string): void {
  const n = Math.min(actual.length, expected.length);
  for (let i = 0; i < n; i++) {
    assert.ok(sameBytes(actual[i]!, expected[i]!.blob), `${what}: segment ${i} of ${expected.length} is not the Writer's`);
  }
  assert.equal(actual.length, expected.length, `${what}: segments`);
}

/**
 * The defining property, for a base, the operations and the value they come
 * to: the patch writes the Writer's segments of that value, under its header;
 * reads exactly the segments it must, each once and those its operations land
 * in in order; and says what it did. Run with and without each segment's
 * logical size given, which changes only what it reads. And the walk of where
 * operations land answers each key, given in turn, with the segment it lands
 * in.
 *
 * @returns the base's segments, the result's, and the run without sizes
 */
async function holds(
  type: EastType,
  before: unknown,
  after: unknown,
  ops: () => Beast2PatchOps,
  keys: readonly unknown[],
  options: Beast2PatchOptions = {},
  given?: { base: Beast2Segment[] },
): Promise<{ base: Beast2Segment[]; expected: Beast2Segment[]; run: Run }> {
  const { fold: _fold, ...writerOptions } = options;
  const base = given?.base ?? segmentsOf(type, before, writerOptions).segments;
  const expected = segmentsOf(type, after, writerOptions);
  let first: Run | undefined;
  for (const logical of [false, true]) {
    const what = logical ? "with logical sizes" : "without logical sizes";
    const r = await run(type, base, ops(), { ...options, logical });
    assertSegments(r.out, expected.segments, what);
    assert.ok(sameBytes(r.stats.header, expected.header), `${what}: header`);

    const must = mustRead(type, base, expected.segments, keys, logical);
    assert.deepEqual([...r.reads].sort(ascending), must.reads, `${what}: segments read`);
    assert.deepEqual(r.reads.filter((i) => must.landing.includes(i)), must.landing, `${what}: the segments operations land in are read in order`);
    assert.equal(r.stats.landed, must.landing.length, `${what}: landed`);
    assert.equal(r.stats.ops, keys.length, `${what}: ops`);
    assert.equal(r.stats.carried, r.carried.length, `${what}: carried`);
    assert.equal(r.stats.carried + r.stats.written, expected.segments.length, `${what}: carried and written`);
    for (const i of r.carried) assert.ok(!must.landing.includes(i), `${what}: segment ${i} was carried though an operation landed in it`);
    assert.deepEqual(patchBeast2LandingFor(type)(base, keys), must.landing, `${what}: landing`);
    first ??= r;
  }
  const land = patchBeast2LanderFor(type)(base);
  assert.deepEqual(keys.map((key) => land(key)), keys.map(landsIn(type, base)), "where each key lands, given in turn");
  // And the segments are those of the Writer's one blob of the value.
  const whole = first!.out.length > 0
    ? spliceBeast2(first!.out)
    : new Uint8Array(Buffer.concat([first!.stats.header, spliceBeast2Tail([], first!.stats.header.length)]));
  assert.ok(sameBytes(whole, encodeBeast2PagedFor(type, writerOptions)(after as never)), "the whole is the Writer's blob");
  return { base, expected: expected.segments, run: first! };
}

/** The defining property for East's own patch operations: the value they come
 *  to is `applyFor`'s. */
function check(type: EastType, before: unknown, ops: SortedMap<any, any>, options: Beast2PatchOptions = {}, given?: { base: Beast2Segment[] }): Promise<{ base: Beast2Segment[]; expected: Beast2Segment[]; run: Run }> {
  const after = (applyFor(type) as (base: unknown, patch: unknown) => unknown)(before, variant("patch", ops));
  return holds(type, before, after, () => ops, [...ops.keys()], options, given);
}

/** The operations that take one Dict to another: a `delete` of what only the
 *  first holds, an `insert` of what only the second does, an `update` by the
 *  value's own patch where they differ. */
function opsBetween(keyType: EastType, valueType: EastType, before: SortedMap<any, any>, after: SortedMap<any, any>): SortedMap<any, any> {
  const valueEqual = equalFor(valueType) as (a: unknown, b: unknown) => boolean;
  const valueDiff = diffFor(valueType) as (a: unknown, b: unknown) => unknown;
  const ops = new SortedMap<any, any>(undefined, compareFor(keyType));
  for (const [k, held] of before) {
    if (!after.has(k)) ops.set(k, variant("delete", held));
    else if (!valueEqual(held, after.get(k))) ops.set(k, variant("update", valueDiff(held, after.get(k))));
  }
  for (const [k, value] of after) {
    if (!before.has(k)) ops.set(k, variant("insert", value));
  }
  return ops;
}

/** The operations that take one Set to another. */
function setOpsBetween(keyType: EastType, before: SortedSet<any>, after: SortedSet<any>): SortedMap<any, any> {
  const ops = new SortedMap<any, any>(undefined, compareFor(keyType));
  for (const k of before) if (!after.has(k)) ops.set(k, variant("delete", null));
  for (const k of after) if (!before.has(k)) ops.set(k, variant("insert", null));
  return ops;
}

// =============================================================================
// A table of narrow rows
// =============================================================================

const RowType = StructType({ id: IntegerType, name: StringType });
const TableType = DictType(StringType, RowType);
const NamesType = SetType(StringType);
const WideType = DictType(StringType, BlobType);
const TotalsType = DictType(StringType, IntegerType);

type Row = ValueTypeOf<typeof RowType>;

const stringOrder = compareFor(StringType) as (a: string, b: string) => number;
const key = (i: number): string => `k${String(i).padStart(7, "0")}`;
const row = (i: number): Row => ({ id: BigInt(i), name: `row-${i}` });

/** A table and how the Writer cut it. Its `n` rows are at the even keys, so an
 *  odd key is one it does not hold. */
type Layout = {
  n: number;
  before: SortedMap<string, Row>;
  base: Beast2Segment[];
  /** The row each segment starts at, then `n`. */
  starts: number[];
};

function layoutOf(n: number): Layout {
  const before = new SortedMap(Array.from({ length: n }, (_, i) => [key(2 * i), row(i)] as [string, Row]), stringOrder);
  const base = segmentsOf(TableType, before).segments;
  const starts = [0];
  for (const segment of base) starts.push(starts[starts.length - 1]! + segment.count);
  return { n, before, base, starts };
}

/** The rows of segment `s`: from the first to past the last. */
const rowsOf = (l: Layout, s: number): [number, number] => [l.starts[s]!, l.starts[s + 1]!];
const firstOf = (l: Layout, s: number): number => l.starts[s]!;
const lastOf = (l: Layout, s: number): number => l.starts[s + 1]! - 1;
const insideOf = (l: Layout, s: number): number => (l.starts[s]! + l.starts[s + 1]!) >> 1;

type Kind = "insert" | "delete" | "update";

/** An edit of a table: an `insert` just after row `i` (at the odd key that
 *  follows it), or a `delete` or an `update` of row `i`. */
type Edit = readonly [row: number, kind: Kind];

const rowDiff = diffFor(RowType) as (a: Row, b: Row) => unknown;

/** A table's operations for edits, each as East's patch has it. */
function tableOps(l: Layout, edits: Iterable<Edit>, extra: Iterable<readonly [string, unknown]> = []): SortedMap<string, unknown> {
  const ops = new SortedMap<string, unknown>(undefined, stringOrder);
  for (const [i, kind] of edits) {
    if (kind === "insert") {
      ops.set(key(2 * i + 1), variant("insert", { id: BigInt(-i - 1), name: `new-${i}` }));
      continue;
    }
    const held = l.before.get(key(2 * i));
    assert.ok(held !== undefined, `row ${i}`);
    ops.set(key(2 * i), kind === "delete" ? variant("delete", held) : variant("update", rowDiff(held, { id: held.id, name: `${held.name}!` })));
  }
  for (const [k, op] of extra) ops.set(k, op);
  return ops;
}

const newRow = (name: string): unknown => variant("insert", { id: -1n, name });

const table = layoutOf(20_000);
const segments = table.base.length;
const middle = segments >> 1;

describe("beast2 v5 patch: a Dict of narrow rows", () => {
  test("the table is cut into enough segments to tell them apart", () => {
    assert.ok(segments >= 10, `${segments} segments`);
  });

  /** Each a place in the table, and the edits that fall there. */
  const places: [string, (l: Layout) => SortedMap<string, unknown>][] = [
    ["an insert before the first key", (l) => tableOps(l, [], [["a", newRow("first")]])],
    ["an insert after the last key", (l) => tableOps(l, [], [["z", newRow("last")]])],
    ["inserts before the first key and after the last", (l) => tableOps(l, [], [["a", newRow("first")], ["z", newRow("last")]])],
  ];
  for (const [name, s] of [["the first segment", 0], ["a middle segment", middle], ["the last segment", segments - 1]] as const) {
    for (const kind of ["delete", "update"] as const) {
      places.push([`${kind === "delete" ? "a delete" : "an update"} of the first key of ${name}`, (l) => tableOps(l, [[firstOf(l, s), kind]])]);
      places.push([`${kind === "delete" ? "a delete" : "an update"} of the last key of ${name}`, (l) => tableOps(l, [[lastOf(l, s), kind]])]);
      places.push([`${kind === "delete" ? "a delete" : "an update"} inside ${name}`, (l) => tableOps(l, [[insideOf(l, s), kind]])]);
    }
    places.push([`an insert after the first key of ${name}`, (l) => tableOps(l, [[firstOf(l, s), "insert"]])]);
    places.push([`an insert after the last key of ${name}`, (l) => tableOps(l, [[lastOf(l, s), "insert"]])]);
    places.push([`an insert inside ${name}`, (l) => tableOps(l, [[insideOf(l, s), "insert"]])]);
    places.push([`every operation at once at the first key of ${name}, at its last and inside it`, (l) => tableOps(l, [
      [firstOf(l, s), "update"], [firstOf(l, s), "insert"],
      [insideOf(l, s) - 1, "delete"], [insideOf(l, s), "update"], [insideOf(l, s), "insert"],
      [lastOf(l, s), "delete"], [lastOf(l, s) - 1, "insert"],
    ])]);
  }
  for (const [name, ops] of places) {
    test(`writes what the Writer writes after ${name}`, async () => {
      await check(TableType, table.before, ops(table), {}, table);
    });
  }

  for (const kind of ["insert", "delete", "update"] as const) {
    test(`writes what the Writer writes after ${kind === "insert" ? "an insert" : kind === "delete" ? "a delete" : "an update"} in every segment`, async () => {
      const { run: r } = await check(TableType, table.before, tableOps(table, table.base.map((_, s) => [insideOf(table, s), kind] as const)), {}, table);
      assert.equal(r.stats.landed, segments);
      assert.equal(r.stats.carried, 0);
    });

    test(`carries the segments between after ${kind === "insert" ? "an insert" : kind === "delete" ? "a delete" : "an update"} in every other segment`, async () => {
      const touched = table.base.map((_, s) => s).filter((s) => s % 2 === 0);
      const { run: r } = await check(TableType, table.before, tableOps(table, touched.map((s) => [insideOf(table, s), kind] as const)), {}, table);
      assert.equal(r.stats.landed, touched.length);
      assert.equal(r.stats.carried, segments - touched.length);
      assert.equal(r.reads.length, touched.length, "nothing is read but the segments the operations land in");
    });
  }

  test("reads one segment and writes one for a one-row update, whatever the table holds", async () => {
    for (const n of [1_000, 20_000, 120_000]) {
      const l = n === table.n ? table : layoutOf(n);
      const at = l.n >> 1;
      const { run: r } = await check(TableType, l.before, tableOps(l, [[at, "update"]]), {}, l);
      assert.deepEqual([r.reads.length, r.stats.written, r.stats.carried], [1, 1, l.base.length - 1], `${n} rows`);
    }
  });

  test("carries every segment, reading none, when there is no operation", async () => {
    const { run: r } = await check(TableType, table.before, tableOps(table, []), {}, table);
    assert.equal(r.stats.carried, segments);
    assert.equal(r.stats.written, 0);
    assert.deepEqual(r.reads, []);
  });

  test("takes more operations in one segment than the segment holds elements", async () => {
    const [from, to] = rowsOf(table, middle);
    const extra: [string, unknown][] = [];
    // 5,000 keys between two neighbouring rows, and so in one segment.
    for (let j = 0; j < 5_000; j++) extra.push([`${key(2 * insideOf(table, middle) + 1)}-${String(j).padStart(5, "0")}`, newRow(`many-${j}`)]);
    const edits: Edit[] = [];
    for (let i = from; i < to; i++) {
      if (i % 3 === 0) edits.push([i, "delete"]);
      else if (i % 3 === 1) edits.push([i, "update"]);
    }
    const ops = tableOps(table, edits, extra);
    assert.ok(ops.size > SEGMENT_MAX_COUNT, `${ops.size} operations`);
    const { run: r } = await check(TableType, table.before, ops, {}, table);
    assert.equal(r.stats.landed, 1);
    assert.ok(r.stats.written >= 2, `a segment grown past ${SEGMENT_MAX_COUNT} elements is cut: ${r.stats.written} written`);
  });

  test("writes what the Writer writes for random operations over the whole table", async () => {
    const next = rng(0x9a7c41);
    for (let round = 0; round < 6; round++) {
      // From a handful of operations to one in three rows.
      const one = [5_000, 700, 60, 9, 3, 2][round]!;
      const edits: Edit[] = [];
      for (let i = 0; i < table.n; i++) {
        if (next() % one !== 0) continue;
        edits.push([i, (["insert", "delete", "update"] as const)[next() % 3]!]);
        if (next() % 4 === 0) edits.push([i, "insert"]);
      }
      await check(TableType, table.before, tableOps(table, edits), {}, table);
    }
  });
});

// =============================================================================
// Shapes
// =============================================================================

describe("beast2 v5 patch: a collection that changes shape", () => {
  test("joins a segment shrunk below the rule's minimum to its neighbours", async () => {
    const [from, to] = rowsOf(table, middle);
    const edits: Edit[] = [];
    for (let i = from; i < to; i++) if (i !== from + 5 && i !== from + 6 && i !== to - 2) edits.push([i, "delete"]);
    assert.ok(to - from - edits.length < SEGMENT_MIN_COUNT);
    const { base, expected } = await check(TableType, table.before, tableOps(table, edits), {}, table);
    assert.ok(expected.length < base.length, "the three rows left are not a segment of their own");
  });

  test("leaves the segments around a segment deleted whole as they were", async () => {
    const [from, to] = rowsOf(table, middle);
    const { run: r } = await check(TableType, table.before, tableOps(table, Array.from({ length: to - from }, (_, j) => [from + j, "delete"] as const)), {}, table);
    assert.equal(r.stats.landed, 1);
  });

  test("writes what the Writer writes after a run of segments is deleted", async () => {
    const from = firstOf(table, middle - 2);
    const to = lastOf(table, middle + 1) + 1;
    await check(TableType, table.before, tableOps(table, Array.from({ length: to - from }, (_, j) => [from + j, "delete"] as const)), {}, table);
  });

  test("writes no segment, under the Writer's header, once every element is deleted", async () => {
    const { run: r } = await check(TableType, table.before, tableOps(table, Array.from({ length: table.n }, (_, i) => [i, "delete"] as const)), {}, table);
    assert.deepEqual(r.out, []);
    assert.equal(r.stats.carried + r.stats.written, 0);
  });

  test("writes what the Writer writes once every element but the first, or but the last, is deleted", async () => {
    await check(TableType, table.before, tableOps(table, Array.from({ length: table.n - 1 }, (_, i) => [i + 1, "delete"] as const)), {}, table);
    await check(TableType, table.before, tableOps(table, Array.from({ length: table.n - 1 }, (_, i) => [i, "delete"] as const)), {}, table);
  });

  test("writes what the Writer writes for inserts into an empty collection", async () => {
    const empty = new SortedMap<string, Row>(undefined, stringOrder);
    for (const n of [1, 2, SEGMENT_MIN_COUNT, 6_000]) {
      const ops = new SortedMap<string, unknown>(Array.from({ length: n }, (_, i) => [key(i), newRow(`into-empty-${i}`)] as [string, unknown]), stringOrder);
      const { run: r } = await check(TableType, empty, ops);
      assert.deepEqual(r.reads, [], `${n} inserts`);
    }
    const { run: r } = await check(TableType, empty, new SortedMap<string, unknown>(undefined, stringOrder));
    assert.deepEqual(r.out, []);
  });

  test("writes what the Writer writes for every operation on a collection of one element", async () => {
    const one = layoutOf(1);
    await check(TableType, one.before, tableOps(one, [[0, "update"]]), {}, one);
    await check(TableType, one.before, tableOps(one, [[0, "insert"]]), {}, one);
    await check(TableType, one.before, tableOps(one, [], [["a", newRow("before")]]), {}, one);
    await check(TableType, one.before, tableOps(one, [[0, "update"], [0, "insert"]], [["a", newRow("before")]]), {}, one);
    const { run: r } = await check(TableType, one.before, tableOps(one, [[0, "delete"]]), {}, one);
    assert.deepEqual(r.out, []);
  });

  test("writes what the Writer writes for operations on a collection of one segment", async () => {
    const small = layoutOf(200);
    assert.equal(small.base.length, 1);
    const next = rng(0x51e6);
    for (let round = 0; round < 8; round++) {
      const edits: Edit[] = [];
      for (let i = 0; i < small.n; i++) {
        if (next() % 4 === 0) edits.push([i, (["insert", "delete", "update"] as const)[next() % 3]!]);
      }
      await check(TableType, small.before, tableOps(small, edits), {}, small);
    }
  });

  test("cuts a segment that inserts grow past the rule's most bytes", async () => {
    const wide = (i: number): Uint8Array => new Uint8Array(256 * 1024).fill(i);
    const before = new SortedMap(Array.from({ length: 48 }, (_, i) => [key(2 * i), wide(i)] as [string, Uint8Array]), stringOrder);
    const ops = new SortedMap<string, unknown>(undefined, stringOrder);
    // 40 rows of 256 KiB between two neighbours: 10 MiB in one place.
    for (let j = 0; j < 40; j++) ops.set(`${key(41)}-${String(j).padStart(2, "0")}`, variant("insert", wide(100 + j)));
    const { base, expected, run: r } = await check(WideType, before, ops, { codec: "none" });
    assert.equal(r.stats.landed, 1);
    assert.ok(expected.length > base.length);
  });

  test("writes what the Writer writes for an element larger than a segment's most bytes", async () => {
    const before = new SortedMap(Array.from({ length: 48 }, (_, i) => [key(2 * i), new Uint8Array(256 * 1024).fill(i)] as [string, Uint8Array]), stringOrder);
    const huge = new Uint8Array(SEGMENT_MAX_BYTES + 1024 * 1024).fill(7);
    const blobDiff = diffFor(BlobType) as (a: Uint8Array, b: Uint8Array) => unknown;
    const ops = new SortedMap<string, unknown>([
      [key(21), variant("insert", huge)],
      [key(60), variant("update", blobDiff(before.get(key(60))!, huge))],
    ], stringOrder);
    const { expected } = await check(WideType, before, ops, { codec: "none" });
    assert.ok(expected.some((segment) => segment.logicalBytes > SEGMENT_MAX_BYTES), "a segment that holds it is past the rule's most bytes");
  });
});

describe("beast2 v5 patch: a collection that holds an element longer than one may be", () => {
  const LONGER = ELEMENT_MAX_BYTES + 1;
  const blobDiff = diffFor(BlobType) as (a: Uint8Array, b: Uint8Array) => unknown;
  type Entry = readonly [key: unknown, op: unknown];

  for (const c of wideCases.filter(({ type }) => type.type !== "Array")) {
    const dict = c.type.type === "Dict";
    const keyOf = (element: unknown): unknown => dict ? (element as [string, Uint8Array])[0] : element;
    const compare = compareFor(segmentKeyTypeOf(c.type)!) as (a: unknown, b: unknown) => number;
    const valueOf = (elements: readonly unknown[]): unknown =>
      dict ? new SortedMap(elements as [string, Uint8Array][], compare) : new SortedSet(elements, compare);
    /** Nine elements of 200 KiB, the longer one, and seven more. */
    const LONG = 9;
    const elements = (): unknown[] => Array.from({ length: 17 }, (_, i) => c.at(2 * i, i === LONG ? LONGER : 200 * 1024));

    const removal = (element: unknown): Entry => [keyOf(element), variant("delete", dict ? (element as [string, Uint8Array])[1] : null)];
    const insertion = (element: unknown): Entry => [keyOf(element), variant("insert", dict ? (element as [string, Uint8Array])[1] : null)];
    const change = (from: unknown, to: unknown): Entry =>
      [keyOf(from), variant("update", blobDiff((from as [string, Uint8Array])[1], (to as [string, Uint8Array])[1]))];
    const patchOf = (entries: readonly Entry[]): SortedMap<unknown, unknown> => new SortedMap(entries as [unknown, unknown][], compare);

    test(`writes what the Writer writes for each operation in its segment and in the one before: ${c.name}`, async () => {
      const held = elements();
      const before = valueOf(held);
      const { segments: base } = segmentsOf(c.type, before, { codec: "none", anyLength: true });
      const at = base.findIndex((segment) => segment.logicalBytes > ELEMENT_MAX_BYTES);
      const starts = base.map((_, s) => base.slice(0, s).reduce((sum, segment) => sum + segment.count, 0));
      assert.ok(at >= 1 && base[at]!.count >= 2 && at + 1 < base.length, `a segment before it, elements beside it, and a segment after: ${base.map(({ count }) => count).join(", ")}`);
      assert.equal(starts[at + 1], LONG + 1, "it is its segment's last");

      for (let i = starts[at - 1]!; i <= LONG; i++) {
        const element = held[i]!;
        const entries: [string, Entry][] = [
          [i === LONG ? "removed" : "a neighbour removed", removal(element)],
          ["one put after it", insertion(c.at(2 * i + 1, 300))],
          ...(dict ? [[i === LONG ? "made short" : "a neighbour changed", change(element, c.at(2 * i, 300))] as [string, Entry]] : []),
        ];
        for (const [name, entry] of entries) {
          const what = `element ${i} of ${held.length}, ${name}`;
          const ops = patchOf([entry]);
          const after = (applyFor(c.type) as (base: unknown, patch: unknown) => unknown)(before, variant("patch", ops));
          const r = await run(c.type, base, ops, { codec: "none" });
          assertSegments(r.out, segmentsOf(c.type, after, { codec: "none", anyLength: true }).segments, what);
        }
      }
    });

    test(`refuses an operation that makes one, by its key: ${c.name}`, async () => {
      const held = elements();
      const { segments: base } = segmentsOf(c.type, valueOf(held), { codec: "none", anyLength: true });
      const refused = (entry: Entry, i: number, bytes: number): Promise<void> =>
        assert.rejects(run(c.type, base, patchOf([entry]), { codec: "none" }), tooLong(c.named(i), bytes));
      for (const i of [1, 2 * LONG - 1, 2 * LONG + 1, 33]) await refused(insertion(c.at(i, LONGER)), i, LONGER);
      if (dict) {
        await refused(change(held[3], c.at(6, LONGER)), 6, LONGER);
        // One that is there already, changed and no shorter than one may be.
        await refused(change(held[LONG], c.at(2 * LONG, LONGER + 1)), 2 * LONG, LONGER + 1);
      }
      // One of the limit is made.
      const ops = patchOf([insertion(c.at(1, ELEMENT_MAX_BYTES))]);
      const after = valueOf([held[0], c.at(1, ELEMENT_MAX_BYTES), ...held.slice(1)]);
      assertSegments((await run(c.type, base, ops, { codec: "none" })).out, segmentsOf(c.type, after, { codec: "none", anyLength: true }).segments, "one of the limit");
    });
  }

  test("refuses one that a fold makes, by its key", async () => {
    const before = new SortedMap([[key(1), Uint8Array.of(1)]], stringOrder);
    const { segments: base } = segmentsOf(WideType, before);
    const long = new Uint8Array(ELEMENT_MAX_BYTES);
    await assert.rejects(run(WideType, base, new SortedMap([[key(1), null]], stringOrder), { fold: () => some(long) }),
      tooLong(`the element at key "${key(1)}"`, ELEMENT_MAX_BYTES + 4 + 9));
  });
});

// =============================================================================
// The cut rule's edges
// =============================================================================

describe("beast2 v5 patch: at the cut rule's bounds", () => {
  const integerOrder = compareFor(IntegerType) as (a: bigint, b: bigint) => number;
  const IntegersType = SetType(IntegerType);

  for (const bound of [SEGMENT_MIN_COUNT, SEGMENT_TARGET_COUNT, SEGMENT_MAX_COUNT]) {
    test(`writes what the Writer writes for narrow elements either side of ${bound}`, async () => {
      for (const n of [bound - 1, bound, bound + 1]) {
        // Every third integer, so one may be put between any two.
        const before = new SortedSet(Array.from({ length: n }, (_, i) => BigInt(3 * i)), integerOrder);
        const at = BigInt(3 * (n >> 1));
        const ops = (entries: [bigint, unknown][]): SortedMap<bigint, unknown> => new SortedMap(entries, integerOrder);
        await check(IntegersType, before, ops([[at + 1n, variant("insert", null)]]));
        await check(IntegersType, before, ops([[at, variant("delete", null)]]));
        await check(IntegersType, before, ops([[at, variant("delete", null)], [at + 1n, variant("insert", null)], [at + 2n, variant("insert", null)]]));
        await check(IntegersType, before, ops([[-1n, variant("insert", null)], [BigInt(3 * n), variant("insert", null)]]));
      }
    });
  }

  const sizeOfKey = encodeBeast2FenceFor(StringType);
  const sizeOfBlob = encodeBeast2FenceFor(BlobType);
  /** A blob that makes its pair's canonical bytes exactly `elementBytes`. */
  function blobFor(k: string, elementBytes: number, fill: number): Uint8Array {
    const keyBytes = sizeOfKey(k).length;
    let n = elementBytes - keyBytes - 1;
    while (keyBytes + sizeOfBlob(new Uint8Array(n)).length > elementBytes) n--;
    assert.equal(keyBytes + sizeOfBlob(new Uint8Array(n)).length, elementBytes);
    return new Uint8Array(n).fill(fill);
  }

  for (const [name, bound, rows] of [["least", SEGMENT_MIN_BYTES, 9], ["target", SEGMENT_TARGET_BYTES, 6], ["most", SEGMENT_MAX_BYTES, 3]] as const) {
    test(`writes what the Writer writes for wide elements either side of the rule's ${name} bytes`, async () => {
      const blobDiff = diffFor(BlobType) as (a: Uint8Array, b: Uint8Array) => unknown;
      for (const d of [-1, 0, 1]) {
        const before = new SortedMap(Array.from({ length: rows }, (_, i) => [key(2 * i), blobFor(key(2 * i), bound + d, i)] as [string, Uint8Array]), stringOrder);
        const at = rows >> 1;
        const ops = new SortedMap<string, unknown>([
          [key(2 * at - 1), variant("insert", blobFor(key(2 * at - 1), bound + d, 200))],
          [key(2 * at), variant("update", blobDiff(before.get(key(2 * at))!, blobFor(key(2 * at), bound - d, 201)))],
          [key(2 * at + 2), variant("delete", before.get(key(2 * at + 2))!)],
        ], stringOrder);
        await check(WideType, before, ops, { codec: "none" });
      }
    });
  }

  test("writes what the Writer writes for keys the rule's hash does and does not start a segment at", async () => {
    const hashOf = (k: string): number => segmentBoundaryHash(sizeOfKey(k));
    // Below the rule's lowest threshold a key starts a segment wherever the
    // minimum is met; above its highest, only where a maximum forces one.
    const lowest = 2 ** 32 / SEGMENT_TARGET_COUNT / 4;
    const highest = (2 ** 32 / SEGMENT_TARGET_COUNT) * 4;
    const absent = Array.from({ length: table.n }, (_, i) => i);
    const starting = absent.filter((i) => hashOf(key(2 * i + 1)) < lowest);
    const never = absent.filter((i) => hashOf(key(2 * i + 1)) >= highest).slice(0, 64);
    assert.ok(starting.length >= 2 && never.length === 64, `${starting.length} keys start a segment`);

    const fencesOf = (result: readonly Beast2Segment[]): Set<string> => new Set(result.map((segment) => hex(segment.fence)));
    const startsOne = (fences: Set<string>, i: number): boolean => fences.has(hex(sizeOfKey(key(2 * i + 1))));

    const cut = fencesOf((await check(TableType, table.before, tableOps(table, starting.map((i) => [i, "insert"] as const)), {}, table)).expected);
    assert.ok(starting.some((i) => startsOne(cut, i)), "an inserted key the hash cuts at starts a segment");
    const uncut = fencesOf((await check(TableType, table.before, tableOps(table, never.map((i) => [i, "insert"] as const)), {}, table)).expected);
    assert.ok(!never.some((i) => startsOne(uncut, i)), "an inserted key the hash never cuts at starts none");

    // Every key a segment starts at, deleted: each seam is decided again.
    const fences = table.base.map((_, s) => [firstOf(table, s), "delete"] as const);
    await check(TableType, table.before, tableOps(table, fences), {}, table);
    await check(TableType, table.before, tableOps(table, [...fences, ...starting.map((i) => [i, "insert"] as const)]), {}, table);
  });
});

// =============================================================================
// Types
// =============================================================================

/** A key type, the keys most likely to be ordered or encoded wrongly, and a
 *  way to draw more. */
type KeyCase = { name: string; type: EastType; hard: unknown[]; draw: (next: () => number) => unknown };

function drawString(next: () => number): string {
  let s = "";
  for (let k = next() % 10; k >= 0; k--) {
    const r = next() % 8;
    if (r < 5) s += String.fromCodePoint(0x20 + (next() % 0x5f));
    else if (r < 7) {
      // The basic plane, less its surrogates.
      const c = next() % (0x10000 - 0x800);
      s += String.fromCodePoint(c < 0xd800 ? c : c + 0x800);
    } else s += String.fromCodePoint(0x10000 + (next() % 0x100000));
  }
  return s;
}

const drawInteger = (next: () => number): bigint => BigInt.asIntN(64, (BigInt(next()) << 32n) | BigInt(next()));
const drawFloat = (next: () => number): number => (next() - 2 ** 31) * 2 ** ((next() % 128) - 64);
const drawDate = (next: () => number): Date => new Date(Math.floor((next() / 2 ** 32 - 0.5) * 2 * 8.64e15));
const drawBlob = (next: () => number): Uint8Array => Uint8Array.from({ length: next() % 24 }, () => next() % 256);

const PairType = StructType({ a: IntegerType, b: StringType });
const EitherType = VariantType({ x: IntegerType, y: StringType });

const keyCases: KeyCase[] = [
  {
    name: "Integer",
    type: IntegerType,
    hard: [-(2n ** 63n), 2n ** 63n - 1n, -1n, 0n, 1n, -(2n ** 63n) + 1n, 2n ** 63n - 2n],
    draw: drawInteger,
  },
  {
    name: "Float",
    type: FloatType,
    hard: [NaN, Infinity, -Infinity, 0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE, Number.EPSILON, 1, -1],
    draw: drawFloat,
  },
  {
    name: "String",
    type: StringType,
    hard: ["", "\u0000", "\u0000\u0000", "\u{10FFFF}", "\u{10000}", "\u{FFFF}", "\u{E000}", "\u{1F600}", "a", "a\u0000", "é", "x".repeat(5_000)],
    draw: drawString,
  },
  {
    name: "DateTime",
    type: DateTimeType,
    hard: [new Date(-8.64e15), new Date(8.64e15), new Date(-1), new Date(0), new Date(1), new Date(-62_135_596_800_000)],
    draw: drawDate,
  },
  {
    name: "Blob",
    type: BlobType,
    hard: [new Uint8Array(0), Uint8Array.of(0), Uint8Array.of(0, 0), Uint8Array.of(255), Uint8Array.of(255, 0), new Uint8Array(5_000).fill(9)],
    draw: drawBlob,
  },
  { name: "Boolean", type: BooleanType, hard: [false, true], draw: (next) => next() % 2 === 0 },
  { name: "Null", type: NullType, hard: [null], draw: () => null },
  {
    name: "a Struct",
    type: PairType,
    hard: [{ a: -(2n ** 63n), b: "" }, { a: 2n ** 63n - 1n, b: "\u{10FFFF}" }, { a: 0n, b: "\u0000" }, { a: 0n, b: "" }],
    draw: (next) => ({ a: BigInt(next() % 50) - 25n, b: drawString(next) }),
  },
  {
    name: "a Variant",
    type: EitherType,
    hard: [variant("x", -(2n ** 63n)), variant("x", 2n ** 63n - 1n), variant("y", ""), variant("y", "\u{10FFFF}")],
    draw: (next) => next() % 2 === 0 ? variant("x", drawInteger(next)) : variant("y", drawString(next)),
  },
  {
    name: "an Option",
    type: OptionType(DateTimeType),
    hard: [none, some(new Date(-8.64e15)), some(new Date(8.64e15)), some(new Date(0))],
    draw: (next) => next() % 16 === 0 ? none : some(drawDate(next)),
  },
];

describe("beast2 v5 patch: keys of every type", () => {
  for (const c of keyCases) {
    /** The hardest keys and thousands more, each once, in East order. */
    const universe = (): unknown[] => {
      const next = rng(0x6b65 + c.name.length);
      const keys = new SortedSet<unknown>(c.hard, compareFor(c.type));
      for (let i = 0; i < 6_000; i++) keys.add(c.draw(next));
      return [...keys];
    };

    test(`writes what the Writer writes for a Set of ${c.name} keys`, async () => {
      const type = SetType(c.type);
      const keys = universe();
      const next = rng(0x5e7 + keys.length);
      for (let round = 0; round < 3; round++) {
        const before = new SortedSet<unknown>(keys.filter(() => next() % 10 < 6), compareFor(c.type));
        const after = new SortedSet<unknown>(keys.filter((k) => before.has(k) ? next() % 10 < 8 : next() % 10 < 5), compareFor(c.type));
        // The hardest keys are always operated on, in one direction or the other.
        for (const k of c.hard) {
          if (before.has(k)) after.delete(k);
          else after.add(k);
        }
        await check(type, before, setOpsBetween(c.type, before, after));
      }
    });

    test(`writes what the Writer writes for a Dict of ${c.name} keys`, async () => {
      const type = DictType(c.type, IntegerType);
      const keys = universe();
      const next = rng(0xd1c7 + keys.length);
      for (let round = 0; round < 3; round++) {
        const before = new SortedMap<unknown, bigint>(keys.filter(() => next() % 10 < 6).map((k) => [k, BigInt(next() % 1000)]), compareFor(c.type));
        const after = new SortedMap<unknown, bigint>(undefined, compareFor(c.type));
        for (const k of keys) {
          const held = before.get(k);
          if (held === undefined) {
            if (next() % 10 < 5) after.set(k, BigInt(next() % 1000));
          } else if (next() % 10 < 8) after.set(k, next() % 2 === 0 ? held : held + 1n);
        }
        // The hardest keys are always operated on: deleted, updated or inserted.
        c.hard.forEach((k, i) => {
          const held = before.get(k);
          if (held === undefined) after.set(k, BigInt(i));
          else if (i % 2 === 0) after.delete(k);
          else after.set(k, held + 7n);
        });
        await check(type, before, opsBetween(c.type, IntegerType, before, after));
      }
    });
  }
});

describe("beast2 v5 patch: values of every type", () => {
  test("writes what the Writer writes for values of generated types, updated by their own patches", async () => {
    const rows = 1_500;
    const cases = generateFuzzValues({
      numTypes: 28,
      numSamples: 2 * rows,
      seed: 0x7a7c,
      valueDepth: 3,
      includeFunctions: false,
      nestedRecursive: true,
      includeTypeValues: true,
    });
    assert.ok(cases.length >= 20, `${cases.length} types`);
    const next = rng(0x7a7c);
    for (const c of cases) {
      const type = DictType(StringType, c.type);
      const before = new SortedMap<string, unknown>(undefined, stringOrder);
      const after = new SortedMap<string, unknown>(undefined, stringOrder);
      for (let i = 0; i < rows; i++) {
        const k = key(i);
        const inBefore = next() % 10 < 7;
        if (inBefore) before.set(k, c.values[2 * i]);
        if (next() % 10 < 7) after.set(k, inBefore && next() % 10 < 4 ? c.values[2 * i] : c.values[2 * i + 1]);
      }
      try {
        await check(type, before, opsBetween(StringType, c.type, before, after));
      } catch (err) {
        throw new Error(`for values of ${c.typeName}: ${(err as Error).message}`, { cause: err });
      }
    }
  });

  const DeepType = StructType({
    n: IntegerType,
    tags: SetType(StringType),
    attrs: DictType(StringType, IntegerType),
    list: ArrayType(IntegerType),
    opt: OptionType(StringType),
    kind: VariantType({ a: IntegerType, b: StringType }),
    inner: StructType({ x: FloatType, when: DateTimeType }),
  });
  type Deep = ValueTypeOf<typeof DeepType>;

  const deep = (i: number): Deep => ({
    n: BigInt(i),
    tags: new SortedSet([`t${i % 5}`, "common"], stringOrder),
    attrs: new SortedMap([["a", BigInt(i)], ["b", 2n]], stringOrder),
    list: [BigInt(i), 1n, 2n, 3n],
    opt: i % 2 === 0 ? none : some(`opt-${i}`),
    kind: i % 3 === 0 ? variant("a", BigInt(i)) : variant("b", `kind-${i}`),
    inner: { x: i / 7, when: new Date(1_700_000_000_000 + i) },
  });

  /** One form of value patch for each row, by its number. */
  function changed(i: number): Deep {
    const v = deep(i);
    switch (i % 12) {
      case 0: return { ...v, n: v.n + 1n };                                                         // a field replaced
      case 1: return { ...v, tags: new SortedSet([...v.tags, "added"], stringOrder) };               // a Set's insert
      case 2: return { ...v, tags: new SortedSet([...v.tags].filter((t) => t !== "common"), stringOrder) }; // a Set's delete
      case 3: return { ...v, attrs: new SortedMap([...v.attrs, ["c", 3n]], stringOrder) };           // a Dict's insert
      case 4: return { ...v, attrs: new SortedMap([["a", v.n + 100n]], stringOrder) };               // a Dict's update and delete
      case 5: return { ...v, list: [v.list[0]!, 9n, ...v.list.slice(1)] };                          // an Array's insert
      case 6: return { ...v, list: [v.list[0]!, v.list[2]!, 30n] };                                 // an Array's delete and update
      case 7: return { ...v, opt: v.opt.type === "none" ? some("now") : none };                     // an Option's case replaced
      case 8: return { ...v, opt: some("another") };                                                // an Option's value patched or its case replaced
      case 9: return { ...v, kind: v.kind.type === "a" ? variant("a", v.kind.value + 1n) : variant("b", `${v.kind.value}!`) }; // a variant's case patched
      case 10: return { ...v, kind: v.kind.type === "a" ? variant("b", "was a") : variant("a", -1n) }; // a variant's case replaced
      default: return { ...v, n: v.n - 1n, inner: { x: NaN, when: v.inner.when }, list: [] };       // several fields, a nested struct's
    }
  }

  test("writes what the Writer writes for an update by every form of value patch", async () => {
    const type = DictType(StringType, DeepType);
    const n = 6_000;
    const before = new SortedMap(Array.from({ length: n }, (_, i) => [key(i), deep(i)] as [string, Deep]), stringOrder);
    for (const every of [1, 7, 500]) {
      const after = new SortedMap(before, stringOrder);
      for (let i = 0; i < n; i += every) after.set(key(i), changed(i));
      const ops = opsBetween(StringType, DeepType, before, after);
      const forms = new Set<string>();
      for (const op of ops.values()) forms.add(`${op.type}/${op.value.type}`);
      assert.deepEqual([...forms], ["update/patch"], "each is an update by a patch of the row's fields");
      await check(type, before, ops);
    }
  });

  test("keeps the aliasing inside an element it passes on and inside one it writes again", async () => {
    const AliasedType = StructType({ x: ArrayType(IntegerType), y: ArrayType(IntegerType), z: IntegerType });
    type Aliased = ValueTypeOf<typeof AliasedType>;
    const type = DictType(StringType, AliasedType);
    const n = 4_000;
    const aliased = (i: number): Aliased => {
      const shared = [BigInt(i), 1n, 2n];
      return { x: shared, y: shared, z: 0n };
    };
    const before = new SortedMap(Array.from({ length: n }, (_, i) => [key(i), aliased(i)] as [string, Aliased]), stringOrder);
    const apart = new SortedMap(Array.from({ length: n }, (_, i) => [key(i), { ...aliased(i), y: [BigInt(i), 1n, 2n] }] as [string, Aliased]), stringOrder);
    assert.ok(
      segmentsOf(type, before).segments.reduce((sum, s) => sum + s.logicalBytes, 0) < segmentsOf(type, apart).segments.reduce((sum, s) => sum + s.logicalBytes, 0),
      "one array held twice is written once",
    );
    const diff = diffFor(AliasedType) as (a: Aliased, b: Aliased) => unknown;
    const ops = new SortedMap<string, unknown>(undefined, stringOrder);
    for (let i = 0; i < n; i += 9) {
      const held = before.get(key(i))!;
      ops.set(key(i), variant("update", diff(held, { x: held.x, y: held.y, z: 1n })));
    }
    await check(type, before, ops);
  });
});

// =============================================================================
// Conflicts
// =============================================================================

/** Holds a patch to the conflict `applyFor` raises for the whole value, in its
 *  words; and answers what the sink was given before it. */
async function conflicts(type: EastType, before: unknown, ops: SortedMap<any, any>, base?: Beast2Segment[]): Promise<{ given: number; message: string }> {
  let expected: unknown;
  try {
    (applyFor(type) as (base: unknown, patch: unknown) => unknown)(before, variant("patch", ops));
  } catch (err) {
    expected = err;
  }
  assert.ok(expected instanceof ConflictError, "applyFor raises a conflict for the whole value");
  let given = 0;
  const reads: number[] = [];
  await assert.rejects(
    patchBeast2For<EastType, Ref>(type)(refsOf(base ?? segmentsOf(type, before).segments, reads, false), ops, {
      written: () => { given++; },
      carried: () => { given++; },
    }),
    (err) => {
      assert.ok(err instanceof ConflictError, `a ConflictError, not ${String(err)}`);
      assert.equal(err.message, expected.message);
      return true;
    },
  );
  return { given, message: expected.message };
}

describe("beast2 v5 patch: conflicts", () => {
  const present = (s: number): string => key(2 * insideOf(table, s));
  const absent = (s: number): string => key(2 * insideOf(table, s) + 1);
  const held = (k: string): Row => table.before.get(k)!;

  /** Each conflict a Dict's operation raises, at a key of segment `s`. */
  const dictConflicts: [string, (s: number) => [string, unknown], RegExp][] = [
    ["a delete of a key it does not hold", (s) => [absent(s), variant("delete", row(0))], /^Cannot delete key .* - key does not exist$/],
    ["a delete that expects another value", (s) => [present(s), variant("delete", { ...held(present(s)), name: "another" })], /^Cannot delete key .* - expected value .*, found .*$/],
    ["an insert of a key it holds", (s) => [present(s), variant("insert", row(1))], /^Cannot insert key .* - key already exists with value .*$/],
    ["an update of a key it does not hold", (s) => [absent(s), variant("update", rowDiff(row(0), row(1)))], /^Cannot update key .* - key does not exist$/],
    ["an update whose own patch does not apply", (s) => [present(s), variant("update", rowDiff({ id: -5n, name: "not held" }, { id: -6n, name: "not held" }))], /./],
  ];

  for (const [name, at, words] of dictConflicts) {
    test(`refuses ${name}, in applyFor's words, wherever it falls`, async () => {
      // The first operation of all.
      const first = await conflicts(TableType, table.before, new SortedMap([at(0)], stringOrder), table.base);
      assert.match(first.message, words);
      assert.equal(first.given, 0);

      // The last, after an operation that applies in every segment before.
      const applying = table.base.slice(0, -1).map((_, s) => [firstOf(table, s), "update"] as const);
      const last = await conflicts(TableType, table.before, tableOps(table, applying, [at(segments - 1)]), table.base);
      assert.match(last.message, words);
      assert.ok(last.given > 0, "segments were written before the operation that is refused");

      // One in a later segment, with operations that apply after it too.
      const around = table.base.map((_, s) => [firstOf(table, s), "update"] as const);
      await conflicts(TableType, table.before, tableOps(table, around, [at(middle)]), table.base);
    });
  }

  test("refuses the first operation in key order of several that conflict", async () => {
    const ops = new SortedMap<string, unknown>([
      [absent(middle + 1), variant("delete", row(0))],
      [present(middle), variant("insert", row(1))],
      [absent(1), variant("update", rowDiff(row(0), row(1)))],
    ], stringOrder);
    const { message } = await conflicts(TableType, table.before, ops, table.base);
    assert.match(message, /^Cannot update key/);
  });

  test("refuses a nested patch that does not apply, in applyFor's words", async () => {
    const InnerType = StructType({ attrs: DictType(StringType, IntegerType), tags: SetType(StringType), list: ArrayType(IntegerType) });
    type Inner = ValueTypeOf<typeof InnerType>;
    const type = DictType(StringType, InnerType);
    const inner = (i: number): Inner => ({
      attrs: new SortedMap([["a", BigInt(i)]], stringOrder),
      tags: new SortedSet(["t"], stringOrder),
      list: [1n, 2n, 3n],
    });
    const before = new SortedMap(Array.from({ length: 3_000 }, (_, i) => [key(i), inner(i)] as [string, Inner]), stringOrder);
    const unchanged = variant("unchanged", null);
    const nested: [string, unknown][] = [
      ["a nested Dict's delete of a key not there", variant("patch", { attrs: variant("patch", new SortedMap([["zz", variant("delete", 1n)]], stringOrder)), tags: unchanged, list: unchanged })],
      ["a nested Dict's insert of a key there", variant("patch", { attrs: variant("patch", new SortedMap([["a", variant("insert", 1n)]], stringOrder)), tags: unchanged, list: unchanged })],
      ["a nested Set's insert of an element there", variant("patch", { attrs: unchanged, tags: variant("patch", new SortedMap([["t", variant("insert", null)]], stringOrder)), list: unchanged })],
      ["a nested Set's delete of an element not there", variant("patch", { attrs: unchanged, tags: variant("patch", new SortedMap([["u", variant("delete", null)]], stringOrder)), list: unchanged })],
    ];
    for (const [name, patch] of nested) {
      const { message } = await conflicts(type, before, new SortedMap([[key(2_000), variant("update", patch)]], stringOrder));
      assert.match(message, /^Cannot (delete|insert) key/, name);
    }
  });

  test("refuses a Set's delete of an element it does not hold and its insert of one it holds", async () => {
    const before = new SortedSet(Array.from({ length: 20_000 }, (_, i) => key(2 * i)), stringOrder);
    const base = segmentsOf(NamesType, before).segments;
    const applying: [string, unknown][] = [[key(1), variant("insert", null)], [key(2), variant("delete", null)]];
    for (const [k, op, words] of [
      [key(30_001), variant("delete", null), /^Cannot delete key .* - key does not exist$/],
      [key(30_000), variant("insert", null), /^Cannot insert key .* - key already exists$/],
    ] as const) {
      assert.match((await conflicts(NamesType, before, new SortedMap([[k, op]], stringOrder), base)).message, words);
      const later = await conflicts(NamesType, before, new SortedMap([...applying, [k, op]], stringOrder), base);
      assert.ok(later.given > 0);
    }
  });

  test("refuses a delete or an update on a collection that holds nothing", async () => {
    const empty = new SortedMap<string, Row>(undefined, stringOrder);
    await conflicts(TableType, empty, new SortedMap([[key(1), variant("delete", row(1))]], stringOrder));
    await conflicts(TableType, empty, new SortedMap([[key(0), newRow("applies")], [key(1), variant("update", rowDiff(row(0), row(1)))]], stringOrder));
    await conflicts(NamesType, new SortedSet<string>(undefined, stringOrder), new SortedMap([[key(1), variant("delete", null)]], stringOrder));
  });
});

// =============================================================================
// A fold
// =============================================================================

describe("beast2 v5 patch: a fold", () => {
  const integerEqual = equalFor(IntegerType) as (a: bigint, b: bigint) => boolean;
  const integerLess = lessFor(IntegerType) as (a: bigint, b: bigint) => boolean;
  const printInteger = printFor(IntegerType);
  const largest = 2n ** 63n - 1n;

  /** A total a change adds to: absent at zero, and never below it or past the
   *  largest Integer. */
  const add: Beast2PatchFold = (_key, held, change) => {
    const total = (held.type === "some" ? held.value as bigint : 0n) + (change as bigint);
    if (integerLess(total, 0n)) throw new Error(`a total below zero: ${printInteger(total)}`);
    if (integerLess(largest, total)) throw new Error("a total past the largest Integer");
    return integerEqual(total, 0n) ? none : some(total);
  };

  /** What a fold comes to, one change at a time over the whole value. */
  async function folded(before: SortedMap<string, bigint>, changes: SortedMap<string, bigint>, fold: Beast2PatchFold): Promise<SortedMap<string, bigint>> {
    const after = new SortedMap(before, stringOrder);
    for (const [k, change] of changes) {
      const held = after.get(k);
      const result = await fold(k, held === undefined ? none : some(held), change);
      if (result.type === "some") after.set(k, result.value as bigint);
      else after.delete(k);
    }
    return after;
  }

  const n = 20_000;
  const totals = new SortedMap(Array.from({ length: n }, (_, i) => [key(2 * i), BigInt(i + 1)] as [string, bigint]), stringOrder);
  const base = segmentsOf(TotalsType, totals).segments;

  async function checkFold(changes: SortedMap<string, bigint>, fold: Beast2PatchFold = add): Promise<Run> {
    const after = await folded(totals, changes, fold);
    return (await holds(TotalsType, totals, after, () => changes, [...changes.keys()], { fold }, { base })).run;
  }

  test("inserts, changes and deletes a key by what the fold returns", async () => {
    const next = rng(0xf01d);
    const changes = new SortedMap<string, bigint>(undefined, stringOrder);
    for (let i = 0; i < n; i++) {
      const r = next() % 40;
      if (r === 0) changes.set(key(2 * i + 1), 5n);                 // a key it does not hold: inserted
      else if (r === 1) changes.set(key(2 * i), 3n);                // changed
      else if (r === 2) changes.set(key(2 * i), -BigInt(i + 1));    // to zero: deleted
      else if (r === 3) changes.set(key(2 * i), 0n);                // nothing: as it was
      else if (r === 4) changes.set(key(2 * i + 1), 0n);            // nothing, of a key it does not hold
    }
    await checkFold(changes);
  });

  test("writes the segments it read as they were when every change comes to nothing", async () => {
    const changes = new SortedMap(base.map((_, s) => [key(2 * s * 400), 0n] as [string, bigint]), stringOrder);
    const after = await folded(totals, changes, add);
    assert.ok(equalFor(TotalsType)(after, totals));
    await checkFold(changes);
  });

  test("holds a total at the largest Integer", async () => {
    const changes = new SortedMap<string, bigint>([[key(2), largest - 2n], [key(7), largest]], stringOrder);
    const after = await folded(totals, changes, add);
    assert.ok(integerEqual(after.get(key(2))!, largest) && integerEqual(after.get(key(7))!, largest));
    await checkFold(changes);
  });

  test("takes a fold that answers later", async () => {
    const later: Beast2PatchFold = async (k, held, change) => {
      await Promise.resolve();
      return add(k, held, change);
    };
    await checkFold(new SortedMap<string, bigint>([[key(1), 5n], [key(20_000), -10_001n], [key(39_998), 1n]], stringOrder), later);
  });

  test("refuses the patch with the fold's own error, wherever the change falls", async () => {
    for (const changes of [
      new SortedMap<string, bigint>([[key(0), -2n]], stringOrder),
      new SortedMap<string, bigint>([[key(1), -1n]], stringOrder),
      new SortedMap<string, bigint>([[key(0), 1n], [key(20_000), 1n], [key(39_998), -(BigInt(n) + 1n)]], stringOrder),
      new SortedMap<string, bigint>([[key(2), largest]], stringOrder),
    ]) {
      let thrown: unknown;
      const refusing: Beast2PatchFold = (k, held, change) => {
        try {
          return add(k, held, change);
        } catch (err) {
          thrown = err;
          throw err;
        }
      };
      await assert.rejects(run(TotalsType, base, changes, { fold: refusing }), (err) => thrown !== undefined && Object.is(err, thrown));
      assert.match((thrown as Error).message, /a total (below zero|past the largest Integer)/);
    }
  });

  test("gives the fold what the collection holds, frozen", async () => {
    const ListsType = DictType(StringType, ArrayType(IntegerType));
    const before = new SortedMap<string, bigint[]>([[key(1), [1n]], [key(2), [2n, 3n]]], stringOrder);
    const seen: [string, option<unknown>][] = [];
    const append: Beast2PatchFold = (k, held, change) => {
      seen.push([k as string, held]);
      return some([...(held.type === "some" ? held.value as bigint[] : []), change as bigint]);
    };
    const changes = new SortedMap<string, bigint>([[key(0), 9n], [key(2), 4n]], stringOrder);
    const after = new SortedMap<string, bigint[]>([[key(0), [9n]], [key(1), [1n]], [key(2), [2n, 3n, 4n]]], stringOrder);
    await holds(ListsType, before, after, () => changes, [...changes.keys()], { fold: append });
    const [first, second] = seen;
    assert.deepEqual(first, [key(0), none]);
    assert.ok(second !== undefined && second[1].type === "some" && isFrozenValue(second[1].value), "the held value is frozen");
  });

  test("refuses a fold that returns no Option", async () => {
    const changes = new SortedMap<string, bigint>([[key(0), 1n]], stringOrder);
    await assert.rejects(run(TotalsType, base, changes, { fold: (() => 5n) as unknown as Beast2PatchFold }), /a fold returns an Option of the Dict's value/);
    await assert.rejects(run(TotalsType, base, changes, { fold: (() => variant("total", 5n)) as unknown as Beast2PatchFold }), /a fold returns an Option of the Dict's value/);
  });

  test("refuses a fold for a Set, which holds no value", () => {
    assert.throws(() => patchBeast2For(NamesType, { fold: add }), TypeError);
    assert.throws(() => patchBeast2For(NamesType, { fold: add }), /a Set holds none/);
  });
});

// =============================================================================
// Bad input
// =============================================================================

describe("beast2 v5 patch: bad input", () => {
  const update = (i: number): [string, unknown] => [key(2 * i), variant("update", rowDiff(row(i), { id: BigInt(i), name: "bad input" }))];
  const refs = (): Ref[] => refsOf(table.base, [], false);
  const at = insideOf(table, middle);

  /** A refusal that is a segment's own: a `Beast2SegmentError`, which a caller
   *  tells from its own mistakes and from its reader's failures. */
  const ofSegment = (words: RegExp = /./) => (err: unknown): boolean => {
    assert.ok(err instanceof Beast2SegmentError, `a Beast2SegmentError, not ${err instanceof Error ? `${err.name}: ${err.message}` : "an error"}`);
    assert.match(err.message, words);
    return true;
  };
  /** A refusal of what the caller gave, which is no segment's. */
  const ofCaller = (words: RegExp) => (err: unknown): boolean => {
    assert.ok(err instanceof Error && !(err instanceof Beast2SegmentError), "not a Beast2SegmentError");
    assert.match(err.message, words);
    return true;
  };

  test("refuses operations whose keys do not ascend, and a key named twice", async () => {
    await assert.rejects(run(TableType, table.base, [update(9), update(3)]), ofCaller(/patch: its operations' keys must ascend strictly in East order, and "k0000006" follows "k0000018"/));
    await assert.rejects(run(TableType, table.base, [update(3), update(3)]), /its operations' keys must ascend strictly/);
    await assert.rejects(run(NamesType, [], [[key(2), variant("insert", null)], [key(1), variant("insert", null)]]), /its operations' keys must ascend strictly/);
    // Past the collection's last segment too, and when the collection is empty.
    await assert.rejects(run(TableType, table.base, [["z", newRow("z")], ["y", newRow("y")]]), /its operations' keys must ascend strictly/);
    await assert.rejects(run(TableType, [], [["z", newRow("z")], ["y", newRow("y")]]), /its operations' keys must ascend strictly/);
  });

  test("refuses an operation that is none of the collection's", async () => {
    await assert.rejects(run(TableType, table.base, [[key(2 * at), variant("replace", { before: row(at), after: row(0) })]]), ofCaller(/an operation on a Dict is one of delete, insert, update, and the one at "k\d+" is none of them/));
    await assert.rejects(run(TableType, table.base, [[key(2 * at), { id: 1n, name: "no operation" }]]), TypeError);
    await assert.rejects(run(TableType, table.base, [[key(2 * at), null]]), TypeError);
    const names = segmentsOf(NamesType, new SortedSet([key(1)], stringOrder)).segments;
    await assert.rejects(run(NamesType, names, [[key(1), variant("update", null)]]), /an operation on a Set is one of delete, insert, and the one at "k0000001" is none of them/);
  });

  test("refuses a collection whose fences do not ascend", async () => {
    const swapped = refs();
    [swapped[middle], swapped[middle + 1]] = [swapped[middle + 1]!, swapped[middle]!];
    await assert.rejects(patchRefs(TableType, swapped, [update(0)]), ofCaller(/patch: the collection's fences must ascend strictly in East order/));
    await assert.rejects(patchRefs(TableType, swapped, [["z", newRow("z")]]), /the collection's fences must ascend strictly/);
    const twice = refs();
    twice[middle + 1] = twice[middle]!;
    await assert.rejects(patchRefs(TableType, twice, [update(at)]), /the collection's fences must ascend strictly/);
    assert.throws(() => patchBeast2LandingFor(TableType)(swapped, ["z"]), /the collection's fences must ascend strictly/);
    // The walk refuses as a key brings it to the fence, and not before.
    const land = patchBeast2LanderFor(TableType)(swapped);
    assert.equal(land("a"), 0);
    assert.throws(() => land("z"), /patch: the collection's fences must ascend strictly in East order/);
  });

  test("refuses a segment that is not the one its reference describes", async () => {
    const one = (change: (ref: Ref) => Ref): Ref[] => refs().map((ref, i) => i === middle ? change(ref) : ref);
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, count: ref.count + 1 })), [update(at)]), ofSegment(/patch: a segment's reference says \d+ elements, and its blob holds \d+ elements/));
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, count: 0 })), [update(at)]), ofSegment(/patch: a segment holds at least one element, and a reference says 0/));
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, count: 1.5 })), [update(at)]), ofSegment(/a segment holds at least one element/));

    // A segment of another collection's type.
    const names = segmentsOf(NamesType, new SortedSet([key(1), key(2)], stringOrder)).segments;
    assert.equal(names.length, 1);
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, read: () => names[0]!.blob })), [update(at)]), ofSegment(/patch: a segment holds \.Set \.String, not \.Dict/));

    // Another segment of the same collection, under this one's fence.
    const other = table.base[middle + 2]!;
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, count: other.count, read: () => other.blob })), [update(at)]), ofSegment(/patch: a segment's first key is "k\d+", and its reference's fence is "k\d+"/));

    // Bytes cut short, and bytes that are no blob.
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, read: () => ref.blob.subarray(0, ref.blob.length - 9) })), [update(at)]), ofSegment());
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, read: () => ref.blob.subarray(0, ref.blob.length >> 1) })), [update(at)]), ofSegment());
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, read: () => new Uint8Array(64) })), [update(at)]), ofSegment());
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, read: () => new Uint8Array(0) })), [update(at)]), ofSegment());
    const headless = table.base[middle]!.blob.slice();
    headless[0]! ^= 0xff;
    await assert.rejects(patchRefs(TableType, one((ref) => ({ ...ref, read: () => headless })), [update(at)]), ofSegment());
  });

  test("takes bytes that read as the segment for the segment: holding them to a hash is its caller's", async () => {
    // Stored uncompressed, so one byte of one row's value can be changed and
    // the blob still read: nothing a patch is given tells it from the row
    // that was stored. A caller that names segments by their hash checks it,
    // as a patch unit does (`runner_patch.spec.ts`).
    const small = new SortedMap(Array.from({ length: 200 }, (_, i) => [key(2 * i), row(i)] as [string, Row]), stringOrder);
    const [stored, ...rest] = segmentsOf(TableType, small, { codec: "none" }).segments;
    assert.ok(stored !== undefined && rest.length === 0, "one segment");
    const changed = stored.blob.slice();
    const where = Buffer.from(changed).indexOf("row-150");
    assert.ok(where > 0 && Buffer.from(changed).indexOf("row-150", where + 1) < 0, "the row's name, once, in the clear");
    changed[where]! ^= 0x01;
    const ref: Ref = { count: stored.count, fence: stored.fence, read: () => changed, index: 0, blob: changed };
    const { out } = await patchRefs(TableType, [ref], [[key(1), newRow("elsewhere")]], { codec: "none" });
    assert.equal(out.length, 1);
    const result = decodeBeast2For(TableType)(out[0]!);
    assert.ok(equalFor(RowType)(result.get(key(300))!, { id: 150n, name: "sow-150" }), "the changed byte is in the result");
  });

  /** A segment written as given: the writer takes encoded elements in whatever
   *  order they come. */
  function crafted(type: EastType, elements: (readonly [Uint8Array, number])[]): Beast2Segment[] {
    const out: Beast2Segment[] = [];
    const writer = new Beast2ElementWriter(type, { segment: (segment) => { out.push(segment); } });
    for (const [bytes, keyLength] of elements) writer.addEncoded(bytes, keyLength);
    writer.finish();
    return out;
  }
  const encodeKey = encodeBeast2FenceFor(StringType);
  const encodeRow = encodeBeast2FenceFor(RowType);
  const pair = (k: string, v: Row): readonly [Uint8Array, number] => {
    const keyBytes = encodeKey(k);
    return [new Uint8Array(Buffer.concat([keyBytes, encodeRow(v)])), keyBytes.length];
  };

  test("refuses a segment whose keys do not ascend", async () => {
    const base = crafted(TableType, [pair(key(1), row(1)), pair(key(3), row(3)), pair(key(2), row(2))]);
    assert.equal(base.length, 1);
    await assert.rejects(run(TableType, base, [[key(9), newRow("past them")]]), ofSegment(/patch: a segment's keys must ascend strictly in East order, and "k0000002" follows "k0000003"/));
    // Whole, before any operation is applied to it: key 2 is held, out of its
    // place, and a delete of it is not answered as a key that is not there.
    await assert.rejects(run(TableType, base, [[key(2), variant("delete", row(2))]]), ofSegment(/a segment's keys must ascend strictly/));
    await assert.rejects(run(TableType, base, [[key(0), variant("delete", row(0))]]), ofSegment(/a segment's keys must ascend strictly/));
    const twice = crafted(TableType, [pair(key(1), row(1)), pair(key(1), row(1))]);
    await assert.rejects(run(TableType, twice, [[key(5), newRow("after")]]), ofSegment(/a segment's keys must ascend strictly/));
    const names = crafted(NamesType, [[encodeKey(key(2)), encodeKey(key(2)).length], [encodeKey(key(1)), encodeKey(key(1)).length]]);
    await assert.rejects(run(NamesType, names, [[key(5), variant("insert", null)]]), ofSegment(/patch: a segment's elements must ascend strictly/));
  });

  test("refuses a segment that holds a key at or past the next segment's fence", async () => {
    const low = crafted(TableType, [pair(key(1), row(1)), pair(key(9), row(9))]);
    const high = crafted(TableType, [pair(key(5), row(5)), pair(key(6), row(6))]);
    await assert.rejects(run(TableType, [...low, ...high], [[key(2), newRow("lands in the first")]]), ofSegment(/patch: a segment holds "k0000009", at or past the next segment's fence "k0000005"/));
    const exactly = crafted(TableType, [pair(key(1), row(1)), pair(key(5), row(5))]);
    await assert.rejects(run(TableType, [...exactly, ...high], [[key(2), newRow("lands in the first")]]), ofSegment(/at or past the next segment's fence/));
  });

  test("refuses a segment whose elements alias one another", async () => {
    const ListsType = DictType(StringType, ArrayType(IntegerType));
    const encodeList = buildV5Encoder(toEastTypeValue(ArrayType(IntegerType)));
    // Two pairs encoded under one table of definitions: the second names the
    // array the first defined, where each must be whole on its own.
    const ctx = createV5EncodeContext(null, true);
    ctx.containerCount = 1;
    const shared = [1n, 2n, 3n];
    const writer = new BufferWriter();
    const elements = [key(1), key(2)].map((k) => {
      const start = writer.size;
      const keyBytes = encodeKey(k);
      writer.writeBytes(keyBytes);
      encodeList(shared, writer, ctx);
      return [writer.toUint8Array().slice(start), keyBytes.length] as const;
    });
    const base = crafted(ListsType, elements);
    assert.ok(elements[1]![0].length < elements[0]![0].length, "the second pair refers to the first's array");
    // Refused whether or not an operation names the element.
    await assert.rejects(run(ListsType, base, [[key(1), variant("delete", shared)]]), ofSegment());
    await assert.rejects(run(ListsType, base, [[key(2), variant("delete", shared)]]), ofSegment());
    await assert.rejects(run(ListsType, base, [[key(9), variant("insert", [9n])]]), ofSegment());
  });

  test("refuses with the reader's own error when a segment cannot be read", async () => {
    const failure = new Error("the segment could not be placed");
    const failing = refs().map((ref, i) => i === middle ? { ...ref, read: () => Promise.reject(failure) } : ref);
    await assert.rejects(patchRefs(TableType, failing, [update(0), update(at)]), (err) => Object.is(err, failure) && !(err instanceof Beast2SegmentError));
    // A segment no operation lands in is never asked for.
    await patchRefs(TableType, failing, [update(0)]);
  });

  test("refuses with the sink's own error, and closes the operations it was reading", async () => {
    const failure = new Error("the store refused the segment");
    let closed = false;
    function* ops(): Generator<[string, unknown]> {
      try {
        for (let s = 0; s < segments; s++) yield update(insideOf(table, s));
      } finally {
        closed = true;
      }
    }
    await assert.rejects(
      patchBeast2For<EastType, Ref>(TableType)(refs(), ops(), { written: () => { throw failure; }, carried: () => undefined }),
      (err) => Object.is(err, failure),
    );
    assert.ok(closed, "the operations' iterator was returned");
  });

  test("refuses a type that has no keys", () => {
    assert.throws(() => patchBeast2For(ArrayType(IntegerType)), /patch addresses Set and Dict values by key, not Array/);
    assert.throws(() => patchBeast2For(IntegerType), TypeError);
    assert.throws(() => patchBeast2LandingFor(ArrayType(IntegerType)), /patch addresses Set and Dict values by key, not Array/);
    assert.throws(() => patchBeast2LanderFor(ArrayType(IntegerType)), /patch addresses Set and Dict values by key, not Array/);
  });
});

// =============================================================================
// How it runs
// =============================================================================

describe("beast2 v5 patch: how it runs", () => {
  const edits = table.base.map((_, s) => [insideOf(table, s), (["insert", "delete", "update"] as const)[s % 3]!] as const);

  test("writes the same segments whether or not they are framed on the pool, and under any codec", async () => {
    const ops = tableOps(table, edits);
    await check(TableType, table.before, ops, { parallel: true });
    await check(TableType, table.before, ops, { codec: "none" });
    await check(TableType, table.before, ops, { codec: "none", parallel: true });
  });

  test("writes under the header the collection's segments are under", async () => {
    const { header } = segmentsOf(TableType, table.before);
    const { run: r } = await check(TableType, table.before, tableOps(table, edits), { headerPrefix: header }, table);
    assert.ok(sameBytes(r.stats.header, header));
  });

  test("takes operations that arrive one at a time", async () => {
    const ops = tableOps(table, edits);
    const after = (applyFor(TableType) as (base: unknown, patch: unknown) => unknown)(table.before, variant("patch", ops));
    async function* arriving(): AsyncGenerator<[string, unknown]> {
      for (const entry of ops) {
        await Promise.resolve();
        yield entry;
      }
    }
    await holds(TableType, table.before, after, arriving, [...ops.keys()], {}, table);
  });

  test("takes each operation, reads each segment and gives each segment to its sink as it goes", async () => {
    // An operation in every third segment: between them, segments to carry.
    const touched = table.base.map((_, s) => s).filter((s) => s % 3 === 1);
    const ops = tableOps(table, touched.map((s) => [insideOf(table, s), "update"] as const));
    let taken = 0;
    let given = 0;
    function* counted(): Generator<[string, unknown]> {
      for (const entry of ops) {
        taken++;
        yield entry;
      }
    }
    const reads: number[] = [];
    const refs: Ref[] = table.base.map((segment, index) => ({
      count: segment.count,
      fence: segment.fence,
      index,
      blob: segment.blob,
      read: () => {
        // The operation in hand is the one that lands here, and no later one
        // has been taken.
        assert.equal(taken, touched.indexOf(index) + 1, `operations taken when segment ${index} is read`);
        // Everything before this segment is with the sink, but what one held
        // segment and one open segment may keep back.
        const behind = table.starts[index]! - given;
        assert.ok(behind <= 2 * SEGMENT_MAX_COUNT, `${behind} elements not yet with the sink when segment ${index} is read`);
        reads.push(index);
        return segment.blob;
      },
    }));
    await patchBeast2For<EastType, Ref>(TableType)(refs, counted(), {
      written: (segment) => { given += segment.count; },
      carried: (segment) => { given += segment.count; },
    });
    assert.deepEqual(reads, touched);
    assert.equal(given, table.n);
  });

  test("says where operations land from the fences and the keys alone", () => {
    const landing = patchBeast2LandingFor(TableType);
    const fences = table.base.map((segment) => ({ fence: segment.fence }));
    assert.deepEqual(landing(fences, []), []);
    assert.deepEqual(landing([], ["a", "b"]), []);
    assert.deepEqual(landing(fences, ["a"]), [0], "a key below every fence lands in the first segment");
    assert.deepEqual(landing(fences, ["z"]), [segments - 1]);
    assert.deepEqual(landing(fences, [key(2 * firstOf(table, middle))]), [middle], "a key that is a fence lands in its own segment");
    assert.deepEqual(landing(fences, [key(2 * firstOf(table, middle) - 1)]), [middle - 1], "a key just below a fence lands in the segment before");
    assert.deepEqual(landing(fences, [key(2 * lastOf(table, middle)), key(2 * lastOf(table, middle) + 1)]), [middle]);
    assert.deepEqual(landing(fences, table.base.map((_, s) => key(2 * insideOf(table, s)))), table.base.map((_, s) => s));
    assert.deepEqual(landing(fences, table.before.keys()), table.base.map((_, s) => s));
    assert.throws(() => landing(fences, ["b", "a"]), /its operations' keys must ascend strictly in East order/);
    assert.throws(() => landing([], ["b", "b"]), /its operations' keys must ascend strictly/);
  });

  test("says where each operation lands as its key is given, a key at a time", () => {
    const lander = patchBeast2LanderFor(TableType);
    const fences = table.base.map((segment) => ({ fence: segment.fence }));
    const fenceOf = (s: number): string => key(2 * firstOf(table, s));

    let land = lander(fences);
    assert.equal(land("a"), 0, "a key below every fence lands in the first segment");
    assert.equal(land(fenceOf(0)), 0, "the first fence lands in its own segment");
    assert.equal(land(key(2 * firstOf(table, middle) - 1)), middle - 1, "a key just below a fence lands in the segment before");
    assert.equal(land(fenceOf(middle)), middle, "a key that is a fence lands in its own segment");
    assert.equal(land(key(2 * lastOf(table, middle))), middle);
    assert.equal(land(key(2 * lastOf(table, middle) + 1)), middle, "a key past a segment's last and below the next fence lands in it");
    assert.equal(land("z"), segments - 1, "a key past every fence lands in the last segment");
    assert.equal(land("zz"), segments - 1);

    // Every key the table holds, in turn: each lands in the segment that holds it.
    land = lander(fences);
    const holding = table.base.flatMap((segment, s) => Array.from({ length: segment.count }, () => s));
    assert.deepEqual([...table.before.keys()].map((k) => land(k)), holding);

    // An operation on a collection of no segment lands in none.
    land = lander([]);
    assert.equal(land("a"), null);
    assert.equal(land("b"), null);

    // Keys that do not ascend, and a key named twice, as the patch refuses them.
    land = lander(fences);
    assert.equal(land("b"), 0);
    assert.throws(() => land("a"), /patch: its operations' keys must ascend strictly in East order, and "a" follows "b"/);
    assert.throws(() => land("b"), /its operations' keys must ascend strictly/);
    land = lander([]);
    assert.equal(land("b"), null);
    assert.throws(() => land("b"), /its operations' keys must ascend strictly/);
  });
});

// =============================================================================
// Scale
// =============================================================================

/**
 * The rows the scale cases run over. A hosted runner takes the default; set
 * `EAST_PATCH_SCALE_ROWS` (to 10_000_000, say) on a machine that fits it.
 */
const scaleRows = Number(process.env["EAST_PATCH_SCALE_ROWS"] ?? 400_000);

describe(`beast2 v5 patch: at ${scaleRows.toLocaleString("en")} rows`, () => {
  /** The table's rows without the table: nothing here holds the value. */
  function* rowsOfScale(change: (i: number) => "keep" | "drop" | Row = () => "keep"): Generator<[string, Row]> {
    for (let i = 0; i < scaleRows; i++) {
      const c = change(i);
      if (c === "drop") continue;
      yield [key(2 * i), c === "keep" ? row(i) : c];
    }
  }
  let base: Beast2Segment[] | undefined;
  const baseOf = (): Beast2Segment[] => base ??= writeSegments(TableType, rowsOfScale()).segments;

  /** Patches the table and holds the result to the Writer's, a segment at a
   *  time; answers the run. */
  async function scaled(ops: () => Beast2PatchOps, keys: () => Iterable<string>, change: (i: number) => "keep" | "drop" | Row): Promise<Run> {
    const expected = writeSegments(TableType, rowsOfScale(change)).segments;
    const r = await run(TableType, baseOf(), ops());
    assertSegments(r.out, expected, "at scale");
    assert.deepEqual([...r.reads].sort(ascending), mustRead(TableType, baseOf(), expected, keys(), false).reads, "segments read");
    return r;
  }

  const renamed = (i: number): Row => ({ id: BigInt(i), name: `row-${i}!` });
  const updateOf = (i: number): [string, unknown] => [key(2 * i), variant("update", rowDiff(row(i), renamed(i)))];

  test("reads one segment and writes one for a one-row update", async () => {
    const at = scaleRows >> 1;
    const r = await scaled(() => [updateOf(at)], () => [key(2 * at)], (i) => i === at ? renamed(i) : "keep");
    assert.deepEqual([r.reads.length, r.stats.written, r.stats.carried], [1, 1, baseOf().length - 1]);
  });

  test("reads no more than the segments 300 rows together are in", async () => {
    const from = scaleRows >> 1;
    const rows = Array.from({ length: 300 }, (_, j) => from + j);
    const r = await scaled(() => rows.map(updateOf), () => rows.map((i) => key(2 * i)), (i) => i >= from && i < from + 300 ? renamed(i) : "keep");
    assert.ok(r.reads.length <= 2 && r.stats.written <= 3, `${r.reads.length} read, ${r.stats.written} written`);
  });

  test("reads and writes at most a segment a row for 300 rows spread over the table", async () => {
    const step = Math.floor(scaleRows / 300);
    const rows = Array.from({ length: 300 }, (_, j) => j * step);
    const r = await scaled(() => rows.map(updateOf), () => rows.map((i) => key(2 * i)), (i) => i % step === 0 && i < 300 * step ? renamed(i) : "keep");
    assert.ok(r.reads.length <= 300 && r.stats.written <= 300, `${r.reads.length} read, ${r.stats.written} written`);
    assert.ok(r.stats.carried >= baseOf().length - 300);
  });

  test("applies a tenth of the table's rows, deleted, updated and inserted, as they arrive", async () => {
    function* ops(): Generator<[string, unknown]> {
      for (let i = 0; i < scaleRows; i += 10) {
        if (i % 30 === 0) yield [key(2 * i), variant("delete", row(i))];
        else if (i % 30 === 10) yield updateOf(i);
        else yield [key(2 * i + 1), variant("insert", renamed(i))];
      }
    }
    function* keys(): Generator<string> {
      for (const [k] of ops()) yield k;
    }
    function* expectedRows(): Generator<[string, Row]> {
      for (let i = 0; i < scaleRows; i++) {
        if (i % 30 !== 0) yield [key(2 * i), i % 30 === 10 ? renamed(i) : row(i)];
        if (i % 30 === 20) yield [key(2 * i + 1), renamed(i)];
      }
    }
    const expected = writeSegments(TableType, expectedRows()).segments;
    const r = await run(TableType, baseOf(), ops());
    assertSegments(r.out, expected, "a tenth of the rows");
    assert.deepEqual([...r.reads].sort(ascending), mustRead(TableType, baseOf(), expected, keys(), false).reads);
    assert.equal(r.stats.ops, Math.ceil(scaleRows / 10));
  });
});
