/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, ArrayType, BlobType, BooleanType, DateTimeType, DictType, DistanceMeasureType, FloatType, IntegerType, OptionType, RecursiveType, RefType, SetType, StringType, StructType, VariantType, SortedMap, SortedSet, compareFor, encodeBeast2PagedFor, variant, some, none, ref } from "../src/index.js";
import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";
import * as ex from "./distance.examples.js";

// Every distance here is asserted to the float, and this suite's IR runs on
// each runtime: it is what holds East's runtimes to one distance (#2029).

const max = variant("max", null);
const l1 = variant("l1", null);
const l2 = variant("l2", null);

// Roots, as the runtimes take them: a float's correctly rounded square root
const ROOT_2 = Math.sqrt(2);
const ROOT_3 = Math.sqrt(3);
const ROOT_5 = Math.sqrt(5);
const ROOT_1_25 = Math.sqrt(1.25);
const ROOT_4_25 = Math.sqrt(4.25);

// A node that can hold itself: its next is an array of nodes
const NodeType = RecursiveType(self => StructType({ value: IntegerType, next: ArrayType(self) }));

// A table of thirty rows as the paged writer writes it: opened, it is read
// from the blob a page at a time
const RowType = StructType({ id: IntegerType, name: StringType });
const TableType = DictType(IntegerType, RowType);
const PAGED_TABLE_BLOB = encodeBeast2PagedFor(TableType)(
    new SortedMap(
        Array.from({ length: 30 }, (_, i): [bigint, { id: bigint; name: string }] => [BigInt(i), { id: BigInt(i), name: `row-${i}` }]),
        compareFor(IntegerType),
    ),
);

await describe("Distance", (test) => {
    assert.examples(test, { distanceNormalized: ex.distanceNormalized, distanceSimilarity: ex.distanceSimilarity });

    test("Nulls, booleans and integers", $ => {
        $(assert.equal(East.distance(East.value(null), null), 0.0));

        $(assert.equal(East.distance(East.value(true), true), 0.0));
        $(assert.equal(East.distance(East.value(true), false), 1.0));
        $(assert.equal(East.distance(East.value(true), false, max), 1.0));
        $(assert.equal(East.distance(East.value(true), false, l1), 1.0));
        $(assert.equal(East.distance(East.value(true), false, l2), 1.0));

        // |10 - 4| / (1 + 10 + 4)
        $(assert.equal(East.distance(East.value(10n), 4n), 0.4));
        $(assert.equal(East.distance(East.value(10n), 4n, max), 1.0));
        $(assert.equal(East.distance(East.value(10n), 4n, l1), 6.0));
        $(assert.equal(East.distance(East.value(10n), 4n, l2), 6.0));
        // |-3 - 4| / (1 + 3 + 4)
        $(assert.equal(East.distance(East.value(-3n), 4n), 0.875));
        $(assert.equal(East.distance(East.value(7n), 7n, max), 0.0));

        // The two ends of an integer: the difference and the sum are taken
        // whole before they are rounded to a float
        $(assert.equal(East.distance(East.value(-9223372036854775808n), 9223372036854775807n), 1.0));
        $(assert.equal(East.distance(East.value(-9223372036854775808n), 9223372036854775807n, l1), 18446744073709551616));
        $(assert.equal(East.distance(East.value(9223372036854775807n), 9223372036854775806n, l1), 1.0));
    });

    test("Floats", $ => {
        // |3 - 1| / (1 + 3 + 1)
        $(assert.equal(East.distance(East.value(3.0), 1.0), 0.4));
        $(assert.equal(East.distance(East.value(1.0), 3.0), 0.4));
        // Relative to the larger of the two: |4 - 1| / 4
        $(assert.equal(East.distance(East.value(4.0), 1.0, max), 0.75));
        // Inside 1 the max measure is the difference itself
        $(assert.equal(East.distance(East.value(0.5), 0.25, max), 0.25));
        $(assert.equal(East.distance(East.value(4.0), 1.0, l1), 3.0));
        $(assert.equal(East.distance(East.value(4.0), 1.0, l2), 3.0));

        // 0.0 and -0.0 are not apart
        $(assert.equal(East.distance(East.value(0.0), -0.0), 0.0));
        $(assert.equal(East.distance(East.value(0.0), -0.0, max), 0.0));

        // Two NaNs are not apart; a NaN and a number are, by as much as two values can be
        $(assert.equal(East.distance(East.value(NaN), NaN), 0.0));
        $(assert.equal(East.distance(East.value(NaN), 1.0), 1.0));
        $(assert.equal(East.distance(East.value(NaN), 1.0, max), 1.0));
        $(assert.equal(East.distance(East.value(NaN), 1.0, l1), Infinity));
        $(assert.equal(East.distance(East.value(NaN), 1.0, l2), Infinity));

        // So are an infinity and anything but itself
        $(assert.equal(East.distance(East.value(Infinity), Infinity), 0.0));
        $(assert.equal(East.distance(East.value(Infinity), -Infinity), 1.0));
        $(assert.equal(East.distance(East.value(Infinity), 1e300, max), 1.0));
        $(assert.equal(East.distance(East.value(Infinity), 1e300, l1), Infinity));

        // Floats past 1e150 are scaled before their difference is taken, which
        // would otherwise be infinite
        $(assert.equal(East.distance(East.value(1e300), -1e300), 1.0));
        $(assert.equal(East.distance(East.value(1e300), -1e300, max), 2.0));
        $(assert.equal(East.distance(East.value(1e300), 5e299), 1 / 3));
        $(assert.equal(East.distance(East.value(1e300), 5e299, max), 0.5));
    });

    test("DateTimes", $ => {
        const early = $.const(new Date(1000), DateTimeType);
        const late = $.const(new Date(3000), DateTimeType);
        // By the milliseconds between the two alone, half at a day:
        // 2000 / (86,400,000 + 2000)
        $(assert.equal(East.distance(early, late), 2000 / 86_402_000));
        $(assert.equal(East.distance(late, early), 2000 / 86_402_000));
        $(assert.equal(East.distance(early, late, max), 1.0));
        $(assert.equal(East.distance(early, early, max), 0.0));
        $(assert.equal(East.distance(early, late, l1), 2000.0));
        $(assert.equal(East.distance(early, late, l2), 2000.0));

        // An hour is 3,600,000 / 90,000,000, a day a half, a week 7 / 8
        const noon = $.const(new Date(Date.UTC(2026, 0, 1, 12)), DateTimeType);
        $(assert.equal(East.distance(noon, new Date(Date.UTC(2026, 0, 1, 13))), 0.04));
        $(assert.equal(East.distance(noon, new Date(Date.UTC(2026, 0, 2, 12))), 0.5));
        $(assert.equal(East.distance(noon, new Date(Date.UTC(2026, 0, 8, 12))), 0.875));
        // and a century is still under 1
        const century = Date.UTC(2026, 0, 1, 12) - Date.UTC(1926, 0, 1, 12);
        $(assert.equal(East.distance(noon, new Date(Date.UTC(1926, 0, 1, 12))), century / (86_400_000 + century)));
        $(assert.equal(East.distance(noon, new Date(Date.UTC(1926, 0, 1, 12)), l1), century));

        // The same gap is the same distance wherever in time the two are: two
        // days across 1970, long before it and long after
        const across = $.const(new Date(Date.UTC(1969, 11, 31)), DateTimeType);
        $(assert.equal(East.distance(across, new Date(Date.UTC(1970, 0, 2))), 2 / 3));
        const before = $.const(new Date(Date.UTC(1900, 0, 1)), DateTimeType);
        $(assert.equal(East.distance(before, new Date(Date.UTC(1900, 0, 3))), 2 / 3));
        const after = $.const(new Date(Date.UTC(2099, 11, 30)), DateTimeType);
        $(assert.equal(East.distance(after, new Date(Date.UTC(2100, 0, 1))), 2 / 3));
        $(assert.equal(East.distance(across, new Date(Date.UTC(1970, 0, 2)), l1), 172_800_000.0));

        // Inside a value: a day apart, and |1 - 2| / (1 + 1 + 2), the mean of
        // the two fields; the same moment in both is no part of the distance
        const Visit = StructType({ at: DateTimeType, count: IntegerType });
        const first = $.const({ at: new Date(Date.UTC(2026, 0, 1)), count: 1n }, Visit);
        $(assert.equal(East.distance(first, { at: new Date(Date.UTC(2026, 0, 2)), count: 2n }), (0.5 + 0.25) / 2));
        $(assert.equal(East.distance(first, { at: new Date(Date.UTC(2026, 0, 1)), count: 2n }), (0 + 0.25) / 2));
    });

    assert.examples(test, { distanceString: ex.distanceString });

    test("Strings", $ => {
        const typed = $.const("kitten", StringType);
        const meant = $.const("sitting", StringType);
        // Three edits (k to s, e to i, a g put in) over the longer's seven
        $(assert.equal(East.distance(typed, meant), 3 / 7));
        $(assert.equal(East.distance(meant, typed), 3 / 7));
        $(assert.equal(East.distance(typed, meant, l1), 3.0));
        $(assert.equal(East.distance(typed, meant, l2), ROOT_3));
        $(assert.equal(East.distance(typed, meant, max), 1.0));
        $(assert.equal(East.distance(typed, "kitten", max), 0.0));
        $(assert.equal(East.distance(typed, ""), 1.0));
        $(assert.equal(East.distance(typed, "", l1), 6.0));

        // An edit is a code point, whatever it takes to encode: one of three here
        $(assert.equal(East.distance(East.value("a\u{1F600}b"), "a\u{1F601}b"), 1 / 3));
        $(assert.equal(East.distance(East.value("a\u{1F600}b"), "a\u{1F601}b", l1), 1.0));
        $(assert.equal(East.distance(East.value("caf\u{E9}"), "cafe", l1), 1.0));
    });

    test("Blobs", $ => {
        const before = $.const(new Uint8Array([1, 2, 3]), BlobType);
        const after = $.const(new Uint8Array([1, 9, 3, 4]), BlobType);
        // One byte differs and one is past the shorter's end, of the longer's four
        $(assert.equal(East.distance(before, after), 0.5));
        $(assert.equal(East.distance(after, before), 0.5));
        $(assert.equal(East.distance(before, after, l1), 2.0));
        $(assert.equal(East.distance(before, after, l2), ROOT_2));
        $(assert.equal(East.distance(before, after, max), 1.0));
        $(assert.equal(East.distance(before, new Uint8Array([]), l1), 3.0));
    });

    test("Vectors", $ => {
        const before = $.let(East.Vector.fromArray([0.0, 0.0, 1.0]));
        const after = $.let(East.Vector.fromArray([0.0, 0.0, 3.0]));
        // By position: |1 - 3| / (1 + 1 + 3) at one of three
        $(assert.equal(East.distance(before, after), 0.4 / 3));
        $(assert.equal(East.distance(before, after, max), 2 / 3));
        $(assert.equal(East.distance(before, after, l1), 2.0));
        $(assert.equal(East.distance(before, after, l2), 2.0));

        // Two lengths: an element one has and the other has not counts 1 by
        // the normalized measure, and the others have no distance to give
        const longer = $.let(East.Vector.fromArray([0.0, 0.0, 1.0, 5.0]));
        $(assert.equal(East.distance(before, longer), 0.25));
        $(assert.equal(East.distance(longer, before), 0.25));
        $(assert.equal(East.distance(before, longer, max), 1.0));
        $(assert.equal(East.distance(before, longer, l1), Infinity));
        $(assert.equal(East.distance(before, longer, l2), Infinity));
    });

    test("Matrices", $ => {
        const before = $.let(East.Matrix.fromArray([[1.0, 2.0], [3.0, 4.0]]));
        const after = $.let(East.Matrix.fromArray([[1.0, 2.0], [3.0, 6.0]]));
        // The mean of four: |4 - 6| / (1 + 4 + 6) at one of them
        $(assert.equal(East.distance(before, after), (2 / 11) / 4));
        $(assert.equal(East.distance(before, after, max), 2 / 6));
        $(assert.equal(East.distance(before, after, l1), 2.0));
        $(assert.equal(East.distance(before, after, l2), 2.0));

        // Two shapes are apart whatever they hold: here the same four numbers
        const wide = $.let(East.Matrix.fromArray([[1.0, 2.0, 3.0, 4.0]]));
        $(assert.equal(East.distance(before, wide), 1.0));
        $(assert.equal(East.distance(wide, before), 1.0));
        $(assert.equal(East.distance(before, wide, max), 1.0));
        $(assert.equal(East.distance(before, wide, l1), Infinity));
        $(assert.equal(East.distance(before, wide, l2), Infinity));
    });

    test("Refs", $ => {
        const before = $.const(ref(1.0), RefType(FloatType));
        const after = $.const(ref(3.0), RefType(FloatType));
        // A ref is as far from another as what it holds
        $(assert.equal(East.distance(before, after), 0.4));
        $(assert.equal(East.distance(before, after, l1), 2.0));
        $(assert.equal(East.distance(before, before), 0.0));
    });

    assert.examples(test, { distanceArray: ex.distanceArray });

    test("Arrays by the normalized measure: the least edits", $ => {
        const before = $.const([1n, 2n, 3n], ArrayType(IntegerType));
        // An element changed counts its own distance: |2 - 5| / (1 + 2 + 5), of three
        $(assert.equal(East.distance(before, [1n, 5n, 3n]), 0.375 / 3));
        // One put in, at the front and at the end, counts once
        $(assert.equal(East.distance(before, [0n, 1n, 2n, 3n]), 0.25));
        $(assert.equal(East.distance(before, [1n, 2n, 3n, 4n]), 0.25));
        // One taken out and one changed, the way that costs least: the 2 taken
        // out and 3 changed to 5, not 2 changed to 5 and the 3 taken out
        $(assert.equal(East.distance(before, [1n, 5n]), (1 + 2 / 9) / 3));
        $(assert.equal(East.distance(East.value([1n, 5n], ArrayType(IntegerType)), before), (1 + 2 / 9) / 3));
        $(assert.equal(East.distance(before, []), 1.0));
        $(assert.equal(East.distance(East.value([], ArrayType(IntegerType)), []), 0.0));
    });

    test("Arrays by the other measures: by position", $ => {
        const before = $.const([1.0, 2.0, 7.0], ArrayType(FloatType));
        // The largest difference at any one position: |2 - 4| / 4
        $(assert.equal(East.distance(before, [1.0, 4.0, 7.0], max), 0.5));
        // Two lengths are a difference
        $(assert.equal(East.distance(before, [1.0, 2.0], max), 1.0));
        // The sums count an element one has and the other has not as 1
        $(assert.equal(East.distance(before, [1.5, 2.0], l1), 1.5));
        $(assert.equal(East.distance(before, [1.5, 2.0], l2), ROOT_1_25));
        $(assert.equal(East.distance(East.value([1.5, 2.0], ArrayType(FloatType)), before, l2), ROOT_1_25));

        // An order that is no part of the comparison is taken out by sorting
        // both: by position 1 and 3 are 2 / 3 apart, and sorted nothing is
        const shuffled = $.const([3.0, 1.0, 2.0], ArrayType(FloatType));
        const reshuffled = $.const([2.0, 3.0, 1.0], ArrayType(FloatType));
        $(assert.equal(East.distance(shuffled, reshuffled, max), 2 / 3));
        $(assert.equal(East.distance(shuffled.sort(), reshuffled.sort(), max), 0.0));
    });

    assert.examples(test, { distanceSet: ex.distanceSet });

    test("Sets", $ => {
        const before = $.const(new SortedSet([1n, 2n, 3n]), SetType(IntegerType));
        const after = $.const(new SortedSet([2n, 3n, 4n]), SetType(IntegerType));
        // 1 and 4 are in one only, of the four keys in either
        $(assert.equal(East.distance(before, after), 0.5));
        $(assert.equal(East.distance(before, after, l1), 2.0));
        $(assert.equal(East.distance(before, after, l2), ROOT_2));
        // The max measure sets the i-th key of the one against the i-th of the other
        $(assert.equal(East.distance(before, after, max), 1.0));
        const floats = $.const(new SortedSet([1.0, 2.0]), SetType(FloatType));
        $(assert.equal(East.distance(floats, new SortedSet([1.0, 2.5]), max), 0.2));
        // and two sizes are a difference
        $(assert.equal(East.distance(floats, new SortedSet([1.0]), max), 1.0));
    });

    test("Dicts", $ => {
        const Prices = DictType(StringType, FloatType);
        const before = $.const(new Map([["a", 1.0], ["b", 2.0]]), Prices);
        const after = $.const(new Map([["a", 1.0], ["b", 4.0], ["c", 9.0]]), Prices);
        // |2 - 4| / (1 + 2 + 4) at a key in both and one key in one only, over the three keys in either
        $(assert.equal(East.distance(before, after), (2 / 7 + 1) / 3));
        $(assert.equal(East.distance(after, before), (2 / 7 + 1) / 3));
        $(assert.equal(East.distance(before, after, l1), 3.0));
        $(assert.equal(East.distance(before, after, l2), ROOT_5));
        $(assert.equal(East.distance(before, after, max), 1.0));
        // Of one size, the max measure takes the largest of the keys' and the values' differences
        $(assert.equal(East.distance(before, new Map([["a", 1.0], ["b", 4.0]]), max), 0.5));
    });

    test("Structs", $ => {
        const Point = StructType({ x: FloatType, y: FloatType });
        const from = $.const({ x: 1.0, y: 1.0 }, Point);
        const to = $.const({ x: 1.5, y: 3.0 }, Point);
        // The mean of the fields': |1 - 1.5| / (1 + 1 + 1.5) and |1 - 3| / (1 + 1 + 3)
        $(assert.equal(East.distance(from, to), (0.5 / 3.5 + 0.4) / 2));
        $(assert.equal(East.distance(from, to, max), 2 / 3));
        $(assert.equal(East.distance(from, to, l1), 2.5));
        $(assert.equal(East.distance(from, to, l2), ROOT_4_25));
    });

    assert.examples(test, { distanceVariant: ex.distanceVariant });

    test("Variants", $ => {
        const Shape = VariantType({ circle: FloatType, square: FloatType });
        const circle = $.const(variant("circle", 1.0), Shape);
        // Two cases are 1 apart by every measure
        $(assert.equal(East.distance(circle, variant("square", 1.0)), 1.0));
        $(assert.equal(East.distance(circle, variant("square", 1.0), max), 1.0));
        $(assert.equal(East.distance(circle, variant("square", 1.0), l1), 1.0));
        $(assert.equal(East.distance(circle, variant("square", 1.0), l2), 1.0));
        // Two of one case are half as far apart as what they hold, so always
        // nearer than two cases; the other measures take what they hold as it is
        $(assert.equal(East.distance(circle, variant("circle", 3.0)), 0.2));
        $(assert.equal(East.distance(circle, variant("circle", 3.0), max), 2 / 3));
        $(assert.equal(East.distance(circle, variant("circle", 3.0), l1), 2.0));
        // An option that holds a value and one that does not
        $(assert.equal(East.distance(East.value(some(1.0), OptionType(FloatType)), none), 1.0));
    });

    test("Values inside values", $ => {
        const Order = StructType({ sku: StringType, quantity: IntegerType, price: FloatType });
        const before = $.const([{ sku: "A-1", quantity: 2n, price: 9.5 }, { sku: "B-7", quantity: 1n, price: 40.0 }], ArrayType(Order));
        const after = $.const([{ sku: "A-1", quantity: 3n, price: 9.5 }, { sku: "B-7", quantity: 1n, price: 40.0 }], ArrayType(Order));
        // One field of three, |2 - 3| / (1 + 2 + 3), in one order of two
        $(assert.equal(East.distance(before, after), (1 / 6) / 3 / 2));
        $(assert.equal(East.distance(before, after), East.distance(after, before)));
        $(assert.equal(East.distance(before, after, max), 1.0));
        $(assert.equal(East.distance(before, after, l1), 1.0));
        $(assert.equal(East.distance(before, before), 0.0));
        $(assert.equal(East.distance(before, before, l2), 0.0));
    });

    test("Empty values inside a value that differs elsewhere", $ => {
        const Bag = StructType({ tags: SetType(StringType), items: ArrayType(IntegerType), prices: DictType(StringType, FloatType), bytes: BlobType, count: IntegerType });
        const before = $.const({ tags: new SortedSet<string>([]), items: [], prices: new Map<string, number>(), bytes: new Uint8Array([]), count: 0n }, Bag);
        const after = $.const({ tags: new SortedSet<string>([]), items: [], prices: new Map<string, number>(), bytes: new Uint8Array([]), count: 1n }, Bag);
        // Only the count differs: |0 - 1| / (1 + 0 + 1), of five fields
        $(assert.equal(East.distance(before, after), 0.1));
        $(assert.equal(East.distance(before, after, max), 1.0));
        $(assert.equal(East.distance(before, after, l1), 1.0));
        $(assert.equal(East.distance(before, after, l2), 1.0));
    });

    assert.examples(test, { distanceMax: ex.distanceMax, distanceL1: ex.distanceL1, distanceL2: ex.distanceL2, distanceMeasureInput: ex.distanceMeasureInput });

    test("The measure, given as a value", $ => {
        const measure = $.let(variant("normalized", null), DistanceMeasureType);
        $(assert.equal(East.distance(East.value(10n), 4n, measure), 0.4));
        $.assign(measure, variant("l1", null));
        $(assert.equal(East.distance(East.value(10n), 4n, measure), 6.0));
    });

    test("A value that holds itself", $ => {
        // Two nodes, each the one element of its own next
        const one = $.let(East.value({ value: 1n, next: [] }, NodeType));
        $(one.unwrap().next.pushLast(one));
        const two = $.let(East.value({ value: 2n, next: [] }, NodeType));
        $(two.unwrap().next.pushLast(two));
        // Their values are |1 - 2| / (1 + 1 + 2) apart. Each next holds the
        // node again: its value's 0.25, and its next, met inside itself, 0
        $(assert.equal(East.distance(one, two), (0.25 + 0.125) / 2));
        $(assert.equal(East.distance(two, one), (0.25 + 0.125) / 2));
        $(assert.equal(East.distance(one, two, max), 1.0));
        $(assert.equal(East.distance(one, two, l1), 2.0));
        $(assert.equal(East.distance(one, two, l2), ROOT_2));
        $(assert.equal(East.distance(one, one), 0.0));
    });

    test("A paged collection is as far from another as the collection it pages", $ => {
        const blob = $.const(PAGED_TABLE_BLOB, BlobType);
        const paged = $.let(blob.openBeast(TableType));
        const again = $.let(blob.openBeast(TableType));
        $(assert.equal(East.distance(paged, again), 0.0));

        // One row of thirty has two characters of its name's six changed:
        // 2 / 6 of one field of two, at one key of thirty
        const changed = $.let(paged.copy());
        $(changed.update(12n, { id: 12n, name: "row-21" }));
        $(assert.equal(East.distance(paged, changed), ((2 / 6) / 2) / 30));
        $(assert.equal(East.distance(changed, paged), ((2 / 6) / 2) / 30));
        $(assert.equal(East.distance(paged, changed, max), 1.0));
        // Two edits: their count by l1, and its root by l2
        $(assert.equal(East.distance(paged, changed, l1), 2.0));
        $(assert.equal(East.distance(paged, changed, l2), ROOT_2));

        // and a key the paged one has and the other has not counts 1
        $(changed.delete(29n));
        $(assert.equal(East.distance(paged, changed), ((2 / 6) / 2 + 1) / 30));
        $(assert.equal(East.distance(paged, changed, max), 1.0));
        $(assert.equal(East.distance(paged, changed, l1), 3.0));
    });

    test("An alignment past its budget of 2^20 pairs is taken by position", $ => {
        // 1000 code points against 1000 are aligned: one taken out at the front, one put in at the end
        $(assert.equal(East.distance(East.value("ab").repeat(500n), East.value("ba").repeat(500n)), 0.002));
        // 1200 against 1200 are past the budget, and every position differs
        $(assert.equal(East.distance(East.value("ab").repeat(600n), East.value("ba").repeat(600n)), 1.0));
        $(assert.equal(East.distance(East.value("ab").repeat(600n), East.value("ba").repeat(600n), l1), 1200.0));

        // The same of an array's elements
        const on = $.let(East.Array.generate(1000n, BooleanType, ($, i) => East.equal(i.remainder(2n), 0n)));
        const off = $.let(East.Array.generate(1000n, BooleanType, ($, i) => East.equal(i.remainder(2n), 1n)));
        $(assert.equal(East.distance(on, off), 0.002));
        const longOn = $.let(East.Array.generate(1100n, BooleanType, ($, i) => East.equal(i.remainder(2n), 0n)));
        const longOff = $.let(East.Array.generate(1100n, BooleanType, ($, i) => East.equal(i.remainder(2n), 1n)));
        $(assert.equal(East.distance(longOn, longOff), 1.0));
    });

    test("Alignments inside an alignment share its budget", $ => {
        const ab = $.let(East.value("ab").repeat(300n));
        const ba = $.let(East.value("ba").repeat(300n));
        const cd = $.let(East.value("cd").repeat(300n));
        const dc = $.let(East.value("dc").repeat(300n));
        // Alone, 600 code points against 600 are aligned: two edits
        $(assert.equal(East.distance(ab, ba), 2 / 600));
        // One such pair in an array has the array's whole budget
        $(assert.equal(East.distance(East.value([ab]), [ba]), 2 / 600));
        // In an array of two against two each of the four pairs has a quarter
        // of it, which 600 × 600 is past: each is taken by position, where
        // every code point differs
        $(assert.equal(East.distance(East.value([ab, cd]), [ba, dc]), 1.0));
    });
});
