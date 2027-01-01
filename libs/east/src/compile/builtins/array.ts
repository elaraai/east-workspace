/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { compareFor } from "../../comparison.js";
import { type BuiltinEvaluators, call_function, FROZEN_MESSAGE, iterationLocks, lockForIteration, mergeEntries, unlockForIteration } from "../runtime.js";
import { SortedMap } from "../../containers/sortedmap.js";
import { SortedSet } from "../../containers/sortedset.js";
import { type option, variant } from "../../containers/variant.js";
import { EastError } from "../../error.js";
import { isFrozenValue } from "../../frozen.js";
import type { Location, SourceMap } from "../../location.js";
import type { PlatformFunction } from "../../platform.js";
import { printFor } from "../../serialization/east.js";
import type { EastTypeValue } from "../../type_of_type.js";
import { buildTree, treeOrder, walkTree } from "./tree.js";

/** Where each row comes from in a sort by a key: the rows' places, in the order of their keys. A key is asked once for
 *  each row, in the rows' order, before any two are compared, as east-c asks: it may count, or draw a random number. */
function sortOrder(loc_id: bigint, source_map: SourceMap | null, rows: readonly unknown[], by: (row: unknown) => unknown, K: EastTypeValue): number[] {
  const n = rows.length;
  const keys = new Array<unknown>(n);
  const order = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    keys[i] = call_function(loc_id, source_map, by, rows[i]);
    order[i] = i;
  }
  if (n < 2) return order;
  const compare = compareFor(K);
  return order.sort((a, b) => compare(keys[a], keys[b]));
}

/** The builtins for Arrays. @internal */
export const array_builtins = {
  ArrayGenerate: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (size: bigint, f: (i: bigint) => any) => {
    const result: any[] = [];
    for (let i = 0n; i < size; i += 1n) {
      const v = call_function(loc_id, source_map,f, i);
      result.push(v);
    }
    return result;
  },
  ArrayRange: (_loc_id: bigint, _source_map: SourceMap | null) => (start: bigint, end: bigint, step: bigint) => {
    const result: any[] = [];
    if (step === 0n) {
      return result; // empty array
    } else if (step > 0n) {
      for (let i = start; i < end; i += step) {
        result.push(i);
      }
    } else { // step < 0
      for (let i = start; i > end; i += step) {
        result.push(i);
      }
    }
    return result;
  },
  ArrayLinspace: (_loc_id: bigint, _source_map: SourceMap | null) => (start: number, end: number, size: bigint) => {
    const result: any[] = [];
    if (size <= 0n) {
      return result; // empty array
    } else if (size === 1n) {
      return [start];
    } else {
      const step = (end - start) / Number(size - 1n);
      for (let i = 0n; i < size; i += 1n) {
        result.push(start + Number(i) * step);
      }
    }
    return result;
  },
  ArraySize: (_loc_id: bigint, _source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[]) => BigInt(array.length),
  ArrayHas: (_loc_id: bigint, _source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], key: bigint) => {
    const i = Number(key);
    return i >= 0 && i < array.length;
  },
  ArrayGet: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], key: bigint) => {
    const i = Number(key);
    if (i < 0 || i >= array.length) {
      throw new EastError(`Array index ${key} out of bounds`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    } else {
      return array[i];
    }
  },
  ArrayGetOrDefault: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], key: bigint, defaultFn: (key: bigint) => any) => {
    const i = Number(key);
    if (i < 0 || i >= array.length) {
      return call_function(loc_id, source_map,defaultFn, key);
    } else {
      return array[i];
    }
  },
  ArrayTryGet: (_loc_id: bigint, _source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], key: bigint) => {
    const i = Number(key);
    if (i < 0 || i >= array.length) {
      return variant("none", null);
    } else {
      return variant("some", array[i]);
    }
  },
  ArrayUpdate: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], key: bigint, value: any) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    const i = Number(key);
    if (i < 0 || i >= array.length) {
      throw new EastError(`Array index ${key} out of bounds`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    } else {
      array[i] = value;
      return null;
    }
  },
  ArrayMerge: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], key: bigint, value: any, merger: (existing: any, value: any, key: bigint) => any) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    const i = Number(key);
    if (i < 0 || i >= array.length) {
      throw new EastError(`Array index ${key} out of bounds`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    } else {
      const new_value = call_function(loc_id, source_map,merger, array[i], value, key);
      // The merger may have taken rows out. Just past the end the value is added, and further past it there would be a hole.
      if (i > array.length) {
        throw new EastError(`Array index ${key} out of bounds`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
      }
      array[i] = new_value;
      return null;
    }
  },
  ArrayPushLast: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], value: any) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if ((iterationLocks.get(array) || 0) > 0) {
      throw new EastError("Cannot modify Array during iteration", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    array.push(value);
    return null;
  },
  ArrayPopLast: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[]) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if ((iterationLocks.get(array) || 0) > 0) {
      throw new EastError("Cannot modify Array during iteration", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if (array.length === 0) {
      throw new EastError("Cannot pop from empty Array", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    } else {
      return array.pop();
    }
  },
  ArrayPushFirst: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], value: any) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if ((iterationLocks.get(array) || 0) > 0) {
      throw new EastError("Cannot modify Array during iteration", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    array.unshift(value);
    return null;
  },
  ArrayPopFirst: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[]) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if ((iterationLocks.get(array) || 0) > 0) {
      throw new EastError("Cannot modify Array during iteration", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if (array.length === 0) {
      throw new EastError("Cannot pop from empty Array", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    } else {
      return array.shift();
    }
  },
  ArrayAppend: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], other: any[]) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if ((iterationLocks.get(array) || 0) > 0) {
      throw new EastError("Cannot modify Array during iteration", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    // One at a time: spread, as the arguments of one call, a long one is past
    // what the stack holds. The length is read once, for `other` may be `array`.
    for (let i = 0, n = other.length; i < n; i++) array.push(other[i]);
    return null;
  },
  ArrayPrepend: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], other: any[]) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if ((iterationLocks.get(array) || 0) > 0) {
      throw new EastError("Cannot modify Array during iteration", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    const held = array.slice();
    const n = other.length;
    for (let i = 0; i < n; i++) array[i] = other[i];
    for (let i = 0; i < held.length; i++) array[n + i] = held[i];
    return null;
  },
  ArrayMergeAll: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, _T2: EastTypeValue) => (array: any[], other: any[], merger: (v1: any, v2: any, key: bigint) => any) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    lockForIteration(array);
    lockForIteration(other);
    try {
      for (let i = 0; i < other.length; i++) {
        const key = BigInt(i);
        if (i < array.length) {
          const new_value = call_function(loc_id, source_map,merger, array[i], other[i], key);
          array[i] = new_value;
        } else {
          throw new EastError(`Array index ${key} out of bounds`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
        }
      }
    } finally {
      unlockForIteration(other);
      unlockForIteration(array);
    }
    return null;
  },
  ArrayClear: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[]) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if ((iterationLocks.get(array) || 0) > 0) {
      throw new EastError("Cannot modify Array during iteration", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    array.length = 0;
    return null;
  },
  ArraySortInPlace: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], T: EastTypeValue, T2: EastTypeValue) => (array: any[], by: (a: any) => any) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if ((iterationLocks.get(array) || 0) > 0) {
      throw new EastError("Cannot modify Array during iteration", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    lockForIteration(array);
    try {
      // A single row stands where it is, and its key is not asked, as on east-c.
      if (array.length > 1) {
        const order = sortOrder(loc_id, source_map, array, by, T2);
        const rows = array.slice();
        for (let i = 0; i < rows.length; i++) array[i] = rows[order[i]!];
      }
    } finally {
      unlockForIteration(array);
    }
    return null;
  },
  ArrayReverseInPlace: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[]) => {
    if (isFrozenValue(array)) {
      throw new EastError(FROZEN_MESSAGE, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    if ((iterationLocks.get(array) || 0) > 0) {
      throw new EastError("Cannot modify Array during iteration", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    array.reverse();
    return null;
  },
  ArraySort: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], T: EastTypeValue, T2: EastTypeValue) => (array: any[], by: (a: any) => any) => {
    lockForIteration(array);
    try {
      const rows = [...array];
      const order = sortOrder(loc_id, source_map, rows, by, T2);
      const sorted = new Array<unknown>(rows.length);
      for (let i = 0; i < rows.length; i++) sorted[i] = rows[order[i]!];
      return sorted;
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayReverse: (_loc_id: bigint, _source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[]) => {
    const newArray = [...array];
    newArray.reverse();
    return newArray;
  },
  ArrayIsSorted: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], T: EastTypeValue, T2: EastTypeValue) => {
    const cmp = compareFor(T2);
    return (array: any[], by: (a: any) => any) => {
      if (array.length < 2) return true;

      lockForIteration(array);
      try {
        let projectedPrev = call_function(loc_id, source_map,by, array[0]!);

        for (let i = 1; i < array.length; i++) {
          const projectedCurr = call_function(loc_id, source_map,by, array[i]);

          if (cmp(projectedPrev, projectedCurr) > 0) {
            return false;
          }

          projectedPrev = projectedCurr;
        }
      } finally {
        unlockForIteration(array);
      }
      return true;
    };
  },
  ArrayFindSortedFirst: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], T: EastTypeValue, T2: EastTypeValue) => {
    const cmp = compareFor(T2);
    return (array: any[], key: any, by: (a: any) => any) => {
      let low = 0;
      let high = array.length;

      lockForIteration(array);
      try {
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          const projectedMid = call_function(loc_id, source_map,by, array[mid]!);

          if (cmp(projectedMid, key) < 0) {
            low = mid + 1;
          } else {
            high = mid;
          }
        }
      } finally {
        unlockForIteration(array);
      }

      return BigInt(low);
    };
  },
  ArrayFindSortedLast: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], T: EastTypeValue, T2: EastTypeValue) => {
    const cmp = compareFor(T2);
    return (array: any[], key: any, by: (a: any) => any) => {
      let low = 0;
      let high = array.length;

      lockForIteration(array);
      try {
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          const projectedMid = call_function(loc_id, source_map,by, array[mid]!);

          if (cmp(projectedMid, key) <= 0) {
            low = mid + 1;
          } else {
            high = mid;
          }
        }
      } finally {
        unlockForIteration(array);
      }

      return BigInt(low);
    };
  },
  // Where the rows of a key start and where they end: the two searches beside it, as east-c has it.
  ArrayFindSortedRange: (loc_id: bigint, source_map: SourceMap | null, platformDef: PlatformFunction[], T: EastTypeValue, T2: EastTypeValue): (array: unknown[], key: unknown, by: (row: unknown) => unknown) => { start: bigint, end: bigint } => {
    const first = array_builtins.ArrayFindSortedFirst(loc_id, source_map, platformDef, T, T2);
    const last = array_builtins.ArrayFindSortedLast(loc_id, source_map, platformDef, T, T2);
    return (array, key, by) => ({ start: first(array, key, by), end: last(array, key, by) });
  },
  ArrayFindFirst: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], T: EastTypeValue, T2: EastTypeValue) => {
    const cmp = compareFor(T2);
    return (array: any[], value: any, by: (a: any) => any) => {
      lockForIteration(array);
      try {
        for (let i = 0; i < array.length; i++) {
          const projected = call_function(loc_id, source_map,by, array[i]);
          if (cmp(projected, value) === 0) {
            return variant("some", BigInt(i));
          }
        }
        return variant("none", null);
      } finally {
        unlockForIteration(array);
      }
    };
  },
  ArrayConcat: (_loc_id: bigint, _source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (a1: any[], a2: any[]) => {
    return [...a1, ...a2];
  },
  ArraySlice: (_loc_id: bigint, _source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], start: bigint, end: bigint) => {
    const startNum = Number(start);
    const endNum = Number(end);
    return array.slice(startNum, endNum);
  },
  ArrayGetKeys: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], keys: bigint[], onMissing: (key: bigint) => any) => {
    lockForIteration(keys);
    try {
      return keys.map(k => {
        const i = Number(k);
        if (i < 0 || i >= array.length) {
          return call_function(loc_id, source_map,onMissing, k);
        } else {
          return array[i];
        }
      });
    } finally {
      unlockForIteration(keys);
    }
  },
  ArrayForEach: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, _T2: EastTypeValue) => (array: any[], f: (x: any, i: bigint) => any) => {
    lockForIteration(array);
    try {
      array.forEach((x, i) => {
        return call_function(loc_id, source_map,f, x, BigInt(i));
      });
      return null;
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayCopy: (_loc_id: bigint, _source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[]) => {
    return [...array];
  },
  ArrayMap: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, _T2: EastTypeValue) => (array: any[], f: (x: any, i: bigint) => any) => {
    lockForIteration(array);
    try {
      return array.map((x, i) => {
        return call_function(loc_id, source_map,f, x, BigInt(i));
      });
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayFilter: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, _T2: EastTypeValue) => (array: any[], f: (x: any, i: bigint) => any) => {
    lockForIteration(array);
    try {
      return array.filter((x, i) => {
        return call_function(loc_id, source_map,f, x, BigInt(i));
      });
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayFilterMap: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, _T2: EastTypeValue) => (array: any[], f: (x: any, i: bigint) => any) => {
    lockForIteration(array);
    try {
      const result: any[] = [];
      for (let i = 0; i < array.length; i++) {
        const v: option<any> = call_function(loc_id, source_map,f, array[i], BigInt(i));
        if (v.type === "some") {
          result.push(v.value);
        }
      }
      return result;
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayFirstMap: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, _T2: EastTypeValue) => (array: any[], f: (x: any, i: bigint) => any) => {
    lockForIteration(array);
    try {
      for (let i = 0; i < array.length; i++) {
        const v: option<any> = call_function(loc_id, source_map,f, array[i], BigInt(i));
        if (v.type === "some") {
          return v;
        }
      }
      return variant("none", null);
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayFold: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, _T2: EastTypeValue) => (array: any[], init: any, f: (acc: any, x: any, i: bigint) => any) => {
    lockForIteration(array);
    try {
      return array.reduce((acc, x, i) => {
        return call_function(loc_id, source_map,f, acc, x, BigInt(i));
      }, init);
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayScan: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, _T2: EastTypeValue) => (array: any[], init: any, f: (acc: any, x: any, i: bigint) => any) => {
    lockForIteration(array);
    try {
      const result: any[] = [];
      let acc = init;
      for (let i = 0; i < array.length; i++) {
        acc = call_function(loc_id, source_map,f, acc, array[i], BigInt(i));
        result.push(acc);
      }
      return result;
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayMapReduce: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, _T2: EastTypeValue) => (array: any[], mapFn: (x: any, i: bigint) => any, reduceFn: (x: any, y:any) => any) => {
    if (array.length === 0) {
      throw new EastError("Cannot reduce empty array with no initial value", { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
    }
    lockForIteration(array);
    try {
      let acc = call_function(loc_id, source_map,mapFn, array[0], 0n);
      for (let i = 1; i < array.length; i++) {
        const mapped = call_function(loc_id, source_map,mapFn, array[i], BigInt(i));
        acc = call_function(loc_id, source_map,reduceFn, acc, mapped);
      }
      return acc;
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayStringJoin: (_loc_id: bigint, _source_map: SourceMap | null, _platformDef: PlatformFunction[]) => (x: string[], y:string) => x.join(y),
  ArrayToSet: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, T2: EastTypeValue) => {
    const compare = compareFor(T2);
    return (array: any[], f: (x: any, i: bigint) => any) => {
      lockForIteration(array);
      try {
        const result = new SortedSet([], compare);
        for (let i = 0; i < array.length; i++) {
          const v = call_function(loc_id, source_map,f, array[i], BigInt(i));
          result.add(v);
        }
        return result;
      } finally {
        unlockForIteration(array);
      }
    }
  },
  ArrayToDict: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, K2: EastTypeValue, _T2: EastTypeValue) => {
    const compare = compareFor(K2);
    return (array: any[], keyFn: (v: any, i: bigint) => any, valueFn: (v: any, i: bigint) => any, onConflict: (v1: any, v2: any, k: any) => null) => {
      const result = new SortedMap([], compare);
      lockForIteration(array);
      try {
        for (let i = 0; i < array.length; i++) {
          const v = array[i];
          const k = call_function(loc_id, source_map,keyFn, v, BigInt(i));
          let val = call_function(loc_id, source_map,valueFn, v, BigInt(i));
          const existing = result.get(k);
          if (existing === undefined) {
            result.set(k, val);
          } else {
            val = call_function(loc_id, source_map,onConflict, existing, val, k);
            result.set(k, val);
          }
        }
        return result;
      } finally {
        unlockForIteration(array);
      }
    }
  },
  ArrayFlattenToArray: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => (array: any[], fn: (value: any, i: bigint) => any[]) => {
    lockForIteration(array);
    try {
      return array.flatMap((v, i) => {
        return call_function(loc_id, source_map,fn, v, BigInt(i));
      });
    } finally {
      unlockForIteration(array);
    }
  },
  ArrayFlattenToSet: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, K2: EastTypeValue) => {
    const compare = compareFor(K2);
    return (array: any[], fn: (value: any, i: bigint) => any[]) => {
      const result = new SortedSet([], compare);
      lockForIteration(array);
      try {
        for (let i = 0; i < array.length; i++) {
          const subset = call_function(loc_id, source_map, fn, array[i], BigInt(i));
          for (const k of subset) {
            result.add(k);
          }
        }
        return result;
      } finally {
        unlockForIteration(array);
      }
    }
  },
  ArrayFlattenToDict: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, K2: EastTypeValue, _T2: EastTypeValue) => {
    const compare = compareFor(K2);
    return (array: any[], fn: (value: any, i: bigint) => any[], onConflict: (v1: any, v2: any, k: any) => null) => {
      const result = new SortedMap([], compare);
      lockForIteration(array);
      try {
        for (let i = 0; i < array.length; i++) {
          mergeEntries(loc_id, source_map, result, call_function(loc_id, source_map, fn, array[i], BigInt(i)), onConflict);
        }
        return result;
      } finally {
        unlockForIteration(array);
      }
    }
  },
  ArrayGroupFold: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, K2: EastTypeValue, _V2: EastTypeValue) => {
    const compare = compareFor(K2);
    return (array: any[], keyFn: (v: any, i: bigint) => any, init: (k: any) => any, folder: (acc: any, v: any, i: bigint) => any) => {
      const result = new SortedMap([], compare);
      lockForIteration(array);
      try {
        for (let i = 0; i < array.length; i++) {
          const v = array[i];
          const k = call_function(loc_id, source_map,keyFn, v, BigInt(i));
          let existing = result.get(k);
          if (existing === undefined) {
            existing = call_function(loc_id, source_map,init, k);
          }
          const new_val = call_function(loc_id, source_map,folder, existing, v, BigInt(i));
          result.set(k, new_val);
        }
        return result;
      } finally {
        unlockForIteration(array);
      }
    }
  },
  ArrayToTree: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue, K: EastTypeValue, _N: EastTypeValue) => {
    const compare = compareFor(K);
    const print = printFor(K);
    return (array: any[], keyFn: (x: any, i: bigint) => any, parentFn: (x: any, i: bigint) => option<any>, buildFn: (x: any, i: bigint, children: any[]) => any) => {
      lockForIteration(array);
      try {
        const n = array.length;
        const keys: any[] = [];
        const index = new SortedMap<any, number>([], compare);
        for (let i = 0; i < n; i++) {
          const k = call_function(loc_id, source_map, keyFn, array[i], BigInt(i));
          if (index.has(k)) {
            throw new EastError(`toTree: duplicate key ${print(k)}`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
          }
          index.set(k, i);
          keys.push(k);
        }
        const parents = new Int32Array(n);
        for (let i = 0; i < n; i++) {
          const p: option<any> = call_function(loc_id, source_map, parentFn, array[i], BigInt(i));
          parents[i] = p.type === "some" ? (index.get(p.value) ?? -1) : -1;
        }
        const { order, childCounts, cycle } = treeOrder(parents);
        if (cycle >= 0) {
          throw new EastError(`toTree: cycle through key ${print(keys[cycle])}`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
        }
        return buildTree(order, childCounts, (i, children) => call_function(loc_id, source_map, buildFn, array[i], BigInt(i), children));
      } finally {
        unlockForIteration(array);
      }
    }
  },
  ArrayFlattenTree: (loc_id: bigint, source_map: SourceMap | null, _platformDef: PlatformFunction[], _T: EastTypeValue) => {
    const indexed = (xs: any[]) => xs.map((x, i) => [BigInt(i), x] as const);
    return (array: any[], childrenFn: (x: any, i: bigint) => any[]) => {
      const result: { path: bigint[], node: any }[] = [];
      lockForIteration(array);
      try {
        walkTree<bigint, any>(indexed(array), (x, i) => indexed(call_function(loc_id, source_map, childrenFn, x, i)), (path, node) => { result.push({ path, node }); });
        return result;
      } finally {
        unlockForIteration(array);
      }
    }
  },
} satisfies BuiltinEvaluators;
