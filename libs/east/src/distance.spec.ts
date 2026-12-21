/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { variant, some, none } from './containers/variant.js';
import { ref } from './containers/ref.js';
import { matrix } from './containers/matrix.js';
import { SortedMap } from './containers/sortedmap.js';
import { SortedSet } from './containers/sortedset.js';
import { compareFor, equalFor } from './comparison.js';
import { DISTANCE_ALIGN_BUDGET, DISTANCE_DAY_MS, distanceFor, type DistanceMeasure } from './distance.js';
import { randomType, randomValueFor, seedFuzz } from './fuzz.js';
import {
  ArrayType, BlobType, BooleanType, DateTimeType, DictType, type EastType, FloatType, FunctionType, IntegerType, MatrixType,
  NeverType, NullType, OptionType, RecursiveType, RefType, SetType, StringType, StructType, VariantType, VectorType, type ValueTypeOf,
} from './types.js';

const MEASURES = ["normalized", "max", "l1", "l2"] as const;
const by = (measure: (typeof MEASURES)[number]): DistanceMeasure => variant(measure, null);

/** The four distances of two values, in {@link MEASURES}' order. */
function distances<T extends EastType>(type: T, x: ValueTypeOf<T>, y: ValueTypeOf<T>): number[] {
  return MEASURES.map((measure) => distanceFor(type, by(measure))(x, y));
}

/** A float's `normalized` distance, as the table has it. */
const near = (x: number, y: number): number => Math.abs(x - y) / (1 + (Math.abs(x) + Math.abs(y)));

describe('The distance of two East values', () => {
  test('takes normalized when no measure is given', () => {
    assert.equal(distanceFor(FloatType)(1, 2), 0.25);
    assert.equal(distanceFor(FloatType, by("normalized"))(1, 2), 0.25);
  });

  test('has nulls and functions at 0', () => {
    assert.deepEqual(distances(NullType, null, null), [0, 0, 0, 0]);
    const Fn = FunctionType([], NullType);
    assert.deepEqual(distances(Fn, () => null, () => null), [0, 0, 0, 0]);
  });

  test('throws for Never, as equality does', () => {
    for (const measure of MEASURES) {
      assert.throws(() => distanceFor(NeverType, by(measure))(null as never, null as never), /Attempted to compare values of type \.Never/);
    }
  });

  test('has booleans 0 or 1 apart', () => {
    assert.deepEqual(distances(BooleanType, true, true), [0, 0, 0, 0]);
    assert.deepEqual(distances(BooleanType, true, false), [1, 1, 1, 1]);
  });

  test('measures integers', () => {
    assert.deepEqual(distances(IntegerType, 7n, 7n), [0, 0, 0, 0]);
    assert.deepEqual(distances(IntegerType, 2n, 3n), [1 / 6, 1, 1, 1]);
    assert.deepEqual(distances(IntegerType, -5n, 5n), [10 / 11, 1, 10, 10]);
  });

  test('keeps the largest integers within 1, and their difference whole', () => {
    const least = -(2n ** 63n);
    const most = 2n ** 63n - 1n;
    const [normalized, max, l1, l2] = distances(IntegerType, least, most);
    assert.ok(normalized! > 0.999 && normalized! <= 1, `${normalized}`);
    assert.equal(max, 1);
    assert.equal(l1, 2 ** 64);
    assert.equal(l2, 2 ** 64);
    assert.deepEqual(distances(IntegerType, most, most - 1n), [1 / (1 + 2 ** 64), 1, 1, 1]);
  });

  test('measures floats', () => {
    assert.deepEqual(distances(FloatType, 1, 2), [0.25, 0.5, 1, 1]);
    assert.deepEqual(distances(FloatType, 100, 101), [1 / 202, 1 / 101, 1, 1]);
    assert.deepEqual(distances(FloatType, 1.5, 4), [2.5 / 6.5, 2.5 / 4, 2.5, 2.5]);
    // Under 1, a float's max is its difference as it is
    assert.deepEqual(distances(FloatType, 1e-12, 0), [1e-12 / (1 + 1e-12), 1e-12, 1e-12, 1e-12]);
  });

  test('has the two zeros, two NaNs and two infinities of a sign at 0', () => {
    assert.deepEqual(distances(FloatType, 0, -0), [0, 0, 0, 0]);
    assert.deepEqual(distances(FloatType, NaN, NaN), [0, 0, 0, 0]);
    assert.deepEqual(distances(FloatType, Infinity, Infinity), [0, 0, 0, 0]);
    assert.deepEqual(distances(FloatType, -Infinity, -Infinity), [0, 0, 0, 0]);
  });

  test('has a NaN and a number, and an infinity and anything else, 1 apart or infinitely', () => {
    for (const [x, y] of [[NaN, 1], [1, NaN], [Infinity, -Infinity], [Infinity, 1], [-Infinity, 1e308], [NaN, Infinity]] as const) {
      assert.deepEqual(distances(FloatType, x, y), [1, 1, Infinity, Infinity], `${x}, ${y}`);
    }
  });

  test('takes the difference of the largest floats without overflowing', () => {
    assert.deepEqual(distances(FloatType, 1e308, -1e308), [1, 2, Infinity, Infinity]);
    assert.deepEqual(distances(FloatType, 1e308, 1e308 / 2), [0.5 / 1.5, 0.5, 1e308 / 2, 1e308 / 2]);
    assert.deepEqual(distances(FloatType, 1e200, 0), [1, 1, 1e200, 1e200]);
  });

  test('measures datetimes by the milliseconds between them, half at a day', () => {
    const day = DISTANCE_DAY_MS;
    assert.equal(day, 86_400_000);
    assert.deepEqual(distances(DateTimeType, new Date(0), new Date(1000)), [1000 / (day + 1000), 1, 1000, 1000]);
    assert.deepEqual(distances(DateTimeType, new Date(day), new Date(day)), [0, 0, 0, 0]);

    const from = Date.UTC(2026, 0, 1);
    const apart = (gap: number): number => distanceFor(DateTimeType)(new Date(from), new Date(from + gap));
    assert.equal(apart(1), 1 / (day + 1));
    assert.equal(apart(60_000), 60_000 / (day + 60_000));
    assert.equal(apart(3_600_000), 0.04);
    assert.equal(apart(day), 0.5);
    assert.equal(apart(7 * day), 0.875);
    assert.equal(apart(365 * day), 365 / 366);
  });

  test('has the same gap the same distance wherever in time two datetimes are', () => {
    // Two days: across 1970, where a distance weighed against the epoch would
    // have them 1 apart, in other years, and at each end of what a date holds
    const gap = 2 * DISTANCE_DAY_MS;
    const starts = [Date.UTC(1969, 11, 31), Date.UTC(1971, 5, 1), Date.UTC(2026, 0, 1), Date.UTC(2099, 11, 30), -8.64e15, 8.64e15 - gap];
    for (const start of starts) {
      const early = new Date(start);
      assert.deepEqual(distances(DateTimeType, early, new Date(start + gap)), [2 / 3, 1, gap, gap], early.toISOString());
    }
  });

  test('keeps datetimes under 1 apart however far, and no nearer by way of a third', () => {
    const distance = distanceFor(DateTimeType);
    const span = 2 * 8.64e15;
    const furthest = distance(new Date(-8.64e15), new Date(8.64e15));
    assert.equal(furthest, span / (DISTANCE_DAY_MS + span));
    assert.ok(furthest < 1, `${furthest}`);

    // From a millisecond to a century each side of one moment
    const from = Date.UTC(2026, 0, 1);
    const moments = [new Date(from)];
    for (const gap of [1, 999, 60_000, 3_600_000, DISTANCE_DAY_MS, 7 * DISTANCE_DAY_MS, 365 * DISTANCE_DAY_MS, 36_500 * DISTANCE_DAY_MS]) {
      moments.push(new Date(from - gap), new Date(from + gap));
    }
    for (const a of moments) {
      for (const b of moments) {
        for (const c of moments) {
          assert.ok(distance(a, c) <= distance(a, b) + distance(b, c), `${a.toISOString()}, ${b.toISOString()}, ${c.toISOString()}`);
        }
      }
    }
  });

  test('is a number for a date that holds no moment', () => {
    // No runtime but this one can hold such a date, and East's own order has
    // it level with every other; beside a part that differs it is 1 apart
    const Dated = StructType({ at: DateTimeType, count: IntegerType });
    const none = { at: new Date(NaN), count: 1n };
    assert.deepEqual(distances(Dated, none, { at: new Date(0), count: 2n }), [(1 + 0.25) / 2, 1, Infinity, Infinity]);
    assert.deepEqual(distances(Dated, none, { at: new Date(NaN), count: 2n }), [(0 + 0.25) / 2, 1, 1, 1]);
  });

  test('measures strings by the edits between them', () => {
    assert.deepEqual(distances(StringType, "kitten", "kitten"), [0, 0, 0, 0]);
    assert.deepEqual(distances(StringType, "kitten", "sitting"), [3 / 7, 1, 3, Math.sqrt(3)]);
    assert.deepEqual(distances(StringType, "", "abc"), [1, 1, 3, Math.sqrt(3)]);
    assert.deepEqual(distances(StringType, "flaw", "lawn"), [2 / 4, 1, 2, Math.sqrt(2)]);
  });

  test('counts a string in code points', () => {
    // One code point of three changed, each of the two above U+FFFF
    assert.deepEqual(distances(StringType, "a😀b", "a😁b"), [1 / 3, 1, 1, 1]);
    assert.deepEqual(distances(StringType, "😀", "😀😀😀"), [2 / 3, 1, 2, Math.sqrt(2)]);
  });

  test('aligns two strings within the budget, and compares them by position past it', () => {
    // One a shift of the other: two edits when aligned, every position when not
    const within = Math.floor(Math.sqrt(DISTANCE_ALIGN_BUDGET)) / 2;
    assert.equal(within, 512);
    assert.deepEqual(distances(StringType, "ab".repeat(within), "ba".repeat(within)), [2 / 1024, 1, 2, Math.sqrt(2)]);
    assert.deepEqual(distances(StringType, "ab".repeat(600), "ba".repeat(600)), [1, 1, 1200, Math.sqrt(1200)]);
    // The common start and end are no part of what is aligned
    const long = "x".repeat(5000);
    assert.deepEqual(distances(StringType, `${long}ab${long}`, `${long}ba${long}`), [2 / 10_002, 1, 2, Math.sqrt(2)]);
  });

  test('measures blobs by the bytes that differ', () => {
    const blob = (...bytes: number[]): Uint8Array => new Uint8Array(bytes);
    assert.deepEqual(distances(BlobType, blob(), blob()), [0, 0, 0, 0]);
    assert.deepEqual(distances(BlobType, blob(1, 2, 3), blob(1, 2, 3)), [0, 0, 0, 0]);
    assert.deepEqual(distances(BlobType, blob(1, 2, 3), blob(1, 9, 3, 4)), [2 / 4, 1, 2, Math.sqrt(2)]);
    assert.deepEqual(distances(BlobType, blob(), blob(7)), [1, 1, 1, 1]);
  });

  test('measures vectors by position', () => {
    const Floats = VectorType(FloatType);
    const floats = (...values: number[]): Float64Array => new Float64Array(values);
    assert.deepEqual(distances(Floats, floats(), floats()), [0, 0, 0, 0]);
    assert.deepEqual(distances(Floats, floats(1, 2, 3), floats(1, 2, 5)), [near(3, 5) / 3, 2 / 5, 2, 2]);
    assert.deepEqual(distances(Floats, floats(0, 0), floats(3, 4)), [(0.75 + 0.8) / 2, 1, 7, 5]);
    // Two lengths: a missing element is 1, and no sum of positions can be taken
    assert.deepEqual(distances(Floats, floats(1, 2), floats(1, 2, 3)), [1 / 3, 1, Infinity, Infinity]);

    const Integers = VectorType(IntegerType);
    assert.deepEqual(distances(Integers, new BigInt64Array([1n, 2n]), new BigInt64Array([1n, 5n])), [(3 / 8) / 2, 1, 3, 3]);
    const Booleans = VectorType(BooleanType);
    assert.deepEqual(distances(Booleans, new Uint8ClampedArray([1, 0, 1]), new Uint8ClampedArray([1, 1, 0])), [2 / 3, 1, 2, Math.sqrt(2)]);
  });

  test('measures matrices of one shape, and has two shapes apart', () => {
    const Floats = MatrixType(FloatType);
    const of = (rows: number, cols: number, ...values: number[]) => matrix(new Float64Array(values), rows, cols);
    assert.deepEqual(distances(Floats, of(2, 2, 1, 2, 3, 4), of(2, 2, 1, 2, 3, 4)), [0, 0, 0, 0]);
    assert.deepEqual(distances(Floats, of(2, 2, 0, 0, 0, 0), of(2, 2, 3, 0, 0, 4)), [(0.75 + 0.8) / 4, 1, 7, 5]);
    assert.deepEqual(distances(Floats, of(1, 4, 1, 2, 3, 4), of(2, 2, 1, 2, 3, 4)), [1, 1, Infinity, Infinity]);
    assert.deepEqual(distances(Floats, of(0, 3), of(0, 5)), [1, 1, Infinity, Infinity]);
    assert.deepEqual(distances(Floats, of(0, 3), of(0, 3)), [0, 0, 0, 0]);
  });

  test('measures a struct by its fields', () => {
    const Order = StructType({ sku: StringType, quantity: IntegerType, price: FloatType });
    const before = { sku: "A-1", quantity: 2n, price: 9.5 };
    assert.deepEqual(distances(Order, before, { ...before }), [0, 0, 0, 0]);
    assert.deepEqual(distances(Order, before, { sku: "A-2", quantity: 3n, price: 9.5 }),
      [(1 / 3 + 1 / 6) / 3, 1, 2, Math.sqrt(2)]);
    const more = 9.5000001 - 9.5;
    assert.deepEqual(distances(Order, before, { sku: "A-1", quantity: 2n, price: 9.5000001 }),
      [near(9.5, 9.5000001) / 3, more / 9.5000001, more, Math.sqrt(more * more)]);
    assert.deepEqual(distances(StructType({}), {}, {}), [0, 0, 0, 0]);
  });

  test('has two cases of a variant 1 apart, and two of one case nearer', () => {
    const Price = OptionType(FloatType);
    assert.deepEqual(distances(Price, some(1), none), [1, 1, 1, 1]);
    assert.deepEqual(distances(Price, none, none), [0, 0, 0, 0]);
    assert.deepEqual(distances(Price, some(1), some(2)), [0.125, 0.5, 1, 1]);
    // However far apart two of one case are, they are nearer than two cases
    assert.deepEqual(distances(Price, some(-1e308), some(1e308)), [0.5, 2, Infinity, Infinity]);
  });

  test('counts an element put into an array once, by the normalized measure', () => {
    const distance = distanceFor(ArrayType(IntegerType));
    assert.equal(distance([], []), 0);
    assert.equal(distance([], [1n, 2n]), 1);
    assert.equal(distance([1n, 2n, 3n, 4n], [9n, 1n, 2n, 3n, 4n]), 1 / 5);
    assert.equal(distance([1n, 2n, 3n, 4n], [1n, 2n, 9n, 3n, 4n]), 1 / 5);
    assert.equal(distance([1n, 2n, 3n, 4n], [1n, 2n, 3n, 4n, 9n]), 1 / 5);
    assert.equal(distance([1n, 2n, 3n, 4n], [1n, 2n, 4n]), 1 / 4);
  });

  test('aligns an array whose every element has changed', () => {
    // One put in at the front, and each of the others a little off: by
    // position each would be set against its neighbour
    const distance = distanceFor(ArrayType(FloatType));
    const aligned = (((1 + near(10, 10.5)) + near(20, 20.5)) + near(30, 30.5)) / 4;
    assert.equal(distance([10, 20, 30], [5, 10.5, 20.5, 30.5]), aligned);
    assert.equal(distance([5, 10.5, 20.5, 30.5], [10, 20, 30]), aligned);
    const byPosition = (near(10, 5) + near(20, 10.5) + near(30, 20.5) + 1) / 4;
    assert.ok(aligned < byPosition);
  });

  test('changes an element rather than taking one out and putting one in', () => {
    // Two elements with nothing in common are 1 apart, never 2
    const distance = distanceFor(ArrayType(StringType));
    assert.equal(distance(["abc"], ["xyz"]), 1);
    assert.equal(distance(["abc", "def"], ["xyz"]), 1);
    assert.equal(distance(["abc", "same"], ["abd", "same"]), (1 / 3) / 2);
  });

  test('compares an array by position by the other measures', () => {
    const Integers = ArrayType(IntegerType);
    const [, max, l1, l2] = distances(Integers, [1n, 2n, 3n], [1n, 5n]);
    assert.equal(max, 1);
    assert.equal(l1, 3 + 1);
    assert.equal(l2, Math.sqrt(9 + 1));
    assert.deepEqual(distances(Integers, [0n], [100n]).slice(1), [1, 100, 100]);

    const Floats = ArrayType(FloatType);
    const more = 2.000002 - 2;
    assert.deepEqual(distances(Floats, [1, 2], [1, 2.000002]).slice(1), [more / 2.000002, more, Math.sqrt(more * more)]);
    // Sorted first, an array is compared whatever its order
    const sorted = (values: number[]): number[] => [...values].sort(compareFor(FloatType));
    assert.ok(distanceFor(Floats, by("max"))(sorted([3, 1, 2]), sorted([2, 3.0000000001, 1])) < 1e-9);
  });

  test('aligns two arrays within the budget, and compares them by position past it', () => {
    const distance = distanceFor(ArrayType(IntegerType));
    const range = (from: number, count: number): bigint[] => Array.from({ length: count }, (_, i) => BigInt(from + i));
    // One a shift of the other: one taken out and one put in when aligned
    assert.equal(distance(range(0, 1000), range(1, 1000)), 2 / 1000);
    let byPosition = 0;
    for (let i = 0; i < 1100; i++) byPosition += 1 / (2 + 2 * i);
    assert.equal(distance(range(0, 1100), range(1, 1100)), byPosition / 1100);
    // The common start and end are no part of what is aligned: the two in the
    // middle are each changed, a quarter apart
    const long = range(5000, 20_000);
    assert.equal(distance([...long, 1n, 2n, ...long], [...long, 2n, 1n, ...long]), (0.25 + 0.25) / 40_002);
  });

  test('measures a set by the keys in one only', () => {
    const Names = SetType(StringType);
    const set = (...keys: string[]): Set<string> => new SortedSet(keys);
    assert.deepEqual(distances(Names, set(), set()), [0, 0, 0, 0]);
    assert.deepEqual(distances(Names, set("a", "b", "c"), set("b", "c", "d")), [2 / 4, 1, 2, Math.sqrt(2)]);
    assert.deepEqual(distances(Names, set("a"), set("a", "b", "c")), [2 / 3, 1, 2, Math.sqrt(2)]);
    assert.deepEqual(distances(Names, set("a", "b"), set("c", "d")), [1, 1, 4, 2]);
    // A Set is read in the order of its keys, whatever order it was filled in
    assert.deepEqual(distances(Names, new Set(["c", "a", "b"]), set("a", "b", "c")), [0, 0, 0, 0]);
    assert.deepEqual(distances(Names, new Set(["d", "c", "b"]), new Set(["a", "c", "b"])), [2 / 4, 1, 2, Math.sqrt(2)]);
  });

  test('compares two sets of one size key by key, by the max measure', () => {
    const max = distanceFor(SetType(FloatType), by("max"));
    assert.equal(max(new SortedSet([1, 2, 3]), new SortedSet([1, 2, 3.0000003])), (3.0000003 - 3) / 3.0000003);
    assert.equal(max(new Set([3, 1, 2]), new Set([2.0000002, 1, 3])), (2.0000002 - 2) / 2.0000002);
    assert.equal(max(new SortedSet([1, 2]), new SortedSet([1, 2, 3])), 1);
  });

  test('measures a dict by the keys in one only and the values of the others', () => {
    const Prices = DictType(StringType, FloatType);
    const dict = (...entries: [string, number][]): Map<string, number> => new SortedMap(entries);
    assert.deepEqual(distances(Prices, dict(), dict()), [0, 0, 0, 0]);
    assert.deepEqual(distances(Prices, dict(["a", 1], ["b", 2]), dict(["a", 1], ["b", 3], ["c", 4])),
      [(1 / 6 + 1) / 3, 1, 2, Math.sqrt(2)]);
    assert.deepEqual(distances(Prices, dict(["a", 1], ["b", 2]), dict(["a", 1], ["b", 2.5])),
      [(0.5 / 5.5) / 2, 0.5 / 2.5, 0.5, 0.5]);
    assert.deepEqual(distances(Prices, dict(["a", 1]), dict(["b", 1])), [1, 1, 2, Math.sqrt(2)]);
    // A Map is read in the order of its keys, whatever order it was filled in
    assert.deepEqual(distances(Prices, new Map([["b", 2], ["a", 1]]), dict(["a", 1], ["b", 2.5])),
      [(0.5 / 5.5) / 2, 0.5 / 2.5, 0.5, 0.5]);
  });

  test("measures a ref by its value", () => {
    const Cell = RefType(FloatType);
    assert.deepEqual(distances(Cell, ref(1), ref(2)), [0.25, 0.5, 1, 1]);
    const one = ref(1);
    assert.deepEqual(distances(Cell, one, one), [0, 0, 0, 0]);
  });

  test('counts a pair of containers each time it is met', () => {
    // The one ref twice in each array: its distance counts at both positions
    const Cells = ArrayType(RefType(FloatType));
    const one = ref(1);
    const three = ref(3);
    assert.deepEqual(distances(Cells, [one, one], [three, three]), [0.4, 2 / 3, 4, Math.sqrt(8)]);
  });

  test('counts a pair met inside itself as 0', () => {
    const Node = RecursiveType(self => StructType({ value: IntegerType, next: ArrayType(self) }));
    const loop = (value: bigint): ValueTypeOf<typeof Node> => {
      const node = { value, next: [] as unknown[] };
      node.next.push(node);
      return node as ValueTypeOf<typeof Node>;
    };
    // value: 1/4. next: the one element of each is the node again, which is
    // its value's 1/4 and its next's 0, halved.
    assert.equal(distanceFor(Node)(loop(1n), loop(2n)), (0.25 + 0.125) / 2);
    assert.equal(distanceFor(Node)(loop(1n), loop(1n)), 0);
    for (const measure of MEASURES) {
      const distance = distanceFor(Node, by(measure));
      assert.equal(distance(loop(1n), loop(2n)), distance(loop(2n), loop(1n)), measure);
    }
  });

  test('measures a recursive value', () => {
    const List = RecursiveType(self => VariantType({ nil: NullType, cons: StructType({ head: FloatType, tail: self }) }));
    const list = (...heads: number[]): ValueTypeOf<typeof List> =>
      heads.reduceRight<any>((tail, head) => variant("cons", { head, tail }), variant("nil", null));
    assert.deepEqual(distances(List, list(1, 2), list(1, 2)), [0, 0, 0, 0]);
    // cons(1, cons(2, nil)) against cons(1, cons(3, nil))
    const inner = 0.5 * ((near(2, 3) + 0) / 2);
    assert.equal(distanceFor(List)(list(1, 2), list(1, 3)), 0.5 * ((0 + inner) / 2));
    assert.equal(distanceFor(List, by("l1"))(list(1, 2), list(1, 3)), 1);
    assert.equal(distanceFor(List, by("l1"))(list(1, 2), list(1)), 1);
  });

  test('is 0 for equal values, the same both ways, and never negative or NaN, whatever the type', () => {
    seedFuzz(20_290);
    let pairs = 0;
    for (let t = 0; t < 400; t++) {
      const type = randomType(0, { includeFunctions: false });
      const draw = randomValueFor(type);
      const equal = equalFor(type);
      const values = Array.from({ length: 5 }, () => draw());
      for (const measure of MEASURES) {
        const distance = distanceFor(type, by(measure));
        for (const x of values) {
          assert.equal(distance(x, x), 0, `${measure}: a value from itself`);
          for (const y of values) {
            const d = distance(x, y);
            pairs++;
            assert.ok(d >= 0, `${measure}: ${d}`);
            assert.ok(Object.is(d, distance(y, x)), `${measure}: ${d} one way, ${distance(y, x)} the other`);
            if (equal(x, y)) assert.equal(d, 0, `${measure}: equal values`);
            if (measure === "normalized") assert.ok(d <= 1, `normalized: ${d}`);
            if (measure === "max") assert.ok(d <= 2, `max: ${d}`);
          }
        }
      }
    }
    assert.equal(pairs, 400 * 4 * 25);
  });
});
