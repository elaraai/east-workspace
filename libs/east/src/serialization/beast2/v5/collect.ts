/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A Dict made of entries given in any order, held encoded rather than decoded —
 * what `East.Dict.collect` runs on.
 *
 * The entries go through a {@link Beast2RunSorter}, so each is encoded as it is
 * given, a key given again folds as a run folds it, and what a fold over floats
 * comes to is the same on every runtime. The Dict that comes back is opened
 * lazily on the sorted entries, frozen: a read decodes the segment it lands in,
 * and a walk one segment at a time.
 *
 * Here every run is held in memory. east-c writes a collection that fills more
 * than one to disk, and maps what they merge into.
 */

import type { EastTypeValue } from "../../../type_of_type.js";
import { SortedMap } from "../../../containers/sortedmap.js";
import { compareFor } from "../../../comparison.js";
import { Beast2RunSorter } from "./runs.js";
import { RUN_MERGE_FAN_IN, mergeBeast2For } from "./merge.js";
import { openBeast2LazyFor } from "./lazy.js";

/** A Dict's entries as they are given, and the Dict they make. */
export interface Beast2DictCollector {
  /**
   * Takes one entry.
   *
   * @param key - its key
   * @param value - its value, as it is now: what is done to it after is not seen
   * @throws {unknown} What the merge function throws, as a repeated key folds
   */
  add(key: unknown, value: unknown): void;
  /**
   * Ends the entries.
   *
   * @returns the Dict of them, frozen
   * @throws {unknown} What the merge function throws, as a repeated key folds
   */
  finish(): ReadonlyMap<unknown, unknown>;
}

/** What `write` writes, as one run of bytes. */
function bytesOf(write: (sink: (chunk: Uint8Array) => void) => void): Uint8Array {
  const chunks: Uint8Array[] = [];
  write((chunk) => { chunks.push(chunk); });
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * Starts a Dict of entries given in any order ({@link Beast2DictCollector}).
 *
 * @param type - the Dict's type, whose values hold no function and no Ref
 * @param merge - folds a key given more than once, `merge(key, older, newer)`;
 *   associative, since a key's values fold in groups ({@link Beast2RunSorter})
 * @returns what takes the entries, and gives the Dict
 *
 * @example
 * ```ts
 * const counts = collectBeast2Dict(toEastTypeValue(DictType(StringType, IntegerType)), (_key, a, b) => (a as bigint) + (b as bigint));
 * counts.add("b", 1n);
 * counts.add("a", 2n);
 * counts.add("b", 3n);
 * counts.finish();  // Map { "a" => 2n, "b" => 4n }
 * ```
 */
export function collectBeast2Dict(type: EastTypeValue, merge: (key: unknown, older: unknown, newer: unknown) => unknown): Beast2DictCollector {
  // Held in memory and read once or twice, so its frames are not deflated
  const options = { codec: "none", merge } as const;
  let runs: Uint8Array[] = [];
  const sorter = new Beast2RunSorter(type, () => {
    const chunks: Uint8Array[] = [];
    return {
      write: (chunk) => { chunks.push(chunk); },
      close: () => { runs.push(bytesOf((sink) => { chunks.forEach(sink); })); },
    };
  }, options);
  return {
    add: (key, value) => { sorter.add([key, value] as never); },
    finish: () => {
      sorter.finish();
      if (runs.length === 0) return Object.freeze(new SortedMap([], compareFor((type.value as { key: EastTypeValue }).key)));
      while (runs.length > 1) {
        // In rounds of consecutive groups, one of one passed on as it is, as a runner merges an output's
        const merged: Uint8Array[] = [];
        for (let at = 0; at < runs.length; at += RUN_MERGE_FAN_IN) {
          const group = runs.slice(at, at + RUN_MERGE_FAN_IN);
          merged.push(group.length === 1 ? group[0]! : bytesOf((sink) => { mergeBeast2For(type, options)(group, sink); }));
        }
        runs = merged;
      }
      return openBeast2LazyFor(type, { frozen: true })(runs[0]!) as ReadonlyMap<unknown, unknown>;
    },
  };
}
