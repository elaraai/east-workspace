/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { toEastTypeValue, type EastTypeValue } from "./type_of_type.js";
import { NullType, VariantType, type EastType, type ValueTypeOf } from "./types.js";
import { isVariant, variant } from "./containers/variant.js";
import { SortedMap } from "./containers/sortedmap.js";
import { SortedSet } from "./containers/sortedset.js";
import type { ref } from "./containers/ref.js";
import { compareFor } from "./comparison.js";

/**
 * The measure a distance between two East values is taken by.
 *
 * @remarks
 * - `normalized`: from 0 to 1, each part of a value on one scale whatever it
 *   holds, so `1 - distance` is a similarity.
 * - `max`: the largest difference of any one part, from 0 to 2: 1 where two
 *   parts that are not floats differ at all, and a float's difference relative
 *   to the larger of the two (to 1, for floats inside it). A comparison to a
 *   tolerance: `distance <= 1e-9`.
 * - `l1`: the sum of the differences, as they are.
 * - `l2`: the root of the sum of their squares.
 */
export const DistanceMeasureType = VariantType({ normalized: NullType, max: NullType, l1: NullType, l2: NullType });

/** A value of {@link DistanceMeasureType}. */
export type DistanceMeasure = ValueTypeOf<typeof DistanceMeasureType>;

/**
 * The pairs of elements, or of code points, that alignments nested in one
 * another may compare: an alignment of n elements with m compares n × m, and
 * shares what is left of the budget among them.
 *
 * @remarks
 * east-c's `DISTANCE_ALIGN_BUDGET` (`builtins/comparison.c`) is the same
 * number, so the two runtimes align the same arrays and strings.
 * @internal
 */
export const DISTANCE_ALIGN_BUDGET = 2 ** 20;

/** A float past this is scaled before its difference is taken, so that the
 *  difference of two finite floats is finite. */
const HUGE = 1e150;

/**
 * The milliseconds apart at which two dates and times are at half the
 * `normalized` distance: a day.
 *
 * @remarks
 * east-c's `DISTANCE_DAY_MS` (`builtins/comparison.c`) is the same number.
 * @internal
 */
export const DISTANCE_DAY_MS = 86_400_000;

type Measure = DistanceMeasure["type"];

/** What each pair of containers compared so far came to, or {@link WALKING}
 *  while it is being compared. */
type Seen = Map<unknown, Map<unknown, number>>;

/** A pair of containers whose comparison has begun and not ended. */
const WALKING = -1;

/** The distance of two values of one type: `budget` is what alignments in
 *  them may spend. */
type Distance = (x: any, y: any, budget: number, seen: Seen) => number;

/** What a build of a type's distance knows: the distance of each recursive
 *  type it is inside, and whether any of it keeps the pairs it compares. */
interface Build {
  recursive: Map<bigint, Distance>;
  tracks: boolean;
}

/**
 * What a pair of containers came to when it was compared before: its distance,
 * 0 for a pair met inside itself, or `undefined` for one not met, which is
 * marked as being compared.
 */
function met(seen: Seen, x: unknown, y: unknown): number | undefined {
  let row = seen.get(x);
  const known = row?.get(y);
  if (known !== undefined) return known === WALKING ? 0 : known;
  if (row === undefined) {
    row = new Map();
    seen.set(x, row);
  }
  row.set(y, WALKING);
  return undefined;
}

/** Keeps what a pair of containers came to, and returns it. */
function came(seen: Seen, x: unknown, y: unknown, distance: number): number {
  seen.get(x)!.set(y, distance);
  return distance;
}

/** The code points of a string. */
function codePoints(text: string): Uint32Array {
  const points = new Uint32Array(text.length);
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const point = text.codePointAt(i)!;
    points[count++] = point;
    if (point > 0xFFFF) i++;
  }
  return points.subarray(0, count);
}

/**
 * The edits that turn one string into another: code points changed, taken
 * out and put in.
 *
 * @remarks
 * The common start and end are set aside. The middle between them, of n and m
 * code points, is aligned for the fewest edits when n × m is within `budget`;
 * past it the middle is compared by position, a code point against the one
 * as far from the middle's start, the longer one's rest counted whole.
 */
function stringEdits(a: Uint32Array, b: Uint32Array, budget: number): number {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const n = a.length - start - end;
  const m = b.length - start - end;
  if (n === 0 || m === 0) return n + m;

  if (n * m > budget) {
    const shorter = n < m ? n : m;
    let edits = (n < m ? m : n) - shorter;
    for (let k = 0; k < shorter; k++) {
      if (a[start + k] !== b[start + k]) edits++;
    }
    return edits;
  }

  // Rows over the longer middle, columns over the shorter
  const [rows, cols] = n < m ? [b, a] : [a, b];
  const height = n < m ? m : n;
  const width = n < m ? n : m;
  let above = new Uint32Array(width + 1);
  let row = new Uint32Array(width + 1);
  for (let j = 0; j <= width; j++) above[j] = j;
  for (let i = 1; i <= height; i++) {
    row[0] = i;
    const point = rows[start + i - 1];
    for (let j = 1; j <= width; j++) {
      const changed = above[j - 1]! + (point === cols[start + j - 1] ? 0 : 1);
      const out = above[j]! + 1;
      const put = row[j - 1]! + 1;
      row[j] = changed < out ? (changed < put ? changed : put) : (out < put ? out : put);
    }
    [above, row] = [row, above];
  }
  return above[width]!;
}

/** The bytes at which two blobs differ, the longer one's rest counted whole. */
function blobMismatches(x: Uint8Array, y: Uint8Array): number {
  const shorter = x.length < y.length ? x.length : y.length;
  let mismatches = (x.length < y.length ? y.length : x.length) - shorter;
  for (let i = 0; i < shorter; i++) {
    if (x[i] !== y[i]) mismatches++;
  }
  return mismatches;
}

/** The distance of two floats, by a measure. */
function floatDistance(measure: Measure): (x: number, y: number) => number {
  // Two that no difference can be taken of: a NaN and a number, an infinity
  // and anything else
  const apart = measure === "normalized" || measure === "max" ? 1 : Infinity;
  const finite: (x: number, y: number) => number = measure === "normalized"
    ? (x, y) => {
      const ax = Math.abs(x);
      const ay = Math.abs(y);
      const scale = ax > ay ? ax : ay;
      if (scale > HUGE) {
        const xs = x / scale;
        const ys = y / scale;
        return Math.abs(xs - ys) / (1 / scale + (Math.abs(xs) + Math.abs(ys)));
      }
      return Math.abs(x - y) / (1 + (ax + ay));
    }
    : measure === "max"
      ? (x, y) => {
        const ax = Math.abs(x);
        const ay = Math.abs(y);
        const scale = ax > ay ? ax : ay;
        if (scale > HUGE) return Math.abs(x / scale - y / scale);
        return Math.abs(x - y) / (scale > 1 ? scale : 1);
      }
      : (x, y) => Math.abs(x - y);
  return (x, y) => {
    if (Number.isNaN(x)) return Number.isNaN(y) ? 0 : apart;
    if (Number.isNaN(y)) return apart;
    if (x === y) return 0;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return apart;
    return finite(x, y);
  };
}

/** The distance of two integers, by a measure. */
function integerDistance(measure: Measure): (x: bigint, y: bigint) => number {
  if (measure === "max") return (x, y) => x === y ? 0 : 1;
  if (measure === "normalized") {
    return (x, y) => {
      if (x === y) return 0;
      const ax = x < 0n ? -x : x;
      const ay = y < 0n ? -y : y;
      // Each taken whole before it is rounded, so the difference is never
      // more than the sum
      return Number(x > y ? x - y : y - x) / (1 + Number(ax + ay));
    };
  }
  return (x, y) => Number(x > y ? x - y : y - x);
}

/**
 * The distance of two dates and times, by a measure: taken on the
 * milliseconds between them alone.
 *
 * @remarks
 * A date and time is counted from 1970 by convention only, so a distance that
 * weighed the two against that origin, as an integer's does against 0, would
 * put a day in 1970 far further apart than a day in 2026. `normalized` is
 * `gap / (DISTANCE_DAY_MS + gap)`: the same for the same gap wherever in time
 * the two are, half at a day, and under 1 however far apart.
 */
function dateTimeDistance(measure: Measure): (x: Date, y: Date) => number {
  // Two that no gap can be taken of: a date that holds no moment, and one
  // that does
  const apart = measure === "normalized" || measure === "max" ? 1 : Infinity;
  return (x, y) => {
    // Epoch milliseconds: integers a float holds exactly
    const tx = x.valueOf();
    const ty = y.valueOf();
    if (Number.isNaN(tx)) return Number.isNaN(ty) ? 0 : apart;
    if (Number.isNaN(ty)) return apart;
    if (tx === ty) return 0;
    if (measure === "max") return 1;
    const gap = Math.abs(tx - ty);
    return measure === "normalized" ? gap / (DISTANCE_DAY_MS + gap) : gap;
  };
}

/** How a measure adds a part's distance to the total of those before it. */
function addFor(measure: Measure): (total: number, distance: number) => number {
  if (measure === "max") return (total, distance) => distance > total ? distance : total;
  if (measure === "l2") return (total, distance) => total + distance * distance;
  return (total, distance) => total + distance;
}

/**
 * The entries of a set or a dict in East's order of their keys: a `SortedSet`
 * and a `SortedMap` hold it, a `Set` and a `Map` are put in it.
 */
function inOrder<K, V>(
  entries: { entries(): Iterable<[K, V]> },
  compare: (x: K, y: K) => number,
): Iterator<[K, V]> {
  if (entries instanceof SortedSet || entries instanceof SortedMap) return entries.entries()[Symbol.iterator]();
  return [...entries.entries()].sort((p, q) => compare(p[0], q[0]))[Symbol.iterator]();
}

/** Builds the distance of a type by a measure. */
function build(type: EastTypeValue, measure: Measure, ctx: Build): Distance {
  const normalized = measure === "normalized";
  // What two parts that cannot be set against each other come to: two shapes,
  // two lengths where each position is its own
  const apart = normalized || measure === "max" ? 1 : Infinity;
  const add = addFor(measure);
  const root: (total: number) => number = measure === "l2" ? Math.sqrt : (total) => total;

  if (type.type === "Never") {
    return () => { throw new Error(`Attempted to compare values of type .Never`); };
  } else if (type.type === "Null" || type.type === "Function" || type.type === "AsyncFunction") {
    return () => 0;
  } else if (type.type === "Boolean") {
    return (x: boolean, y: boolean) => x === y ? 0 : 1;
  } else if (type.type === "Integer") {
    return integerDistance(measure);
  } else if (type.type === "Float") {
    return floatDistance(measure);
  } else if (type.type === "DateTime") {
    return dateTimeDistance(measure);
  } else if (type.type === "String") {
    if (measure === "max") return (x: string, y: string) => x === y ? 0 : 1;
    return (x: string, y: string, budget) => {
      if (x === y) return 0;
      const a = codePoints(x);
      const b = codePoints(y);
      const edits = stringEdits(a, b, budget);
      if (!normalized) return root(edits);
      return edits / (a.length < b.length ? b.length : a.length);
    };
  } else if (type.type === "Blob") {
    return (x: Uint8Array, y: Uint8Array) => {
      const mismatches = blobMismatches(x, y);
      if (measure === "max") return mismatches === 0 ? 0 : 1;
      if (!normalized) return root(mismatches);
      const longer = x.length < y.length ? y.length : x.length;
      return longer === 0 ? 0 : mismatches / longer;
    };
  } else if (type.type === "Vector") {
    const element = build(type.value, measure, ctx);
    return (x: ArrayLike<unknown>, y: ArrayLike<unknown>, budget, seen) => {
      if (Object.is(x, y)) return 0;
      if (!normalized && x.length !== y.length) return apart;
      const shorter = x.length < y.length ? x.length : y.length;
      let total = 0;
      for (let i = 0; i < shorter; i++) total = add(total, element(x[i], y[i], budget, seen));
      if (!normalized) return root(total);
      const longer = x.length < y.length ? y.length : x.length;
      return longer === 0 ? 0 : (total + (longer - shorter)) / longer;
    };
  } else if (type.type === "Matrix") {
    const element = build(type.value, measure, ctx);
    return (x: { rows: number; cols: number; data: ArrayLike<unknown> }, y: typeof x, budget, seen) => {
      if (Object.is(x, y)) return 0;
      if (x.rows !== y.rows || x.cols !== y.cols) return apart;
      const count = x.data.length;
      let total = 0;
      for (let i = 0; i < count; i++) total = add(total, element(x.data[i], y.data[i], budget, seen));
      if (!normalized) return root(total);
      return count === 0 ? 0 : total / count;
    };
  } else if (type.type === "Ref") {
    ctx.tracks = true;
    let value: Distance;
    const ret: Distance = (x: ref<unknown>, y: ref<unknown>, budget, seen) => {
      if (Object.is(x, y)) return 0;
      const known = met(seen, x, y);
      if (known !== undefined) return known;
      return came(seen, x, y, value(x.value, y.value, budget, seen));
    };
    value = build(type.value, measure, ctx);
    return ret;
  } else if (type.type === "Array") {
    ctx.tracks = true;
    let element: Distance;
    const ret: Distance = normalized
      ? (x: unknown[], y: unknown[], budget, seen) => {
        if (Object.is(x, y)) return 0;
        const known = met(seen, x, y);
        if (known !== undefined) return known;
        const longer = x.length < y.length ? y.length : x.length;
        return came(seen, x, y, longer === 0 ? 0 : arrayEdits(x, y, element, budget, seen) / longer);
      }
      : (x: unknown[], y: unknown[], budget, seen) => {
        if (Object.is(x, y)) return 0;
        const known = met(seen, x, y);
        if (known !== undefined) return known;
        // By position: `max` takes two lengths as a difference, and the sums
        // count each element one has and the other has not as 1
        if (measure === "max" && x.length !== y.length) return came(seen, x, y, 1);
        const shorter = x.length < y.length ? x.length : y.length;
        let total = 0;
        for (let i = 0; i < shorter; i++) total = add(total, element(x[i], y[i], budget, seen));
        if (measure !== "max") total += (x.length < y.length ? y.length : x.length) - shorter;
        return came(seen, x, y, root(total));
      };
    element = build(type.value, measure, ctx);
    return ret;
  } else if (type.type === "Set") {
    // A set's keys hold no container that can hold itself
    const keyCompare = compareFor(type.value);
    const key = build(type.value, measure, ctx);
    return (x: Set<unknown>, y: Set<unknown>, budget, seen) => {
      if (Object.is(x, y)) return 0;
      const xs = inOrder(x, keyCompare);
      const ys = inOrder(y, keyCompare);
      let p = xs.next();
      let q = ys.next();
      if (measure === "max") {
        // The i-th key of the one against the i-th of the other
        if (x.size !== y.size) return 1;
        let total = 0;
        for (; !p.done && !q.done; p = xs.next(), q = ys.next()) {
          total = add(total, key(p.value[0], q.value[0], budget, seen));
        }
        return total;
      }
      let either = 0;
      let both = 0;
      while (!p.done && !q.done) {
        const order = keyCompare(p.value[0], q.value[0]);
        if (order === 0) {
          both++;
          p = xs.next();
          q = ys.next();
        } else if (order < 0) {
          either++;
          p = xs.next();
        } else {
          either++;
          q = ys.next();
        }
      }
      for (; !p.done; p = xs.next()) either++;
      for (; !q.done; q = ys.next()) either++;
      if (!normalized) return root(either);
      return either + both === 0 ? 0 : either / (either + both);
    };
  } else if (type.type === "Dict") {
    ctx.tracks = true;
    const keyCompare = compareFor(type.value.key);
    const key = build(type.value.key, measure, ctx);
    let value: Distance;
    const ret: Distance = (x: Map<unknown, unknown>, y: Map<unknown, unknown>, budget, seen) => {
      if (Object.is(x, y)) return 0;
      const known = met(seen, x, y);
      if (known !== undefined) return known;
      const xs = inOrder(x, keyCompare);
      const ys = inOrder(y, keyCompare);
      let p = xs.next();
      let q = ys.next();
      let total = 0;
      if (measure === "max") {
        // The i-th entry of the one against the i-th of the other
        if (x.size !== y.size) return came(seen, x, y, 1);
        for (; !p.done && !q.done; p = xs.next(), q = ys.next()) {
          total = add(total, key(p.value[0], q.value[0], budget, seen));
          total = add(total, value(p.value[1], q.value[1], budget, seen));
        }
        return came(seen, x, y, total);
      }
      let either = 0;
      let both = 0;
      while (!p.done && !q.done) {
        const order = keyCompare(p.value[0], q.value[0]);
        if (order === 0) {
          both++;
          total = add(total, value(p.value[1], q.value[1], budget, seen));
          p = xs.next();
          q = ys.next();
        } else if (order < 0) {
          either++;
          p = xs.next();
        } else {
          either++;
          q = ys.next();
        }
      }
      for (; !p.done; p = xs.next()) either++;
      for (; !q.done; q = ys.next()) either++;
      if (!normalized) return came(seen, x, y, root(total + either));
      return came(seen, x, y, either + both === 0 ? 0 : (total + either) / (either + both));
    };
    value = build(type.value.value, measure, ctx);
    return ret;
  } else if (type.type === "Struct") {
    const fields: [string, Distance][] = [];
    const ret: Distance = (x: Record<string, unknown>, y: Record<string, unknown>, budget, seen) => {
      if (x === y) return 0;
      let total = 0;
      for (const [name, field] of fields) total = add(total, field(x[name], y[name], budget, seen));
      if (!normalized) return root(total);
      return fields.length === 0 ? 0 : total / fields.length;
    };
    for (const field of type.value) fields.push([field.name, build(field.type, measure, ctx)]);
    return ret;
  } else if (type.type === "Variant") {
    const cases: Record<string, Distance> = {};
    const ret: Distance = (x: variant, y: variant, budget, seen) => {
      if (x === y) return 0;
      if (x.type !== y.type) return 1;
      const within = cases[x.type]!(x.value, y.value, budget, seen);
      // Two of one case are always nearer than two of different cases
      return normalized ? 0.5 * within : within;
    };
    for (const { name, type: caseType } of type.value) cases[name] = build(caseType, measure, ctx);
    return ret;
  } else if (type.type === "Recursive" && (type.value as any).type === "wrapper") {
    let inner: Distance;
    const ret: Distance = (x, y, budget, seen) => inner(x, y, budget, seen);
    ctx.recursive.set((type.value as any).value.id as bigint, ret);
    inner = build((type.value as any).value.inner, measure, ctx);
    return ret;
  } else if (type.type === "Recursive") {
    const ret = ctx.recursive.get((type.value as any).value as bigint);
    if (ret === undefined) {
      throw new Error(`Internal error: Recursive type context not found`);
    }
    return ret;
  } else {
    throw new Error(`Unhandled type ${(type satisfies never as EastTypeValue).type}`);
  }
}

/**
 * The edits that turn one array into another, by the `normalized` measure: an
 * element changed counts its distance from what it became, from 0 to 1, and
 * one taken out or put in counts 1.
 *
 * @remarks
 * The common start and end, of elements at distance 0, are set aside. The
 * middle between them, of n and m elements, is aligned for the least total
 * when n × m is within `budget`, and each of its n × m pairs is then compared
 * with ⌊budget / (n × m)⌋ to spend on what it holds. Past the budget the
 * middle is compared by position, the longer one's rest counted whole.
 */
function arrayEdits(x: unknown[], y: unknown[], element: Distance, budget: number, seen: Seen): number {
  let start = 0;
  while (start < x.length && start < y.length && element(x[start], y[start], budget, seen) === 0) start++;
  let end = 0;
  while (
    end < x.length - start && end < y.length - start
    && element(x[x.length - 1 - end], y[y.length - 1 - end], budget, seen) === 0
  ) end++;
  const n = x.length - start - end;
  const m = y.length - start - end;
  if (n === 0 || m === 0) return n + m;

  if (n * m > budget) {
    const shorter = n < m ? n : m;
    let total = 0;
    for (let k = 0; k < shorter; k++) total += element(x[start + k], y[start + k], budget, seen);
    return total + ((n < m ? m : n) - shorter);
  }

  // Rows over the longer middle, columns over the shorter
  const each = Math.floor(budget / (n * m));
  const flipped = n < m;
  const height = flipped ? m : n;
  const width = flipped ? n : m;
  let above = new Float64Array(width + 1);
  let row = new Float64Array(width + 1);
  for (let j = 0; j <= width; j++) above[j] = j;
  for (let i = 1; i <= height; i++) {
    row[0] = i;
    for (let j = 1; j <= width; j++) {
      const changed = above[j - 1]! + (flipped
        ? element(x[start + j - 1], y[start + i - 1], each, seen)
        : element(x[start + i - 1], y[start + j - 1], each, seen));
      const out = above[j]! + 1;
      const put = row[j - 1]! + 1;
      row[j] = changed < out ? (changed < put ? changed : put) : (out < put ? out : put);
    }
    [above, row] = [row, above];
  }
  return above[width]!;
}

/**
 * Builds the distance between two values of a type: how far apart they are,
 * as a float that is never negative and never NaN.
 *
 * @remarks
 * Two values that `equalFor` finds equal are at distance 0, and so are `0.0`
 * and `-0.0`; the distance from `x` to `y` is the distance from `y` to `x`.
 * Every function is at distance 0 from every other, as `equalFor` has them
 * equal.
 *
 * What a value's parts come to is set by the measure (`normalized` when none
 * is given):
 *
 * | | `normalized` | `max` | `l1` | `l2` |
 * |---|---|---|---|---|
 * | Boolean | 0 or 1 | 0 or 1 | 0 or 1 | 0 or 1 |
 * | Integer | \|x − y\| / (1 + \|x\| + \|y\|) | 0 or 1 | \|x − y\| | \|x − y\| |
 * | Float | \|x − y\| / (1 + \|x\| + \|y\|) | \|x − y\| / max(1, \|x\|, \|y\|) | \|x − y\| | \|x − y\| |
 * | DateTime, g the milliseconds between the two | g / (86,400,000 + g) | 0 or 1 | g | g |
 * | String | edits / the longer's code points | 0 or 1 | edits | √edits |
 * | Blob | bytes that differ / the longer's | 0 or 1 | bytes that differ | √ of them |
 * | Vector | by position, a missing element 1, over the longer's length | the largest, 1 for two lengths | the sum, ∞ for two lengths | √ of the squares, ∞ for two lengths |
 * | Matrix | the mean, 1 for two shapes | the largest, 1 for two shapes | the sum, ∞ for two shapes | √ of the squares, ∞ for two shapes |
 * | Array | edits / the longer's length | by position, 1 for two lengths | by position, a missing element 1 | √ of the squares, a missing element 1 |
 * | Set | keys in one only / keys in either | by position in order, 1 for two sizes | keys in one only | √ of them |
 * | Dict | (keys in one only + the values' distances) / keys in either | by position in order, 1 for two sizes | keys in one only + the values' | √ of keys in one only + the values' squares |
 * | Struct | the mean of its fields' | the largest | the sum | √ of the squares |
 * | Variant | 1 for two cases, else half the case's | 1 for two cases, else the case's | as `max` | as `max` |
 * | Ref | its value's | its value's | its value's | its value's |
 *
 * Two NaNs, and two infinities of one sign, are at distance 0; a NaN and a
 * number, or an infinity and anything else, are 1 apart (`normalized`, `max`)
 * or infinitely (`l1`, `l2`). Two dates and times are measured by the time
 * between them and not by how far each is from 1970, so the same gap is the
 * same distance in any year: by `normalized` a minute is 0.0007, an hour 0.04,
 * a day 0.5, a week 0.875 and a year 0.997. A string's edits are code points
 * changed, taken out and put in, the fewest that turn the one into the other.
 * An array's, by
 * `normalized`, are elements changed, each counting its own distance, and
 * elements taken out and put in, each counting 1, the least total there is: so
 * an element put in at the front of a long array counts once, not once for
 * every element after it. The other measures compare an array by position, as
 * a vector's are.
 *
 * Alignments nested in one another compare at most 2^20 pairs of elements or
 * of code points; one that would take more than its share is compared by
 * position. A pair of arrays, dicts or refs met again counts what it came to
 * the first time, and one met inside itself, a cycle, counts 0. A `Set` or a
 * `Map` that is not sorted is read in East's order of its keys.
 *
 * @param type - the compared type
 * @param measure - the measure, `normalized` when not given
 * @returns the distance
 * @throws When the type is `Never`, as `equalFor` does
 *
 * @example
 * ```ts
 * const Order = StructType({ sku: StringType, quantity: IntegerType, price: FloatType });
 * const distance = distanceFor(ArrayType(Order));
 * const before = [{ sku: "A-1", quantity: 2n, price: 9.5 }, { sku: "B-7", quantity: 1n, price: 40 }];
 * const after = [{ sku: "A-1", quantity: 3n, price: 9.5 }, { sku: "B-7", quantity: 1n, price: 40 }];
 * distance(before, before);   // 0
 * distance(before, after);    // 0.02777…: one field of three, in one order of two, a little apart
 *
 * // Equal to a tolerance, whatever the values hold
 * const near = distanceFor(ArrayType(Order), variant("max", null));
 * near(before, after) <= 1e-9;   // false: a quantity differs
 * ```
 */
export function distanceFor(type: EastTypeValue, measure?: DistanceMeasure): (x: any, y: any) => number
export function distanceFor<T extends EastType>(type: T, measure?: DistanceMeasure): (x: ValueTypeOf<T>, y: ValueTypeOf<T>) => number
export function distanceFor(type: EastTypeValue | EastType, measure: DistanceMeasure = variant("normalized", null)): (x: any, y: any) => number {
  const typeValue = isVariant(type) ? type as EastTypeValue : toEastTypeValue(type);
  const ctx: Build = { recursive: new Map(), tracks: false };
  const distance = build(typeValue, measure.type, ctx);
  const compare = compareFor(typeValue);
  // Never written to: no part of the type keeps the pairs it compares
  const none: Seen = new Map();
  return (x: any, y: any) => {
    // The lesser of the two first, so that the distance from x to y and the
    // one from y to x are one computation
    const order = compare(x, y);
    if (order === 0) return 0;
    const seen: Seen = ctx.tracks ? new Map() : none;
    return order < 0 ? distance(x, y, DISTANCE_ALIGN_BUDGET, seen) : distance(y, x, DISTANCE_ALIGN_BUDGET, seen);
  };
}
