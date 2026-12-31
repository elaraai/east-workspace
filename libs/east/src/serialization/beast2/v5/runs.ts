/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Sorted runs — a Set's or Dict's elements in any order in, sorted canonical
 * collections out.
 *
 * A producer that cannot hand its keys over in order — a re-key, an index built
 * in another order than its source's — gives them to a
 * {@link Beast2RunSorter}. It holds them encoded, with aliasing scoped to each
 * element as every writer scopes it, and once it holds {@link RUN_MAX_COUNT} of
 * them or {@link RUN_MAX_BYTES} of their bytes it sorts them, folds the keys
 * that repeat, and writes them out as one run: the canonical blob of the run's
 * value, cut by the content-defined rule like every other, or that value as a
 * manifest directory. The runs are merged afterwards (`mergeBeast2For`), a key
 * range at a time if need be, and a key that repeats across runs folds there,
 * in run order. A run whose keys all come after the last of the run before it
 * goes on from where that one ended, the two one run: elements given in key
 * order are one, however many, and no merge reads them again.
 *
 * The caps are platform constants, not settings. Where a run closes decides how
 * a repeated key's values group before they fold, which for a fold over floats
 * decides the output's bytes; and both caps count what every runtime measures
 * alike — elements, and the bytes of their canonical encoding — so every
 * runtime closes a run at the same element.
 *
 * A fold whose values do not grow — a Dict's merge over a bounded value type,
 * a Set's union — folds a key's values as they are added, in a fold table in
 * front of the open run (SPEC.md, *Folding as added*): an output with few keys
 * then sorts a few elements rather than every one. The table's bounds, and when
 * it spills and steps aside, are constants and rules of the format too, as the
 * caps are.
 */

import { type EastTypeValue } from "../../../type_of_type.js";
import type { EastType } from "../../../types.js";
import { printFor } from "../../east.js";
import { compareFor } from "../../../comparison.js";
import { BufferReader, BufferWriter } from "../../binary-utils.js";
import { SourceMap } from "../../../location.js";
import { buildPlatformContext } from "../shared.js";
import { asTypeValue } from "./type-section.js";
import { type V5EncodeContext, buildV5Decoder, buildV5Encoder, createV5EncodeContext } from "./codec.js";
import { ELEMENT_MAX_BYTES, askElement } from "./boundary.js";
import { Beast2ElementWriter, type Beast2ElementOf, type Beast2ElementWriterOptions } from "./stream.js";
import { Beast2ManifestWriter, type Beast2ManifestSink } from "./manifest-writer.js";

/** Elements a run holds before it closes (pairs, for a Dict). */
export const RUN_MAX_COUNT = 131_072;

/** Bytes of canonical element encoding — keys and values both — a run holds
 *  before it closes. */
export const RUN_MAX_BYTES = 64 * 1024 * 1024;

/** Keys a fold table holds before a new one makes it spill. */
export const FOLD_TABLE_MAX_KEYS = 65_536;

/** Bytes of canonical key encoding a fold table holds before a new key makes
 *  it spill: each key's counted once, as it enters. */
export const FOLD_TABLE_MAX_KEY_BYTES = 16 * 1024 * 1024;

/** What a sorter that failed says to whatever is asked of it after. */
const FAILED = "beast2 v5: the sorter failed as it wrote a run or spilled its fold table, and takes nothing more";

/**
 * Whether a value type's encoding is bounded, so a fold over it does not grow:
 * Null, Boolean, Integer, Float, DateTime, and Structs and Variants of those.
 *
 * @param type - the value type
 * @returns whether a fold table may hold its values
 */
function boundedEncoding(type: EastTypeValue): boolean {
  switch (type.type) {
    case "Null":
    case "Boolean":
    case "Integer":
    case "Float":
    case "DateTime":
      return true;
    case "Struct":
    case "Variant":
      return (type.value as { type: EastTypeValue }[]).every((part) => boundedEncoding(part.type));
    default:
      return false;
  }
}

/** A key a fold table holds, with its values' partial folds — a Set's key has
 *  none. */
interface FoldEntry {
  /** The key as it was first added, which the merge function is given. */
  readonly key: unknown;
  /** Its canonical bytes. */
  readonly keyBytes: Uint8Array;
  /** The partial folds, oldest first, and how many values each covers. */
  readonly partials: { value: unknown; covers: number }[];
}

/** A map key for canonical bytes: equal exactly when the bytes are. */
function bytesId(bytes: Uint8Array): string {
  let id = "";
  for (let i = 0; i < bytes.length; i += 4_096) id += String.fromCharCode.apply(null, bytes.subarray(i, i + 4_096) as unknown as number[]);
  return id;
}

/**
 * Folds `count` values pairwise, in order — how a run folds a repeated key's
 * values (SPEC.md, *Sorted runs and merges*). Each value becomes the newest
 * partial fold, and while the newest two partials cover equally many values
 * they fold into one, `merge(older, newer)`; the partials left then fold
 * newest into oldest. Two or three values fold as `acc = merge(acc, value)`;
 * more group as a balanced tree, so a merge that copies its operands copies
 * each value O(log n) times rather than O(n). Every runtime groups them alike,
 * which for a fold over floats decides the bytes.
 */
function foldPairwise<V>(count: number, valueAt: (k: number) => V, merge: (older: V, newer: V) => V): V {
  const partials: { value: V; covers: number }[] = [];
  for (let k = 0; k < count; k++) {
    let value = valueAt(k);
    let covers = 1;
    while (partials.length > 0 && partials[partials.length - 1]!.covers === covers) {
      value = merge(partials.pop()!.value, value);
      covers *= 2;
    }
    partials.push({ value, covers });
  }
  let acc = partials.pop()!.value;
  while (partials.length > 0) acc = merge(partials.pop()!.value, acc);
  return acc;
}

/** Where a {@link Beast2RunSorter} writes one run. */
export interface Beast2RunSink {
  /**
   * Receives the run's bytes, in order.
   *
   * @param bytes - the next bytes of the run's blob
   */
  write(bytes: Uint8Array): void;
  /** Called after the run's last bytes, once the run after it begins or the
   *  sorter finishes: the blob is complete. */
  close(): void;
}

/** Options accepted by {@link Beast2RunSorter}. */
export type Beast2RunSorterOptions = Omit<Beast2ElementWriterOptions, "headerPrefix"> & {
  /**
   * Dict roots: how a key added more than once folds — pairwise, in the order
   * its values were added, `merge(key, older, newer)`: two or three values as
   * `acc = merge(key, acc, value)`, more as a balanced tree, so a merge that
   * copies its operands copies each value O(log n) times. Without it such a
   * key is refused. A key's values fold within each run before the runs merge,
   * and in groups within a run, so the function must be associative.
   */
  merge?: (key: any, acc: any, value: any) => any;
  /** Set roots: an element added more than once is kept once. Without it such
   *  an element is refused. */
  union?: boolean;
};

/**
 * Sorts a Set's or Dict's elements, given in any order, into sorted canonical
 * runs.
 *
 * Each element is encoded as it is added, so what the sorter holds is bounded
 * by bytes rather than by what the elements decode to. When a run closes its
 * elements sort by key, stably — so a key's values stay in the order they were
 * added — and each run is written through {@link Beast2ElementWriter}, as the
 * bytes a writer of the run's value writes, or through
 * {@link Beast2ManifestWriter} as the manifest directory of that value, when
 * the sink a run opens is a {@link Beast2ManifestSink}. Runs are numbered from
 * zero in the order they begin; a key that repeats across runs is the merge's
 * to fold. One whose keys all come after the last of the run before it goes on
 * from where that one ended, so elements given in key order make one run.
 *
 * A run that cannot be written — a key that repeats without a fold, a merge
 * function that throws — and a spill of the fold table that cannot be, leave
 * the sorter failed, as east-c's: what it held is part written, so it takes no
 * more elements, and {@link Beast2RunSorter.finish | finish} throws.
 *
 * @example
 * ```ts
 * const type = DictType(StringType, IntegerType);
 * const runs: Uint8Array[][] = [];
 * const sorter = new Beast2RunSorter(type, () => {
 *   const chunks: Uint8Array[] = [];
 *   runs.push(chunks);
 *   return { write: (bytes) => chunks.push(bytes), close: () => {} };
 * }, { merge: (_key, acc, value) => acc + value });
 * sorter.add(["b", 1n]);
 * sorter.add(["a", 2n]);
 * sorter.add(["b", 3n]);
 * sorter.finish();
 * decodeBeast2For(type)(Buffer.concat(runs[0]!));  // Map { "a" => 2n, "b" => 4n }
 * ```
 */
export class Beast2RunSorter<T extends EastType = EastType> {
  private readonly typeValue: EastTypeValue;
  private readonly kind: "Set" | "Dict";
  private readonly openRun: (run: number, last: boolean) => Beast2RunSink | Beast2ManifestSink;
  private readonly writerOptions: Beast2ElementWriterOptions;
  /** The longest an element may be, as {@link Beast2ElementWriter} holds it. */
  private readonly longest: number;
  private readonly merge: ((key: any, acc: any, value: any) => any) | null;
  private readonly union: boolean;
  private readonly cmp: (a: unknown, b: unknown) => number;
  private readonly printKey: (key: unknown) => string;
  private readonly ctx: V5EncodeContext;
  /** Encodes one element at the end of the writer and returns the length of
   *  its key: a Set element's whole length, a Dict pair's key. */
  private readonly encodeElement: (element: unknown, writer: BufferWriter) => number;
  private readonly encodeValue: ((value: unknown, writer: BufferWriter, ctx: V5EncodeContext) => void) | null;
  private readonly decodeValue: ((bytes: Uint8Array) => unknown) | null;
  /** The open run's elements, back to back. */
  private readonly buffer = new BufferWriter();
  /** A folded element, while it is assembled. */
  private readonly folded = new BufferWriter();
  /** An element the fold table takes, while it is weighed. */
  private readonly scratch = new BufferWriter();
  /** An entry the fold table spills, while it is assembled. */
  private readonly spilling = new BufferWriter();
  /** The fold table: its entries by their keys' canonical bytes, in the order
   *  the keys entered it; `null` for a fold it does not take, and once it has
   *  stepped aside. */
  private table: Map<string, FoldEntry> | null;
  /** The canonical key bytes the table holds. */
  private tableKeyBytes = 0;
  /** The elements the table has absorbed, which its first spill weighs. */
  private absorbed = 0;
  /** Whether the table has spilled. */
  private spilled = false;
  private starts: number[] = [];
  private keyLengths: number[] = [];
  private keys: unknown[] = [];
  /** Whether an element of the open run came before the one added ahead of it. */
  private unsorted = false;
  /** The run last written to, which the open run may go on with: what writes it,
   *  what ends it, and its greatest key. */
  private writing: { writer: Beast2ManifestWriter<T> | Beast2ElementWriter<T>; end: () => void; last: unknown } | null = null;
  private begun = 0;
  private finished = false;
  /** Whether writing a run, or spilling the fold table, threw. */
  private failed = false;

  /**
   * @param type - the collection type the runs hold (Set or Dict)
   * @param openRun - opens the sink for run `run`: a blob's bytes, or a
   *   manifest directory's objects and manifest. `last` says no run follows it:
   *   {@link finish} begins it with what was left open. A run that reaches a
   *   cap is never said to be the last, though none may follow
   * @param options - the fold, and the runs' codec, source map and parallel
   *   framing
   * @throws {TypeError} When `type` is not a Set or Dict type, or the fold does
   *   not fit it: a merge function folds a Dict, union a Set.
   */
  constructor(type: T | EastTypeValue, openRun: (run: number, last: boolean) => Beast2RunSink | Beast2ManifestSink, options?: Beast2RunSorterOptions) {
    const typeValue = asTypeValue(type);
    if (typeValue.type !== "Set" && typeValue.type !== "Dict") {
      throw new TypeError(`beast2 v5: sorted runs hold Set or Dict values, not ${typeValue.type} — an Array keeps the order it is written in`);
    }
    const { merge, union, ...writerOptions } = options ?? {};
    if (merge !== undefined && typeValue.type !== "Dict") {
      throw new TypeError(`beast2 v5: a merge function folds a Dict's values; a Set's equal elements collapse under union`);
    }
    if (union && typeValue.type !== "Set") {
      throw new TypeError(`beast2 v5: union collapses a Set's equal elements; a Dict's values fold with a merge function`);
    }
    this.typeValue = typeValue;
    this.kind = typeValue.type;
    this.openRun = openRun;
    this.writerOptions = writerOptions;
    this.longest = writerOptions.anyLength ? Infinity : ELEMENT_MAX_BYTES;
    this.merge = merge ?? null;
    this.union = union ?? false;
    this.ctx = createV5EncodeContext(writerOptions.sourceMap ?? null, true);
    this.ctx.containerCount = 1;

    const typeCtx = new Map<bigint, any>();
    if (typeValue.type === "Dict") {
      const dict = (typeValue as { value: { key: EastTypeValue; value: EastTypeValue } }).value;
      const key = buildV5Encoder(dict.key, typeCtx);
      const value = buildV5Encoder(dict.value, typeCtx);
      this.encodeElement = (element, writer) => {
        const start = writer.size;
        key((element as [unknown, unknown])[0], writer, this.ctx);
        const keyLength = writer.size - start;
        value((element as [unknown, unknown])[1], writer, this.ctx);
        return keyLength;
      };
      this.encodeValue = value;
      // A value folds decoded under the runs' map, which its bytes were
      // written against, so a closure in it names the lines it was written at
      // — and is written again as it was.
      const decode = buildV5Decoder(dict.value);
      const sourceMap = writerOptions.sourceMap ?? new SourceMap();
      this.decodeValue = merge === undefined ? null : (bytes) => {
        const reader = new BufferReader(bytes, 0);
        const decoded = decode(reader, { containers: [], sourceMap, frozen: false, ...buildPlatformContext() });
        if (reader.offset !== bytes.length) throw new Error(`beast2 v5: ${bytes.length - reader.offset} bytes after the encoded value`);
        return decoded;
      };
      this.cmp = compareFor(dict.key) as (a: unknown, b: unknown) => number;
      this.printKey = printFor(dict.key);
      this.table = merge !== undefined && boundedEncoding(dict.value) ? new Map() : null;
    } else {
      const elementType = (typeValue as { value: EastTypeValue }).value;
      const elem = buildV5Encoder(elementType, typeCtx);
      this.encodeElement = (element, writer) => {
        const start = writer.size;
        elem(element, writer, this.ctx);
        return writer.size - start;
      };
      this.encodeValue = null;
      this.decodeValue = null;
      this.cmp = compareFor(elementType) as (a: unknown, b: unknown) => number;
      this.printKey = printFor(elementType);
      this.table = union === true ? new Map() : null;
    }
  }

  /** Runs begun so far. What is held for the open run begins none until a cap or
   *  {@link finish} writes it. */
  get runs(): number {
    return this.begun;
  }

  /**
   * Encodes one element and adds it to the open run, which is written out once
   * it reaches {@link RUN_MAX_COUNT} elements or {@link RUN_MAX_BYTES} — or,
   * for a fold the fold table takes, folds it into the table, which spills
   * into the open run once a new key would take it past
   * {@link FOLD_TABLE_MAX_KEYS} keys or {@link FOLD_TABLE_MAX_KEY_BYTES}.
   *
   * @param element - a Set element, or a Dict's `[key, value]` pair
   * @throws {Error} When called after {@link finish}; when the element cannot
   *   be encoded, or the merge function throws as the table folds, either of
   *   which leaves the sorter as it was; as the run it closes is written, when
   *   a key repeats without a fold or the merge function throws, and as the
   *   table spills, when the merge function throws, each of which leaves the
   *   sorter failed; and once it has failed.
   * @throws {EastError} When the element is longer than one may be
   *   (`ELEMENT_MAX_BYTES`, in `boundary.ts`), which leaves the sorter as it
   *   was; and as a run is written, when a merge made an entry so, which leaves
   *   it failed.
   */
  add(element: Beast2ElementOf<T>): void {
    if (this.failed) throw new Error(FAILED);
    if (this.finished) throw new Error("add() after finish()");
    if (this.table !== null) {
      this.addToTable(element);
      return;
    }
    const start = this.buffer.size;
    // Aliasing is scoped to the element, so its bytes depend on it alone and
    // it can be written into whichever run it lands in by byte copy.
    this.ctx.containerIndex.clear();
    this.ctx.segmentBaseDef = this.ctx.containerCount;
    let keyLength: number;
    try {
      keyLength = this.encodeElement(element, this.buffer);
      if (this.buffer.size - start > this.longest) askElement(this.typeValue, this.buffer.toUint8Array().subarray(start), keyLength);
    } catch (err) {
      const kept = this.buffer.toUint8Array().slice(0, start);
      this.buffer.pop();
      this.buffer.writeBytes(kept);
      throw err;
    }
    this.take(start, keyLength, this.kind === "Dict" ? (element as [unknown, unknown])[0] : element);
  }

  /** Takes the element whose bytes end the buffer, from `start` on, into the
   *  open run, which is written out once it reaches either cap. */
  private take(start: number, keyLength: number, key: unknown): void {
    const { keys } = this;
    if (!this.unsorted && keys.length > 0) this.unsorted = this.cmp(keys[keys.length - 1], key) > 0;
    this.starts.push(start);
    this.keyLengths.push(keyLength);
    keys.push(key);
    if (keys.length >= RUN_MAX_COUNT || this.buffer.size >= RUN_MAX_BYTES) this.writeRun();
  }

  /**
   * Spills the fold table, and writes the open run, if it holds anything.
   * Idempotent, once it has succeeded.
   *
   * @throws {Error} When a key of the open run repeats without a fold, or the
   *   merge function throws, which leaves the sorter failed; and once it has
   *   failed.
   */
  finish(): void {
    if (this.failed) throw new Error(FAILED);
    if (this.finished) return;
    this.finished = true;
    if (this.table !== null && this.table.size > 0) this.spill();
    this.writeRun(true);
  }

  /**
   * The fold table's state: whether it takes the elements added, and the keys
   * and canonical key bytes it holds.
   *
   * @returns The state; a table that stepped aside, or that this fold never
   *   had, is off and holds nothing
   * @internal
   */
  foldTableState(): { on: boolean; keys: number; keyBytes: number } {
    return this.table === null
      ? { on: false, keys: 0, keyBytes: 0 }
      : { on: true, keys: this.table.size, keyBytes: this.tableKeyBytes };
  }

  /** Folds one element into the fold table — first spilling it when the
   *  element's key is new and would take it past a bound — or, once the table
   *  has stepped aside, adds it to the open run. An element that fails to
   *  encode or is longer than one may be, or whose fold throws, leaves the
   *  sorter as it was. */
  private addToTable(element: unknown): void {
    const scratch = this.scratch;
    scratch.pop();
    this.ctx.containerIndex.clear();
    this.ctx.segmentBaseDef = this.ctx.containerCount;
    let keyLength: number;
    try {
      keyLength = this.encodeElement(element, scratch);
      if (scratch.size > this.longest) askElement(this.typeValue, scratch.toUint8Array(), keyLength);
    } catch (err) {
      scratch.pop();
      throw err;
    }
    const bytes = scratch.toUint8Array();
    const key = this.kind === "Dict" ? (element as [unknown, unknown])[0] : element;
    const id = bytesId(bytes.subarray(0, keyLength));
    const entry = this.table!.get(id);
    if (entry === undefined) {
      // A table holding no key never spills: a key whose bytes alone pass the
      // bound enters it.
      const size = this.table!.size;
      if (size >= FOLD_TABLE_MAX_KEYS || (size > 0 && this.tableKeyBytes + keyLength > FOLD_TABLE_MAX_KEY_BYTES)) {
        this.spill();
        if (this.table === null) {
          this.addEncoded(bytes, keyLength, key);
          return;
        }
      }
      const partials = this.kind === "Dict" ? [{ value: this.decodeValue!(bytes.subarray(keyLength)), covers: 1 }] : [];
      this.table!.set(id, { key, keyBytes: bytes.slice(0, keyLength), partials });
      this.tableKeyBytes += keyLength;
      this.absorbed++;
      return;
    }
    if (this.kind === "Dict") {
      // Folded decoded, as a run folds a key's values: pairwise, in the order
      // they were added. The partials change only once every fold has
      // returned, so a merge that throws leaves them as they were.
      const merge = this.merge!;
      const partials = entry.partials;
      let value = this.decodeValue!(bytes.subarray(keyLength));
      let covers = 1;
      let top = partials.length;
      while (top > 0 && partials[top - 1]!.covers === covers) {
        value = merge(entry.key, partials[top - 1]!.value, value);
        covers *= 2;
        top--;
      }
      partials.length = top;
      partials.push({ value, covers });
    }
    this.absorbed++;
  }

  /** Spills the fold table into the open run, each entry in the order its key
   *  entered, its partials folded newest into oldest; at the first spill, a
   *  table that absorbed fewer than two elements a key steps aside. A merge
   *  that throws, or a run the spill closes that cannot be written, leaves the
   *  sorter failed: the entries before it are in the open run, and the table
   *  still holds them. */
  private spill(): void {
    try {
      const table = this.table!;
      const stepAside = !this.spilled && this.absorbed < 2 * table.size;
      this.spilled = true;
      for (const entry of table.values()) {
        const out = this.spilling;
        out.pop();
        out.writeBytes(entry.keyBytes);
        if (this.kind === "Dict") {
          const merge = this.merge!;
          const partials = entry.partials;
          let acc = partials.pop()!.value;
          while (partials.length > 0) acc = merge(entry.key, partials.pop()!.value, acc);
          this.ctx.containerIndex.clear();
          this.ctx.segmentBaseDef = this.ctx.containerCount;
          this.encodeValue!(acc, out, this.ctx);
        }
        this.addEncoded(out.toUint8Array(), entry.keyBytes.length, entry.key);
      }
      table.clear();
      this.tableKeyBytes = 0;
      if (stepAside) this.table = null;
    } catch (err) {
      this.failed = true;
      throw err;
    }
  }

  /** Adds an element, already in its canonical bytes, to the open run. */
  private addEncoded(bytes: Uint8Array, keyLength: number, key: unknown): void {
    const start = this.buffer.size;
    this.buffer.writeBytes(bytes);
    this.take(start, keyLength, key);
  }

  /** Writes the open run, if it holds anything, and where {@link finish} closes
   *  it, the `last`, ends the run it was written to. A failure leaves that run
   *  incomplete — a blob sink without its `close`, a manifest directory without
   *  its manifest — and the sorter failed. */
  private writeRun(last = false): void {
    try {
      if (this.keys.length > 0) this.writeOpenRun(last);
      if (last) this.endRun();
    } catch (err) {
      this.failed = true;
      throw err;
    }
  }

  /** Ends the run being written, if there is one: what it holds is then all it
   *  will. */
  private endRun(): void {
    this.writing?.end();
    this.writing = null;
  }

  /** The run the open run's elements are written to, whose least key is `first`
   *  and greatest `greatest`: the run last written to, where they all come after
   *  what it holds, else one after it. The two share no key, so nothing folds
   *  otherwise than it would across them. */
  private runFor(first: unknown, greatest: unknown, last: boolean): Beast2ManifestWriter<T> | Beast2ElementWriter<T> {
    if (this.writing !== null && this.cmp(this.writing.last, first) < 0) {
      this.writing.last = greatest;
      return this.writing.writer;
    }
    this.endRun();
    const sink = this.openRun(this.begun++, last);
    if ("manifest" in sink) {
      const writer = new Beast2ManifestWriter<T>(this.typeValue, sink, this.writerOptions);
      this.writing = { writer, end: () => { writer.finish(); }, last: greatest };
      return writer;
    }
    const writer = new Beast2ElementWriter<T>(this.typeValue, (chunk) => sink.write(chunk), this.writerOptions);
    this.writing = { writer, end: () => { writer.finish(); sink.close(); }, last: greatest };
    return writer;
  }

  /** Sorts the open run, folds its repeated keys, and writes it, `last` where
   *  {@link finish} closes it: to the run before it, or to one of its own. */
  private writeOpenRun(last: boolean): void {
    const n = this.keys.length;
    const bytes = this.buffer.toUint8Array();
    const { starts, keyLengths, keys } = this;
    const end = (e: number): number => (e + 1 < n ? starts[e + 1]! : bytes.length);
    // Stable by construction: equal keys order by when they were added, which
    // is the order their values fold in.
    const order = Array.from({ length: n }, (_, i) => i);
    if (this.unsorted) order.sort((a, b) => this.cmp(keys[a], keys[b]) || a - b);

    const writer = this.runFor(keys[order[0]!], keys[order[n - 1]!], last);
    for (let i = 0; i < n;) {
      const first = order[i]!;
      let j = i + 1;
      while (j < n && this.cmp(keys[first], keys[order[j]!]) === 0) j++;
      if (j - i > 1 && this.merge === null && !this.union) {
        const noun = this.kind === "Dict" ? "Dict" : "Set";
        const part = this.kind === "Dict" ? "key" : "element";
        throw new Error(`beast2 v5: duplicate ${noun} ${part} emitted: ${this.printKey(keys[first])} — ${noun} ${part}s must be unique`);
      }
      if (j - i === 1 || this.merge === null) {
        writer.addEncoded(bytes.subarray(starts[first]!, end(first)), keyLengths[first]!);
      } else {
        const keyLength = keyLengths[first]!;
        const merge = this.merge;
        const acc = foldPairwise(j - i, (k) => {
          const e = order[i + k]!;
          return this.decodeValue!(bytes.subarray(starts[e]! + keyLengths[e]!, end(e)));
        }, (older, newer) => merge(keys[first], older, newer));
        this.folded.writeBytes(bytes.subarray(starts[first]!, starts[first]! + keyLength));
        this.ctx.containerIndex.clear();
        this.ctx.segmentBaseDef = this.ctx.containerCount;
        this.encodeValue!(acc, this.folded, this.ctx);
        writer.addEncoded(this.folded.toUint8Array(), keyLength);
        this.folded.pop();
      }
      i = j;
    }
    this.buffer.pop();
    this.starts = [];
    this.keyLengths = [];
    this.keys = [];
    this.unsorted = false;
  }
}
