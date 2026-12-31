/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The merge of a merge unit's parts (issue #770), and the one part a set or a
 * dict output is written as, over a {@link UnitIO}.
 *
 * Canonical Set or Dict collections of one type in — sorted, indexed beast2 v5
 * blobs, or manifest directories, as a unit's parts are staged — and one
 * canonical collection out, merged by `mergeBeast2For`: every part is read
 * segment by segment through ranged reads, and the output is written through
 * the canonical element writer, so it is byte-identical to what that writer
 * writes for the merged value. Memory is one decoded segment for each part read
 * at once plus one open output segment, and no more than RUN_MERGE_FAN_IN are:
 * a merge of more is done in rounds (SPEC.md, *Sorted runs and merges*), what
 * each round writes kept beside the output until the next has read it. This
 * module opens and checks the parts, reads the key range and loads the fold,
 * refusing each in the words east-c and east-py use.
 *
 * What a program emits into a set or a dict comes through here too
 * ({@link openUnitPart}): its RunSorter closes a run each time it fills, and
 * the runs are merged into the output's one part by the same rounds, in the
 * process that wrote them.
 *
 * Equal keys across parts fold in part order: with a merge function (Dict
 * parts) `acc = merge(key, acc, value)`; in union mode (Set parts) the first
 * element stands. Without a fold, an equal key is the library's duplicate
 * error. A part whose keys do not ascend, a part whose type is not part 0's,
 * and an Array part are refused.
 *
 * With a key range (a blob of `Struct{from: Option<K>, to: Option<K>}` over
 * the parts' key type) only the keys in `[from, to)` merge: every part is
 * sought to the segment owning `from` through its fences and read up to the
 * first key at or past `to`, so a unit over a range of a large output reads
 * that range's share of each part, plus at most one segment. An absent bound
 * is open; both absent is the whole merge.
 *
 * An output whose type holds functions is written under the source map part
 * 0's header holds: a task's parts are written under its program's, so the
 * closures keep their lines, and the merge writes what one unit writing the
 * whole would have.
 *
 * This is the fan-in of a split task's set and dict parts: e3 runs it as a
 * merge unit on the task's runner, one per key range of a group of parts, and
 * never decodes a part itself. east-c and east-py merge through the same
 * contract, so the three runners write the same bytes.
 */

import { type EastTypeValue, fromEastTypeValue, isDataTypeValue, isTypeValueEqual, toEastTypeValue } from "./type_of_type.js";
import type { SourceMap } from "./location.js";
import { OptionType, StructType } from "./types.js";
import type { option } from "./containers/variant.js";
import type { PlatformFunction } from "./platform.js";
import type { EastIR } from "./eastir.js";
import { printTypeValue } from "./compile/runtime.js";
import {
  Beast2ManifestWriter,
  Beast2RunSorter,
  MAGIC_BYTES_V5,
  RUN_MERGE_FAN_IN,
  decodeBeast2For,
  decodeCollectionManifest,
  mergeBeast2For,
  readBeast2Extents,
  readBeast2ExtentsSync,
  readBeast2HeaderType,
  readBeast2Manifest,
  readBeast2Type,
  type Beast2ManifestSink,
  type Beast2ManifestSource,
  type Beast2MergeOptions,
  type Beast2MergeStats,
  type Beast2SyncRangeReader,
  type CollectionManifest,
} from "./serialization/beast2/index.js";
import { readSourceMapSectionV5 } from "./serialization/beast2/v5/codec.js";
import { readTypeSection } from "./serialization/beast2/v5/type-section.js";
import { BufferReader } from "./serialization/binary-utils.js";
import { type UnitIO, loadUnitProgram, manifestDirectory, manifestSource, outputDirectory, readUnitRange, segmentPath } from "./runner_io.js";

/** A compiled `(K, V, V) -> V` fold of equal keys. */
export type UnitMergeFunction = (key: unknown, acc: unknown, value: unknown) => unknown;

/**
 * Loads a merge function: an IR file holding a `(K, V, V) -> V` East function
 * over the given key and value types, compiled with the unit's platforms.
 * Shared by a run unit's dict output and the merge of parts.
 *
 * @param io - the unit's files
 * @param path - the IR file, in any encoding a unit may name
 * @param keyType - the key type
 * @param valueType - the value type
 * @param platforms - the unit's platform functions
 * @param subject - what the function must match, for the message: `the emit
 *   parameter` or `the inputs`
 * @returns the compiled merge function
 * @throws {Error} When the IR is not a function of that shape, naming the
 *   expected and the actual types.
 */
export function loadUnitMergeFunction(
  io: UnitIO,
  path: string,
  keyType: EastTypeValue,
  valueType: EastTypeValue,
  platforms: PlatformFunction[],
  subject: string,
): UnitMergeFunction {
  const bundle = loadUnitProgram(io, path);
  const fnType = (bundle.ir as { value: { type: EastTypeValue } }).value.type;
  const shape = fnType.type === "Function" ? fnType.value as { inputs: EastTypeValue[]; output: EastTypeValue } : null;
  if (shape === null || shape.inputs.length !== 3 ||
      !isTypeValueEqual(shape.inputs[0]!, keyType) ||
      !isTypeValueEqual(shape.inputs[1]!, valueType) ||
      !isTypeValueEqual(shape.inputs[2]!, valueType) ||
      !isTypeValueEqual(shape.output, valueType)) {
    throw new Error(
      `merge function: expected a function (K, V, V) -> V matching ${subject} ` +
      `(K = ${printTypeValue(keyType)}, V = ${printTypeValue(valueType)}), got ${printTypeValue(fnType)}`,
    );
  }
  return (bundle as EastIR<unknown[], unknown>).compile(platforms) as UnitMergeFunction;
}

/**
 * The source map the header of part `path` holds — a blob's, or a manifest
 * directory's header object's: what a merge of a task's parts writes an
 * output holding functions under, a fold of partials included.
 *
 * @param io - the unit's files
 * @param path - the part's file
 * @returns the map, or `null` when the part holds no v5 collection, its merge
 *   then saying why
 * @internal
 */
export function loadUnitPartSourceMap(io: UnitIO, path: string): SourceMap | null {
  try {
    const reader: Beast2SyncRangeReader = { size: io.size(path), read: (offset, length) => readUnitRange(io, path, offset, length) };
    // A manifest directory's segments share the header object it names.
    const manifest = readBeast2Manifest(reader);
    const head = manifest !== null ? io.read(segmentPath(path, manifest.header)) : readBeast2ExtentsSync(reader).head;
    const header = new BufferReader(head, MAGIC_BYTES_V5.length);
    readTypeSection(header);
    return readSourceMapSectionV5(header);
  } catch {
    return null;
  }
}

/** Options accepted by {@link mergeUnitParts}. */
export interface UnitMergeOptions {
  /** Dict parts: an IR file holding a `(K, V, V) -> V` East function over the
   *  parts' key and value types, compiled with `platforms`. Equal keys fold
   *  with it in part order. */
  merge?: string;
  /** Set parts: the first of equal elements stands. */
  union?: boolean;
  /** A beast2 blob of `Struct{from: Option<K>, to: Option<K>}` over the
   *  parts' key type: only the keys in `[from, to)` merge; an absent bound is
   *  open. */
  range?: string;
  /** The platform functions the merge function compiles with. */
  platforms?: PlatformFunction[];
  /** Whether the unit's host places a manifest part's segments as they are
   *  read: the unit's `fetch`. */
  fetch?: boolean;
  /** The directory what each round writes is kept in, where there are more
   *  parts than are read at once: made then, and removed once the merge is
   *  done. It must hold nothing. */
  runs?: string;
  /** The entries are no table's rows, and may be of any length: a `changes`
   *  output's. */
  anyLength?: boolean;
}

/** One of what a merge reads: a part it was given, or what it, or the sorter
 *  before it, wrote on the way. */
interface MergeInput {
  /** The part's file. */
  readonly path: string;
  readonly source: Beast2SyncRangeReader | Beast2ManifestSource;
  /** Whether the runner wrote it for itself, and removes it once read. */
  readonly own: boolean;
}

/** A run, or what a round merged, written as the manifest directory at `path`
 *  in the runner's own directory: no host places its segments. */
function ownInput(io: UnitIO, path: string): MergeInput {
  return { path, source: manifestSource(io, path, decodeCollectionManifest(io.read(path)), false), own: true };
}

/**
 * Merges sorted collections of one type into one, no more than
 * RUN_MERGE_FAN_IN read at once: with more, in rounds, each round's
 * consecutive inputs in groups of that many and a group of one passed on as it
 * is, so keys fold in the inputs' order whatever the rounds.
 *
 * @param io - the unit's files
 * @param type - the collections' type
 * @param inputs - what is merged, in the order equal keys fold
 * @param output - the sink the merged collection is written through
 * @param options - the fold, the key range and the output's source map
 * @param runs - where a round's output is kept, which is removed, with what it
 *   holds, once the merge is done; a merge of no more inputs than are read at
 *   once needs none
 * @returns the account, over every round: inputs merged, entries written,
 *   keys folded
 * @throws {Error} When there are more inputs than are read at once, and no
 *   directory for the rounds; and what a merge of them throws.
 */
function mergeInRounds(
  io: UnitIO,
  type: EastTypeValue,
  inputs: readonly MergeInput[],
  output: Beast2ManifestSink | ((bytes: Uint8Array) => void),
  options: Beast2MergeOptions,
  runs: string | undefined,
): Beast2MergeStats {
  if (inputs.length > RUN_MERGE_FAN_IN && runs === undefined) {
    throw new Error(`merge: ${inputs.length} inputs merge in rounds of ${RUN_MERGE_FAN_IN}, and there is no directory to keep them in`);
  }
  let left = inputs;
  let folds = 0;
  /** Merges a group, of which the first is `at` among those left. */
  const mergeGroup = (group: readonly MergeInput[], at: number, sink: Beast2ManifestSink | ((bytes: Uint8Array) => void)): number => {
    const stats = mergeBeast2For(type, { ...options, labels: group.map((input) => input.path), first: at })(group.map((input) => input.source), sink);
    folds += stats.folds;
    for (const input of group) {
      if (!input.own) continue;
      io.remove(input.path);
      io.remove(`${input.path}.segments`);
    }
    return stats.entries;
  };
  for (let round = 1; left.length > RUN_MERGE_FAN_IN; round++) {
    const merged: MergeInput[] = [];
    for (let at = 0; at < left.length; at += RUN_MERGE_FAN_IN) {
      const group = left.slice(at, at + RUN_MERGE_FAN_IN);
      if (group.length === 1) {
        merged.push(group[0]!);
        continue;
      }
      const path = `${runs}/${round}-${merged.length}.beast2`;
      mergeGroup(group, at, manifestDirectory(io, path));
      merged.push(ownInput(io, path));
    }
    left = merged;
  }
  const entries = mergeGroup(left, 0, output);
  if (runs !== undefined) io.remove(runs);
  return { inputs: inputs.length, entries, folds };
}

/** Where what a program emits into a set or a dict goes. */
export interface UnitPart {
  /** Takes one element: a Set's, or a Dict's `[key, value]`. */
  add(element: unknown): void;
  /** Writes the part, every element added. */
  finish(): void;
}

/** How a part folds equal keys, what it is written under, and what it takes. */
export interface UnitPartOptions {
  /** A Dict's: equal keys fold with it, in the order they were added. */
  merge?: UnitMergeFunction;
  /** A Set's: equal elements collapse. */
  union?: boolean;
  /** The source map a collection holding functions is written under. */
  sourceMap?: SourceMap | null;
  /** The entries are no table's rows, and may be of any length: a `changes`
   *  output's. */
  anyLength?: boolean;
}

/**
 * Opens the one part a set, a dict or a changes output is written as, the
 * manifest directory `<dir>/0.beast2`: elements go in in any order, and out
 * comes the sorted collection, its equal keys folded — the empty one when none
 * went in.
 *
 * @remarks
 * A RunSorter takes the elements, and what it holds is bounded: it closes a run
 * each time it fills. An output it never fills for is its last run, written
 * where the part goes. Otherwise the runs are written in `<dir>.runs/` and,
 * once every element is in, merged into the part in the order they began
 * (at most RUN_MERGE_FAN_IN read at once), and removed. Elements added in key
 * order are one run however many they are, which is the part: it is moved
 * there, and nothing reads it again.
 *
 * @param io - the unit's files
 * @param dir - the output's directory, which must hold nothing
 * @param type - the collection's type
 * @param options - the fold, the source map, and whether an element may be of
 *   any length
 * @returns the part
 * @throws {Error} When either directory holds anything already; as an element
 *   goes in, or as the part is written, when it cannot be encoded, a key
 *   repeats without a fold, or the fold throws.
 * @throws {EastError} When an element is longer than `ELEMENT_MAX_BYTES`, as it
 *   goes in or as the fold made it, unless the part takes any length. The part
 *   is as it was before an element refused as it went in.
 */
export function openUnitPart(io: UnitIO, dir: string, type: EastTypeValue, options: UnitPartOptions): UnitPart {
  const part = `${outputDirectory(io, dir)}/0.beast2`;
  const runs = `${dir}.runs`;
  const { merge, union, sourceMap, anyLength = false } = options;
  const fold = { ...(merge !== undefined && { merge }), ...(union !== undefined && { union }) };
  const written = { parallel: true, sourceMap: isDataTypeValue(type) ? null : sourceMap ?? null, anyLength };
  const kept: string[] = [];
  const sorter = new Beast2RunSorter(type, (run, last) => {
    if (run === 0 && last) return manifestDirectory(io, part);
    if (run === 0) outputDirectory(io, runs);
    const path = `${runs}/0-${run}.beast2`;
    kept.push(path);
    return manifestDirectory(io, path);
  }, { ...fold, ...written });
  return {
    add: (element) => sorter.add(element as never),
    finish: () => {
      sorter.finish();
      if (sorter.runs === 0) new Beast2ManifestWriter(type, manifestDirectory(io, part), written).finish();
      else if (kept.length === 1) {
        // Its objects first, so the manifest never names one that is not there
        io.move(`${kept[0]}.segments`, `${part}.segments`);
        io.move(kept[0]!, part);
        io.remove(runs);
      } else if (kept.length > 0) mergeInRounds(io, type, kept.map((path) => ownInput(io, path)), manifestDirectory(io, part), { ...fold, ...written }, runs);
    },
  };
}

/** The keys a merge covers: `[from, to)`, a bound `undefined` when open —
 *  East values are never `undefined`. */
interface KeyRange {
  from: unknown;
  to: unknown;
}

/** A part opened and checked: its type, and what the merge reads it through
 *  — ranged reads on its file, or the segments of a manifest directory. */
interface OpenedPart {
  type: EastTypeValue;
  source: Beast2SyncRangeReader | Beast2ManifestSource;
}

/**
 * Opens part `index` at `path` and checks it is a canonical Set or Dict
 * collection of `expected`'s type: a blob, read through ranged reads on its
 * file, or a manifest directory, read through its segment files.
 *
 * @throws {Error} When there is no file at `path`, it is not a blob (too
 *   short, or without the magic — the reader's own words), it cannot be read
 *   as a canonical collection blob or a manifest, or its type is not
 *   `expected`.
 */
function openPart(io: UnitIO, path: string, index: number, expected: EastTypeValue | null, fetch: boolean): OpenedPart {
  let size: number;
  try {
    size = io.size(path);
  } catch {
    throw new Error(`merge: input ${index} (${path}): cannot open the file`);
  }
  const reader: Beast2SyncRangeReader = { size, read: (offset, length) => readUnitRange(io, path, offset, length) };
  let manifest: CollectionManifest | null;
  let type: EastTypeValue;
  let selfContained: boolean;
  try {
    // The header first: a file too short for a blob, or one without the
    // magic, is refused in the reader's words — the sentence east-c and
    // east-py give for the same bytes — before the index is looked for.
    readBeast2HeaderType(reader);
    // A manifest directory is the collection its manifest names, its
    // segments standalone blobs, each self-contained.
    manifest = readBeast2Manifest(reader);
    if (manifest !== null) {
      type = manifest.type;
      selfContained = true;
    } else {
      const extents = readBeast2Extents(reader);
      type = extents.typeValue;
      selfContained = extents.selfContained;
    }
  } catch (err) {
    throw new Error(`merge: input ${index} (${path}): ${(err as Error).message ?? String(err)}`);
  }
  if (expected !== null && !isTypeValueEqual(type, expected)) {
    throw new Error(`merge: input ${index} (${path}) has type ${printTypeValue(type)}, expected ${printTypeValue(expected)} (input 0)`);
  }
  if (type.type !== "Set" && type.type !== "Dict") {
    throw new Error(`merge: inputs must be Set or Dict blobs, got ${type.type}`);
  }
  if (!selfContained) {
    throw new Error(`merge: input ${index} (${path}): the blob is not self-contained`);
  }
  return { type, source: manifest === null ? reader : manifestSource(io, path, manifest, fetch) };
}

/**
 * Reads a range blob: `Struct{from: Option<K>, to: Option<K>}` over the parts'
 * key type, self-describing, checked against that type.
 *
 * @throws {Error} When the file cannot be read or read as a beast2 blob, or
 *   its type is not the bounds struct over the parts' key type.
 */
function readKeyRange(io: UnitIO, path: string, keyType: EastTypeValue): KeyRange {
  let bytes: Uint8Array;
  try {
    bytes = io.read(path);
  } catch {
    throw new Error(`merge: range (${path}): cannot open the file`);
  }
  // The same shape east-c builds (merge.c) and e3-core writes
  // (execution/steps.ts): the bounds struct over the key type.
  const key = fromEastTypeValue(keyType);
  const rangeType = toEastTypeValue(StructType({ from: OptionType(key), to: OptionType(key) }));
  let type: EastTypeValue;
  try {
    type = readBeast2Type(bytes);
  } catch (err) {
    throw new Error(`merge: range (${path}): ${(err as Error).message ?? String(err)}`);
  }
  if (!isTypeValueEqual(type, rangeType)) {
    throw new Error(`merge: range (${path}) has type ${printTypeValue(type)}, expected ${printTypeValue(rangeType)} (bounds over the inputs' key type)`);
  }
  let bounds: { from: option<unknown>; to: option<unknown> };
  try {
    bounds = decodeBeast2For(rangeType)(bytes);
  } catch (err) {
    throw new Error(`merge: range (${path}): ${(err as Error).message ?? String(err)}`);
  }
  return {
    from: bounds.from.type === "some" ? bounds.from.value : undefined,
    to: bounds.to.type === "some" ? bounds.to.value : undefined,
  };
}

/**
 * Merges a merge unit's sorted Set or Dict parts of one type into one
 * canonical collection, in rounds where there are more than RUN_MERGE_FAN_IN.
 *
 * @param io - the unit's files
 * @param parts - the parts, in the order equal keys fold; at least one
 * @param output - the sink a manifest directory is written through, or the
 *   blob's bytes as they are produced
 * @param options - the fold, its platforms, the key range, the unit's `fetch`,
 *   and where the rounds of a merge of many parts are kept
 * @returns the account: parts merged, entries written, keys folded
 * @throws {Error} With the merge's message — a part of another type than part
 *   0's, an Array part, keys that do not ascend, a fold whose signature does
 *   not match the parts, a range blob of another shape than the bounds over
 *   the parts' key type, a file that cannot be read, a shared key without a
 *   fold — leaving the output unfinalised (no terminator or index, or no
 *   manifest). Nothing is written before every part has opened. And when there
 *   are more parts than are read at once and no directory for their rounds.
 */
export function mergeUnitParts(
  io: UnitIO,
  parts: readonly string[],
  output: Beast2ManifestSink | ((bytes: Uint8Array) => void),
  options: UnitMergeOptions = {},
): Beast2MergeStats {
  if (parts.length === 0) throw new Error("merge: at least one input is needed");
  if (options.merge !== undefined && options.union) {
    throw new Error("merge: a merge function and union are two folds — give one");
  }
  const fetch = options.fetch ?? false;
  const first = openPart(io, parts[0]!, 0, null, fetch);
  const type = first.type;
  const dict = type.type === "Dict";
  if (options.merge !== undefined && !dict) throw new Error("merge: a merge function applies to Dict inputs only");
  if (options.union && dict) throw new Error("merge: union applies to Set inputs only");
  const keyType = (dict ? (type.value as { key: EastTypeValue }).key : type.value) as EastTypeValue;
  const merge = options.merge !== undefined
    ? loadUnitMergeFunction(io, options.merge, keyType, (type.value as { value: EastTypeValue }).value, options.platforms ?? [], "the inputs")
    : undefined;
  const range = options.range !== undefined ? readKeyRange(io, options.range, keyType) : { from: undefined, to: undefined };
  const opened = [first];
  for (let i = 1; i < parts.length; i++) opened.push(openPart(io, parts[i]!, i, type, fetch));
  const runs = parts.length > RUN_MERGE_FAN_IN && options.runs !== undefined ? outputDirectory(io, options.runs) : undefined;

  return mergeInRounds(io, type, opened.map((part, i) => ({ path: parts[i]!, source: part.source, own: false })), output, {
    ...(merge !== undefined && { merge }),
    union: options.union ?? false,
    from: range.from,
    to: range.to,
    // Frames deflate on worker threads, where the host has them (#763).
    parallel: true,
    anyLength: options.anyLength ?? false,
    ...(!isDataTypeValue(type) && { sourceMap: loadUnitPartSourceMap(io, parts[0]!) }),
  }, runs);
}
