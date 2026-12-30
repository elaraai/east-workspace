/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Patching — a stored Set or Dict and one key's operation after another, in
 * key order, in; the canonical whole of the result out, segment by segment.
 *
 * The result is the collection `applyFor` gives for the stored value and the
 * operations, as the Writer writes that value: the same segments, byte for
 * byte. A patch reaches it without holding the value. An operation lands in
 * the one segment whose fence is the greatest at or below its key, so a
 * segment no operation lands in is carried over by reference and never read;
 * a segment one lands in is read once and walked with its operations in key
 * order, an element no operation names passing on as the bytes it is stored
 * in, with only its key decoded; and what comes out of the walk is re-cut
 * between the segments around it (`recut.ts`), which is what makes the
 * segments the Writer's own.
 *
 * Memory is one segment of the collection, the open segment of the result and
 * what a re-cut holds at a seam, whatever the collection holds and however
 * many operations there are.
 */

import type { EastTypeValue } from "../../../type_of_type.js";
import type { EastType } from "../../../types.js";
import { compareFor } from "../../../comparison.js";
import { printFor } from "../../east.js";
import { SortedMap } from "../../../containers/sortedmap.js";
import { SortedSet } from "../../../containers/sortedset.js";
import { isVariant, none, some, variant, type option } from "../../../containers/variant.js";
import { applyFor } from "../../../patch/apply.js";
import { buildPlatformContext } from "../shared.js";
import { asTypeValue } from "./type-section.js";
import { decodeBeast2FenceFor } from "./boundary.js";
import {
  Beast2SegmentError,
  Recutter,
  elementReaderFor,
  readSegmentContent,
  type Beast2RecutOptions,
  type Beast2RecutSink,
  type Beast2RecutStats,
  type Beast2SegmentRef,
} from "./recut.js";

/**
 * The operations of a patch, in key order: each a key of the collection and
 * what to do at it.
 *
 * @remarks
 * What to do at a key is one of East's own patch operations for the
 * collection: for a `Dict<K, V>` a value of
 * `Variant{delete: V, insert: V, update: PatchType(V)}` (`dictPatchOpsType`),
 * and for a `Set<K>` one of `Variant{delete: Null, insert: Null}`
 * (`setPatchOpsType`) — the entries of the `Dict` a patch of the collection
 * holds, which iterates as these pairs. With a {@link Beast2PatchFold} it is
 * whatever change the fold takes.
 */
export type Beast2PatchOps =
  | Iterable<readonly [key: unknown, op: unknown]>
  | AsyncIterable<readonly [key: unknown, op: unknown]>;

/**
 * A fold: what a Dict holds under a key after a change, given what it held.
 *
 * @param key - the key
 * @param held - the value the collection holds under the key, or `none`
 * @param change - the change, as the operations give it
 * @returns the value the key holds after the change, or `none` to leave the
 *   key absent
 *
 * @remarks
 * A fold stands in place of East's patch operations where a change is not one
 * of them: a total a change adds to, a count a change takes from. Every
 * operation is given to it, and whatever it throws refuses the patch.
 */
export type Beast2PatchFold = (key: unknown, held: option<unknown>, change: unknown) => option<unknown> | Promise<option<unknown>>;

/** Options accepted by {@link patchBeast2For}: those of the re-cut the result
 *  is written through, whose `headerPrefix` is the header the collection's
 *  segments are under, and the fold, where the operations are a fold's. */
export type Beast2PatchOptions = Beast2RecutOptions & {
  /** Folds every operation into the value its key holds, in place of
   *  applying it as one of East's patch operations. A Dict's only. */
  fold?: Beast2PatchFold;
};

/** What a patch came to. */
export type Beast2PatchStats = Beast2RecutStats & {
  /** Segments of the collection an operation landed in: each was read, once.
   *  A re-cut may have read a segment beside one of them too, to decide a
   *  seam; `carried` counts the segments never written again. */
  landed: number;
  /** Operations applied. */
  ops: number;
};

/** A Set's or a Dict's type, its key's, and whether it is a Dict. */
function keyedType(type: EastType | EastTypeValue): { typeValue: EastTypeValue; keyType: EastTypeValue; dict: boolean } {
  const typeValue = asTypeValue(type);
  if (typeValue.type === "Dict") return { typeValue, keyType: typeValue.value.key, dict: true };
  if (typeValue.type === "Set") return { typeValue, keyType: typeValue.value, dict: false };
  throw new TypeError(`beast2 v5: patch addresses Set and Dict values by key, not ${typeValue.type}`);
}

/** Holds a sequence of keys to strictly ascending East order: each call takes
 *  the next key, and throws for one that does not follow the last — a
 *  {@link Beast2SegmentError} for the keys a segment holds (`segment`), which
 *  are then not the segment's its reference describes. */
function ascendingKeys(keyType: EastTypeValue, what: string, segment = false): (key: unknown) => void {
  const compare = compareFor(keyType) as (a: unknown, b: unknown) => number;
  const print = printFor(keyType);
  let last: unknown;
  let has = false;
  return (key) => {
    if (has && compare(last, key) >= 0) {
      const message = `beast2 v5: patch: ${what} must ascend strictly in East order, and ${print(key)} follows ${print(last)}`;
      throw segment ? new Beast2SegmentError(message) : new Error(message);
    }
    last = key;
    has = true;
  };
}

/**
 * Builds what one of East's patch operations does at one key: the value the
 * key holds after it, given what it held.
 *
 * It is `applyFor` of the collection's type, over the collection of that key
 * alone: an operation at a key reads and writes nothing of any other key, so
 * the collection's apply at one key is the operation's whole effect, and a
 * conflict it raises is the one, in the words, that `applyFor` raises for the
 * whole collection.
 *
 * An operation that is none of the collection's — `applyFor` passes over a
 * case it does not know — is refused: nothing here leaves a key as it was for
 * an operation it could not read.
 */
function keyApplierFor(typeValue: EastTypeValue, keyType: EastTypeValue, dict: boolean): (key: unknown, held: option<unknown>, op: unknown) => option<unknown> {
  const apply = applyFor(typeValue) as (base: unknown, patch: unknown) => unknown;
  const compare = compareFor(keyType) as (a: unknown, b: unknown) => number;
  const print = printFor(keyType);
  const cases = dict ? ["delete", "insert", "update"] : ["delete", "insert"];
  const known = (key: unknown, op: unknown): void => {
    if (!isVariant(op) || !cases.includes(op.type)) {
      const noun = dict ? "Dict" : "Set";
      throw new TypeError(`beast2 v5: patch: an operation on a ${noun} is one of ${cases.join(", ")}, and the one at ${print(key)} is none of them`);
    }
  };
  if (dict) {
    return (key, held, op) => {
      known(key, op);
      const base = new SortedMap<unknown, unknown>(held.type === "some" ? [[key, held.value]] : undefined, compare);
      const after = apply(base, variant("patch", new SortedMap<unknown, unknown>([[key, op]], compare))) as SortedMap<unknown, unknown>;
      return after.has(key) ? some(after.get(key)) : none;
    };
  }
  return (key, held, op) => {
    known(key, op);
    const base = new SortedSet<unknown>(held.type === "some" ? [key] : undefined, compare);
    const after = apply(base, variant("patch", new SortedMap<unknown, unknown>([[key, op]], compare))) as SortedSet<unknown>;
    return after.has(key) ? some(null) : none;
  };
}

/** Whether operations arrive asynchronously. */
function isAsyncIterable<V>(values: Iterable<V> | AsyncIterable<V>): values is AsyncIterable<V> {
  return Symbol.asyncIterator in values;
}

/** Whether two byte strings are the same bytes. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Builds the walk of where a patch's operations land: `lander(base)` gives a
 * function that takes the operations' keys one after another, in key order,
 * and answers each with the segment of the collection it lands in.
 *
 * An operation lands in the segment whose fence is the greatest at or below
 * its key, and in the first segment when its key is below every fence. These
 * are the segments {@link patchBeast2For} reads for the operations — found
 * here from the fences and the keys alone, a key at a time, so a caller that
 * takes the operations as they arrive learns of a segment as soon as it holds
 * the first key that lands in it. {@link patchBeast2LandingFor} is this walk
 * over keys given together.
 *
 * @param type - the collection type (Set/Dict)
 * @returns a function taking the collection's segments in order (their
 *   fences) and returning the walk: a function taking the next key and
 *   returning the zero-based position of the segment it lands in, or `null`
 *   for a collection of no segment, where an operation lands in none
 * @throws {TypeError} When `type` is not a Set or Dict type.
 *
 * @remarks
 * The walk throws when a key does not follow the key before it strictly in
 * East order, or a fence it comes to does not follow the fence before it, as
 * the patch does and in its words. It goes forward only, a fence at a time:
 * each fence up to the one after the last key's segment is decoded once, and
 * none past that.
 *
 * @example
 * ```ts
 * const type = DictType(StringType, IntegerType);
 * const manifest = decodeCollectionManifest(bytes);
 * const land = patchBeast2LanderFor(type)(manifest.entries);
 * land("m");  // 3: the segment to place for it
 * land("n");  // 3: the same segment
 * land("t");  // 5
 * ```
 */
export function patchBeast2LanderFor<T extends EastType>(
  type: T | EastTypeValue,
): (base: readonly { readonly fence: Uint8Array }[]) => (key: unknown) => number | null {
  const { keyType } = keyedType(type);
  const compare = compareFor(keyType) as (a: unknown, b: unknown) => number;
  const decodeFence = decodeBeast2FenceFor(keyType);

  return (base) => {
    const nextKey = ascendingKeys(keyType, "its operations' keys");
    const nextFence = ascendingKeys(keyType, "the collection's fences");
    if (base.length > 0) nextFence(decodeFence(base[0]!.fence));
    /** The segment the key given last lands in. */
    let at = 0;
    // The fence of the segment after `at`, decoded once.
    let upper: unknown;
    let hasUpper = false;
    return (key) => {
      nextKey(key);
      if (base.length === 0) return null;
      for (;;) {
        if (!hasUpper && at + 1 < base.length) {
          upper = decodeFence(base[at + 1]!.fence);
          nextFence(upper);
          hasUpper = true;
        }
        if (!hasUpper || compare(key, upper) < 0) return at;
        at++;
        hasUpper = false;
      }
    };
  };
}

/**
 * Builds the reader of where a patch's operations land: `landing(base, keys)`
 * gives the segments of a collection that operations at `keys` land in.
 *
 * It is {@link patchBeast2LanderFor}'s walk over keys given together: the
 * segments {@link patchBeast2For} reads for the operations, found from the
 * fences and the keys alone, so a caller for whom placing a segment costs a
 * round trip asks for them together, before the patch reads any.
 *
 * @param type - the collection type (Set/Dict)
 * @returns a function taking the collection's segments in order (their
 *   fences) and the operations' keys in key order, and returning the
 *   zero-based positions of the segments they land in, ascending, each once
 * @throws {TypeError} When `type` is not a Set or Dict type.
 *
 * @remarks
 * The returned function throws when the keys do not ascend strictly in East
 * order, or the fences do not, as the patch does.
 *
 * @example
 * ```ts
 * const type = DictType(StringType, IntegerType);
 * const manifest = decodeCollectionManifest(bytes);
 * patchBeast2LandingFor(type)(manifest.entries, ["m"]);  // [3]: one segment to place
 * ```
 */
export function patchBeast2LandingFor<T extends EastType>(
  type: T | EastTypeValue,
): (base: readonly { readonly fence: Uint8Array }[], keys: Iterable<unknown>) => number[] {
  const lander = patchBeast2LanderFor(type);

  return (base, keys) => {
    const land = lander(base);
    const landed: number[] = [];
    for (const key of keys) {
      const at = land(key);
      if (at !== null && landed[landed.length - 1] !== at) landed.push(at);
    }
    return landed;
  };
}

/**
 * Builds a patch: `patch(base, ops, sink)` writes the canonical whole of a
 * stored Set or Dict with operations applied to it, segment by segment.
 *
 * The collection is given as its segments, by reference, in order; the
 * operations as keys and what to do at each, in key order. The whole that
 * comes out is the one the Writer writes for the value `applyFor` gives —
 * every segment, byte for byte — so a manifest of what the sink is given
 * names the patched collection exactly as storing its value anew would.
 *
 * @param type - the collection type (Set/Dict)
 * @param options - the re-cut's options for the written segments, its
 *   `headerPrefix` the header the collection's segments are under; and the
 *   fold, for operations that are a fold's changes
 * @returns a function taking the collection's segments, the operations and
 *   the sink the result's segments go to, and resolving to what the patch
 *   came to
 * @throws {TypeError} When `type` is not a Set or Dict type — an Array has no
 *   keys to address — or a fold is given for a Set.
 *
 * @remarks
 * **What it reads.** Each segment an operation lands in — the one whose fence
 * is the greatest at or below the operation's key, the first when the key is
 * below every fence ({@link patchBeast2LanderFor}) — once, in order. And a
 * segment beside one of those, where the cut rule must look inside it to
 * decide a seam, as a re-cut does: the segment before, for its logical size,
 * when the key that follows it is no longer the one that followed it in the
 * collection and its reference gives no `logicalBytes`; and the segments
 * after, until the result starts a segment where the collection starts one.
 * Every other segment goes to the sink's `carried` unread.
 *
 * **Conflicts.** An operation the collection refuses — a `delete` of a key it
 * does not hold, or of another value than the operation expects; an `insert`
 * of a key it holds; an `update` of a key it does not, or whose own patch does
 * not apply — rejects with `applyFor`'s `ConflictError`, in its words. The
 * operations are applied in key order, so the first refused is the one
 * `applyFor` raises for the whole collection. With a fold, whatever the fold
 * throws rejects the patch.
 *
 * **Length.** An operation that leaves an element longer than one may be
 * (`ELEMENT_MAX_BYTES`, in `boundary.ts`) rejects with an `EastError` that
 * names its key. A longer element no operation names passes on as it is stored.
 *
 * **Bad input.** The returned function rejects when the operations' keys do
 * not ascend strictly in East order, or an operation is none of the
 * collection's; when the collection's fences do not ascend; and, with a
 * `Beast2SegmentError`, when a segment it reads is not the one its reference
 * describes: another type, another count, an element that is not the bytes
 * the Writer writes for it, a first key that is not its fence, keys that do
 * not ascend, or a key at or past the next segment's fence. What a
 * reference's `read` raises passes through as it is. It holds no segment to a
 * hash: bytes that still read as the segment a reference describes are taken
 * as that segment, and holding them to the hash they are stored under is the
 * caller's, which knows it. A segment an operation lands in is checked whole
 * as it is read, before any operation is applied to it — every element
 * stepped over as the Writer's bytes, and every key decoded and held to its
 * place — so what an operation is answered, a conflict among them, is never
 * read off a segment that is not the one its reference describes. A value is
 * decoded only for the element an operation names, when the operation is
 * applied. The operations are applied in key order and a segment is read as
 * the first that lands in it is reached, so the patch rejects with whichever
 * comes first in that order: an operation refused, or a segment. A patch that
 * rejects has given its sink part of a whole, which is no collection: the
 * caller discards it.
 *
 * The collection's segments must be the Writer's own, as a re-cut's pieces
 * must (`recutBeast2For`): carried segments are taken to be cut by the current
 * rule.
 *
 * @example
 * ```ts
 * const type = DictType(StringType, IntegerType);
 * const manifest = decodeCollectionManifest(read(path));
 * const base = manifest.entries.map((entry) => ({
 *   count: Number(entry.count),
 *   fence: entry.fence,
 *   read: () => read(`${path}.segments/${entry.hash}.beast2`),
 *   entry,
 * }));
 * const ops = new SortedMap([["m", variant("insert", 7n)]], compareFor(StringType));
 * const entries: CollectionManifestEntry[] = [];
 * await patchBeast2For<typeof type, typeof base[number]>(type)(base, ops, {
 *   // A segment the patch wrote: stored under its hash, and named.
 *   written: (segment) => { entries.push(store(segment)); },
 *   // A segment of the collection as it stands: named again, never read.
 *   carried: (segment) => { entries.push(segment.entry); },
 * });
 * ```
 */
export function patchBeast2For<T extends EastType, R extends Beast2SegmentRef = Beast2SegmentRef>(
  type: T | EastTypeValue,
  options?: Beast2PatchOptions,
): (base: readonly R[], ops: Beast2PatchOps, sink: Beast2RecutSink<R>) => Promise<Beast2PatchStats> {
  const { typeValue, keyType, dict } = keyedType(type);
  const { fold, ...recutOptions } = options ?? {};
  if (fold !== undefined && !dict) {
    throw new TypeError("beast2 v5: patch: a fold gives the value a Dict holds under a key, and a Set holds none");
  }
  const compare = compareFor(keyType) as (a: unknown, b: unknown) => number;
  const print = printFor(keyType);
  const decodeFence = decodeBeast2FenceFor(keyType);
  const read = elementReaderFor(typeValue);
  const platform = buildPlatformContext();
  const applyKey = fold === undefined ? keyApplierFor(typeValue, keyType, dict) : null;

  /** The value a key holds after an operation, given what it held. */
  const after = async (key: unknown, held: option<unknown>, op: unknown): Promise<option<unknown>> => {
    if (applyKey !== null) return applyKey(key, held, op);
    const result = await fold!(key, held, op);
    if (!isVariant(result) || (result.type !== "some" && result.type !== "none")) {
      throw new Error(`beast2 v5: patch: a fold returns an Option of the Dict's value, and for ${print(key)} it returned another value`);
    }
    return result;
  };

  /** A segment of the collection as the re-cut takes it: with the fence of the
   *  segment that followed it, which decides the seam after it unread when the
   *  same key follows it again. */
  type BaseRef = Beast2SegmentRef & { readonly base: R };

  return async (base, ops, sink) => {
    const recut = new Recutter<BaseRef>(typeValue, read, {
      written: (segment) => sink.written(segment),
      carried: (segment) => sink.carried(segment.base),
    }, recutOptions);
    const refOf = (i: number): BaseRef => {
      const ref = base[i]!;
      const next = base[i + 1];
      return {
        count: ref.count,
        fence: ref.fence,
        ...(ref.logicalBytes !== undefined && { logicalBytes: ref.logicalBytes }),
        ...(next !== undefined && { nextFence: next.fence }),
        read: () => ref.read(),
        base: ref,
      };
    };

    const source: Iterator<readonly [unknown, unknown]> | AsyncIterator<readonly [unknown, unknown]> = isAsyncIterable(ops)
      ? ops[Symbol.asyncIterator]()
      : ops[Symbol.iterator]();
    const nextOpKey = ascendingKeys(keyType, "its operations' keys");
    const nextFence = ascendingKeys(keyType, "the collection's fences");
    let applied = 0;
    let landed = 0;

    /** The operation in hand, or `null` once there is none. */
    const next: { op: readonly [unknown, unknown] | null } = { op: null };
    const advance = async (): Promise<void> => {
      const step = await source.next();
      if (step.done === true) {
        next.op = null;
        return;
      }
      nextOpKey(step.value[0]);
      next.op = step.value;
    };
    /** Applies the operation in hand at its key, which holds `held`, gives the
     *  result its element, and takes the next operation. */
    const applyOp = async (held: option<unknown>): Promise<void> => {
      const [key, change] = next.op!;
      const result = await after(key, held, change);
      applied++;
      if (result.type === "some") await recut.element(dict ? [key, result.value] : key);
      await advance();
    };

    try {
      await advance();
      // Whether the segment before this one went to the re-cut as a segment:
      // the collection's writer cut between the two.
      let continues = false;
      let fence: unknown = base.length > 0 ? decodeFence(base[0]!.fence) : undefined;
      if (base.length > 0) nextFence(fence);
      for (let i = 0; i < base.length; i++) {
        const hasUpper = i + 1 < base.length;
        const upper: unknown = hasUpper ? decodeFence(base[i + 1]!.fence) : undefined;
        if (hasUpper) nextFence(upper);
        /** Whether the operation in hand lands in this segment. */
        const lands = (): boolean => next.op !== null && (!hasUpper || compare(next.op[0], upper) < 0);

        if (!lands()) {
          await recut.segment(refOf(i), continues);
          continues = true;
          fence = upper;
          continue;
        }

        landed++;
        continues = false;
        const ref = base[i]!;
        if (!Number.isInteger(ref.count) || ref.count < 1) {
          throw new Beast2SegmentError(`beast2 v5: patch: a segment holds at least one element, and a reference says ${ref.count}`);
        }
        const content = await readSegmentContent(ref, typeValue, read, platform, true, "patch");
        // The segment whole, checked before any operation is applied to it: an
        // operation's answer is never read off a segment that is not the one
        // its reference describes. Every element is stepped over as the
        // Writer's bytes, and every key decoded; no value is.
        const elements = [...content.elements()];
        const keys = elements.map((element) => content.key(element));
        const head = elements[0];
        if (head !== undefined && !sameBytes(head[0].subarray(0, head[1]), ref.fence)) {
          throw new Beast2SegmentError(`beast2 v5: patch: a segment's first key is ${print(keys[0])}, and its reference's fence is ${print(fence)}`);
        }
        const nextElementKey = ascendingKeys(keyType, dict ? "a segment's keys" : "a segment's elements", true);
        let last: unknown = fence;
        for (const key of keys) {
          nextElementKey(key);
          last = key;
        }
        if (hasUpper && compare(last, upper) >= 0) {
          throw new Beast2SegmentError(`beast2 v5: patch: a segment holds ${print(last)}, at or past the next segment's fence ${print(upper)}`);
        }
        for (let e = 0; e < elements.length; e++) {
          const element = elements[e]!;
          const key = keys[e];
          // Operations at keys the collection does not hold, before this one.
          let order = 1;
          while (next.op !== null && (order = compare(next.op[0], key)) < 0) await applyOp(none);
          // The value an operation names is decoded here, and no other.
          if (next.op !== null && order === 0) await applyOp(some(dict ? content.value(element) : null));
          else await recut.encoded(element[0], element[1]);
        }
        // Operations at keys past the segment's last, below the next fence.
        while (lands()) await applyOp(none);
        fence = upper;
      }
      // A collection of no segment holds no key.
      while (next.op !== null) await applyOp(none);
    } finally {
      await source.return?.();
    }

    const stats = await recut.finish();
    return { ...stats, landed, ops: applied };
  };
}
