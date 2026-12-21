/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, ArrayType, BooleanType, DistanceMeasureType, FloatType, IntegerType, SetType, StringType, StructType, VariantType, SortedSet, variant, example } from "@elaraai/east";

// ---------------------------------------------------------------------------
// East.distance - how far apart two values are, from 0 to 1
// ---------------------------------------------------------------------------

export const distanceNormalized = example({
    keywords: ["distance", "East.distance", "normalized", "difference", "compare", "how different", "struct"],
    description: "How far apart two values of one type are, from 0 to 1, with East.distance",
    fn: East.function([], FloatType, ($) => {
        const Order = StructType({ sku: StringType, quantity: IntegerType, price: FloatType, shipped: BooleanType });
        const before = $.const({ sku: "A-1", quantity: 1n, price: 9.5, shipped: false }, Order);
        const after = $.const({ sku: "A-1", quantity: 2n, price: 9.5, shipped: false }, Order);
        // One field of four differs: |1 - 2| / (1 + 1 + 2) is 0.25, and the mean of the four is 0.0625
        return East.distance(before, after);
    }),
    inputs: [],
    returns: 0.0625,
});

export const distanceSimilarity = example({
    keywords: ["distance", "East.distance", "similarity", "similar", "score", "fuzzy", "match", "normalized"],
    description: "A similarity score from 0 to 1: one less the normalized distance",
    fn: East.function([], FloatType, ($) => {
        const Order = StructType({ sku: StringType, quantity: IntegerType, price: FloatType, shipped: BooleanType });
        const before = $.const({ sku: "A-1", quantity: 1n, price: 9.5, shipped: false }, Order);
        const after = $.const({ sku: "A-1", quantity: 2n, price: 9.5, shipped: false }, Order);
        return East.value(1.0).subtract(East.distance(before, after));
    }),
    inputs: [],
    returns: 0.9375,
});

export const distanceString = example({
    keywords: ["distance", "East.distance", "string", "edit distance", "levenshtein", "typo", "fuzzy", "normalized"],
    description: "The normalized distance of two strings: the fewest edits over the longer's length",
    fn: East.function([], FloatType, ($) => {
        const typed = $.const("flaw", StringType);
        const meant = $.const("lawn", StringType);
        // Two edits (take out the f, put in an n) over four characters
        return East.distance(typed, meant);
    }),
    inputs: [],
    returns: 0.5,
});

export const distanceArray = example({
    keywords: ["distance", "East.distance", "array", "aligned", "inserted", "edit distance", "normalized"],
    description: "An element put in at the front of an array counts once, not once for every element after it",
    fn: East.function([], FloatType, ($) => {
        const before = $.const([1n, 2n, 3n, 4n], ArrayType(IntegerType));
        const after = $.const([0n, 1n, 2n, 3n, 4n], ArrayType(IntegerType));
        // One element put in, over the longer array's five
        return East.distance(before, after);
    }),
    inputs: [],
    returns: 0.2,
});

export const distanceSet = example({
    keywords: ["distance", "East.distance", "set", "jaccard", "overlap", "normalized"],
    description: "The normalized distance of two sets: the keys in one only over the keys in either",
    fn: East.function([], FloatType, ($) => {
        const before = $.const(new SortedSet([1n, 2n, 3n]), SetType(IntegerType));
        const after = $.const(new SortedSet([2n, 3n, 4n]), SetType(IntegerType));
        // 1 and 4 are in one only, of the four keys in either
        return East.distance(before, after);
    }),
    inputs: [],
    returns: 0.5,
});

export const distanceVariant = example({
    keywords: ["distance", "East.distance", "variant", "case", "tag", "normalized"],
    description: "Two variants of different cases are 1 apart, whatever they hold",
    fn: East.function([], FloatType, ($) => {
        const Shape = VariantType({ circle: FloatType, square: FloatType });
        const before = $.const(variant("circle", 2.0), Shape);
        const after = $.const(variant("square", 2.0), Shape);
        return East.distance(before, after);
    }),
    inputs: [],
    returns: 1.0,
});

// ---------------------------------------------------------------------------
// East.distance - the other measures
// ---------------------------------------------------------------------------

export const distanceMax = example({
    keywords: ["distance", "East.distance", "max", "tolerance", "approximately equal", "close", "epsilon", "float"],
    description: "Equal to a tolerance, whatever the values hold: the max measure is the largest difference of any one part",
    fn: East.function([], BooleanType, ($) => {
        const expected = $.const([1.0, 2.0, 3.0], ArrayType(FloatType));
        const computed = $.const([1.0, 2.0, 3.0000000001], ArrayType(FloatType));
        return East.lessEqual(East.distance(expected, computed, variant("max", null)), 1e-9);
    }),
    inputs: [],
    returns: true,
});

export const distanceL1 = example({
    keywords: ["distance", "East.distance", "l1", "manhattan", "sum", "absolute difference"],
    description: "The l1 measure: the sum of the differences, as they are",
    fn: East.function([], FloatType, ($) => {
        const before = $.const([1.5, 2.0, 4.0], ArrayType(FloatType));
        const after = $.const([1.0, 2.0, 6.0], ArrayType(FloatType));
        // 0.5 + 0 + 2
        return East.distance(before, after, variant("l1", null));
    }),
    inputs: [],
    returns: 2.5,
});

export const distanceL2 = example({
    keywords: ["distance", "East.distance", "l2", "euclidean", "root", "squares"],
    description: "The l2 measure: the root of the sum of the differences' squares",
    fn: East.function([], FloatType, ($) => {
        const Point = StructType({ x: FloatType, y: FloatType });
        const from = $.const({ x: 0.0, y: 0.0 }, Point);
        const to = $.const({ x: 3.0, y: 4.0 }, Point);
        return East.distance(from, to, variant("l2", null));
    }),
    inputs: [],
    returns: 5.0,
});

export const distanceMeasureInput = example({
    keywords: ["distance", "East.distance", "DistanceMeasureType", "measure", "parameter", "variant"],
    description: "The measure is a value of DistanceMeasureType: a function can take it as an input",
    fn: East.function([DistanceMeasureType], FloatType, ($, measure) => {
        const before = $.const(10n, IntegerType);
        const after = $.const(4n, IntegerType);
        return East.distance(before, after, measure);
    }),
    inputs: [variant("l1", null)],
    returns: 6.0,
});
