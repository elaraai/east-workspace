/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A patch unit's work: {@link patchUnitJobs}, which applies each job's
 * operations to its stored Set or Dict through a {@link UnitIO}.
 *
 * A job names a collection by its manifest, and the operations as a Dict over
 * the collection's keys. Its result is the collection `applyFor` gives for
 * the two, as the Writer writes it (`patchBeast2For`): the segments its
 * operations land in are read, and a segment beside one of those where the cut
 * rule must look inside it; every other segment is carried into the result by
 * its manifest entry and never read, so its file need not be there. The output
 * is sparse: the result's manifest, and beside it only the segments of the
 * result the base does not hold — one that comes out as a segment the base's
 * manifest names is the base's, and is not written again.
 *
 * A job does its work in one order, which every runner keeps, so that a unit
 * given bad input ends the same way whichever runs it:
 *
 * 1. its base's manifest is read and held to the Writer's cut rule and header,
 *    its entries to names that are hashes and to fences in key order;
 * 2. its fold, where it names one, is loaded and held to the base's types;
 * 3. its ops' type is read from their header, before any of their values, and
 *    held to the type a patch of the base holds, or the type its fold takes;
 * 4. its ops' keys are read whole, in order, which finds the segments they
 *    land in — and, where the unit's host places segments as they are read,
 *    asks for all of them before waiting for any;
 * 5. the ops are applied in key order, each segment read as the first op that
 *    lands in it is reached, and checked then — against the hash it is named
 *    for, and whole against the collection it is a segment of — before any op
 *    is applied to it. So a job that holds both a refused op and a segment
 *    that is not the one its manifest names ends with whichever comes first
 *    in key order, and a conflict is never read off such a segment. (A
 *    segment read only to decide a seam is checked as the re-cut reaches it:
 *    where a job holds a refused op as well, which of the two it ends with is
 *    not fixed.)
 *
 * What a job refuses is in words every runner uses, each after `patch: job N:`
 * — its place in the unit's jobs. An operation the collection disagrees with
 * is a conflict, not a failure ({@link UnitPatchConflictError}).
 */

import { type EastTypeValue, canonicalTypeValue, fromEastTypeValue, toEastTypeValue } from "./type_of_type.js";
import { DictType, OptionType, type EastType } from "./types.js";
import { variant, type option } from "./containers/variant.js";
import { compareFor, isTypeValueStructurallyEqual } from "./comparison.js";
import { EastError } from "./error.js";
import type { Location } from "./location.js";
import type { IR } from "./ir.js";
import type { EastIR } from "./eastir.js";
import { walkIR } from "./walker.js";
import { printTypeValue } from "./compile/runtime.js";
import { ConflictError } from "./patch/types.js";
import { dictPatchOpsType, setPatchOpsType } from "./patch/type_of_patch.js";
import {
  Beast2ElementWriter,
  Beast2SegmentError,
  COLLECTION_MANIFEST_KIND,
  decodeBeast2FenceFor,
  encodeCollectionManifest,
  patchBeast2For,
  patchBeast2LandingFor,
  readBeast2HeaderType,
  readBeast2Manifest,
  segmentRuleFor,
  sha256Hex,
  type Beast2PatchFold,
  type Beast2SegmentRef,
  type Beast2SyncRangeReader,
  type CollectionManifest,
  type CollectionManifestEntry,
} from "./serialization/beast2/index.js";
import type { Unit, UnitTimings } from "./runner_protocol.js";
import { type UnitIO, loadUnitProgram, openUnitInputs, readUnitRange, segmentPath, unitFileFormat } from "./runner_io.js";

/** One job of a patch unit: a collection, the operations to apply to it, the
 *  fold they are folded with if any, and where the result goes. */
export type UnitPatchJob = Extract<Unit["work"], { type: "patch" }>["value"]["jobs"][number];

/**
 * A patch job that refused its operations: one the collection it lands on
 * disagrees with, or an error its fold raised. A unit that ends so records the
 * `conflict` outcome, which says a write was stale where `failed` says the
 * unit could not do its work.
 */
export class UnitPatchConflictError extends Error {
  /** The job's place in the unit's jobs. */
  readonly job: number;
  /** The fold's source locations, innermost first; empty when no East code
   *  was running. */
  readonly locations: Location[];

  /**
   * @param job - the job's place in the unit's jobs
   * @param message - the conflict, in `applyFor`'s words, or the fold's error
   * @param locations - the fold's source locations, innermost first
   */
  constructor(job: number, message: string, locations: Location[]) {
    super(message);
    this.name = "UnitPatchConflictError";
    this.job = job;
    this.locations = locations;
  }
}

/** How a patch unit's jobs run, beyond the jobs themselves. */
export interface UnitPatchOptions {
  /** Whether the unit's host places segments as they are read: the unit's
   *  `fetch`. A job then asks for every segment its operations land in before
   *  it reads the first. */
  fetch: boolean;
  /** The decoded weight, in bytes, the pager of operations opened lazily
   *  keeps: a host's `EAST_PAGED_CACHE_BYTES`, as for a run unit's inputs. */
  cacheBytes?: number;
  /**
   * Hears where the time goes: called as each phase of the work ends.
   *
   * @param phase - the phase the time since the last call went to
   */
  lap?: (phase: keyof UnitTimings) => void;
}

/** A refusal in the runners' common words, which passes to the unit's outcome
 *  as it is. */
class PatchRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PatchRefusal";
  }
}

/** Makes a job's refusal: `patch: job N: ` and what is wrong. */
type Refuse = (message: string) => PatchRefusal;

/** The ops that cannot be read: their file, their encoding or their order. */
const OPS_UNREADABLE = "the ops cannot be read as a Dict in key order";

/** A segment read whose content is not what its place in the base says. */
const SEGMENT_MISDESCRIBED = "a segment of the base is not the segment its manifest entry describes";

/** A manifest whose entries are not ones the Writer writes. */
const MANIFEST_MALFORMED = "the base's manifest is not one the Writer writes";

/** A SHA-256 in lowercase hex: the only name a segment's file is read by. */
const HASH_NAME = /^[0-9a-f]{64}$/;

/** A type as a refusal prints it: its recursive types named by where they
 *  stand, so the words depend on the type alone. */
function printType(type: EastTypeValue): string {
  return printTypeValue(canonicalTypeValue(type));
}

/** A job's base: its manifest, and the types and header its segments are
 *  read and written under. */
interface Base {
  manifest: CollectionManifest;
  /** The collection's type, as this runtime names its recursive types. */
  type: EastTypeValue;
  /** The key type: a Dict's, or a Set's element type. */
  key: EastType;
  /** A Dict's value type; `null` for a Set. */
  value: EastType | null;
  /** The header the Writer writes the type under, which every segment starts
   *  with. */
  header: Uint8Array;
}

/**
 * Reads a job's base: a Set's or a Dict's manifest, under the Writer's cut
 * rule and header, its entries named by hashes and in key order.
 *
 * @throws {PatchRefusal} When it is none of that.
 */
function openBase(io: UnitIO, path: string, refuse: Refuse): Base {
  const bytes = io.read(path);
  let manifest: CollectionManifest | null;
  let declared: EastType;
  try {
    manifest = readBeast2Manifest(bytes);
    if (manifest === null || manifest.level !== 0n || (manifest.type.type !== "Dict" && manifest.type.type !== "Set")) {
      throw new Error();
    }
    declared = fromEastTypeValue(manifest.type);
  } catch {
    throw refuse("the base is not a Set's or a Dict's manifest");
  }
  // The type as this runtime names it: a manifest names recursive types by
  // where they stand, and a build by a hash of their structure.
  const type = toEastTypeValue(declared);
  if (manifest.rule !== segmentRuleFor(type)) throw refuse("the base is cut under another rule than the Writer's");
  const header = new Beast2ElementWriter(type, { segment: () => {} }).header;
  if (manifest.header !== sha256Hex(header)) throw refuse("the base is under another header than the Writer's");

  const key = declared.type === "Dict" ? declared.key as EastType : (declared as { key: EastType }).key;
  const value = declared.type === "Dict" ? declared.value as EastType : null;
  const keyType = toEastTypeValue(key);
  const decodeFence = decodeBeast2FenceFor(keyType);
  const compare = compareFor(keyType) as (a: unknown, b: unknown) => number;
  let last: unknown;
  let has = false;
  for (const entry of manifest.entries) {
    if (!HASH_NAME.test(entry.hash) || entry.count < 1n) throw refuse(MANIFEST_MALFORMED);
    let fence: unknown;
    try {
      fence = decodeFence(entry.fence);
    } catch {
      throw refuse(MANIFEST_MALFORMED);
    }
    if (has && compare(last, fence) >= 0) throw refuse(MANIFEST_MALFORMED);
    last = fence;
    has = true;
  }
  return { manifest, type, key, value, header };
}

/** A job's fold, compiled, and the type of the changes it takes. */
interface Fold {
  fold: Beast2PatchFold;
  change: EastTypeValue;
}

/**
 * Loads a job's fold: an IR file of a `(K, Option<V>, A) -> Option<V>`
 * function over the base's key and value types, which calls no platform
 * function. What it raises as it runs is the job's conflict.
 *
 * @throws {PatchRefusal} When the base is a Set, the file holds no function,
 *   the function is not of that shape, or it calls a platform function.
 */
function loadFold(io: UnitIO, path: string, base: Base, job: number, refuse: Refuse): Fold {
  if (base.value === null) throw refuse("a fold gives the value a Dict holds under a key, and the base is a Set");
  // A file that is not there fails in its IO's words; one that is, and holds
  // no function, in the runners'.
  io.size(path);
  let bundle: ReturnType<typeof loadUnitProgram>;
  try {
    bundle = loadUnitProgram(io, path);
  } catch {
    throw refuse("its fold file does not hold a function");
  }
  const fnType = (bundle.ir as { value: { type: EastTypeValue } }).value.type;
  const shape = fnType.type === "Function" ? fnType.value as { inputs: EastTypeValue[]; output: EastTypeValue } : null;
  const keyType = toEastTypeValue(base.key);
  const held = toEastTypeValue(OptionType(base.value));
  if (shape === null || shape.inputs.length !== 3 ||
      !isTypeValueStructurallyEqual(shape.inputs[0]!, keyType) ||
      !isTypeValueStructurallyEqual(shape.inputs[1]!, held) ||
      !isTypeValueStructurallyEqual(shape.output, held)) {
    throw refuse(`fold: expected a function (K, Option<V>, A) -> Option<V> over the base (K = ${printType(keyType)}, V = ${printType(toEastTypeValue(base.value))}), got ${printType(fnType)}`);
  }
  let calls = false;
  walkIR(bundle.ir as IR, (node) => {
    if (node.type === "Platform") calls = true;
  });
  if (calls) throw refuse("its fold calls a platform function, and a patch calls none");
  const compiled = (bundle as EastIR<unknown[], unknown>).compile([]) as (key: unknown, held: option<unknown>, change: unknown) => option<unknown>;
  return {
    change: shape.inputs[2]!,
    fold: (key, value, change) => {
      try {
        return compiled(key, value, change);
      } catch (err) {
        if (err instanceof EastError) throw new UnitPatchConflictError(job, err.eastMessage, err.location);
        throw err;
      }
    },
  };
}

/**
 * Opens a job's ops: a beast2 Dict over the base's keys, a blob or a manifest
 * directory, its type read from its header and held to the one the job takes
 * before any of its values is read. It opens lazily where it can, a segment
 * decoded as the work reaches it.
 *
 * @throws {PatchRefusal} When the file cannot be read as a beast2 Dict, or
 *   holds another type.
 */
function openOps(io: UnitIO, path: string, base: Base, fold: Fold | undefined, options: UnitPatchOptions, refuse: Refuse): Map<unknown, unknown> {
  const expected: EastTypeValue = fold !== undefined
    ? variant("Dict", { key: toEastTypeValue(base.key), value: fold.change })
    : toEastTypeValue(DictType(base.key, base.value !== null ? dictPatchOpsType(base.value) : setPatchOpsType(base.key)));
  let actual: EastTypeValue;
  try {
    if (unitFileFormat(path) !== "beast2") throw new Error();
    const reader: Beast2SyncRangeReader = {
      size: io.size(path),
      read: (offset, length) => readUnitRange(io, path, offset, length),
    };
    actual = readBeast2Manifest(reader)?.type ?? readBeast2HeaderType(reader);
  } catch {
    throw refuse(OPS_UNREADABLE);
  }
  if (!isTypeValueStructurallyEqual(actual, expected)) {
    throw refuse(`the ops hold ${printType(actual)}, and ${fold !== undefined ? "its fold takes" : "a patch of the base holds"} ${printType(expected)}`);
  }
  try {
    return openUnitInputs(io, [path], [expected], variant("lazy", null), {
      fetch: options.fetch,
      ...(options.cacheBytes !== undefined && { cacheBytes: options.cacheBytes }),
    })[0] as Map<unknown, unknown>;
  } catch {
    throw refuse(OPS_UNREADABLE);
  }
}

/** The ops in key order, whatever reading them raises raised as the job's
 *  refusal of them. */
function* readOps<V>(read: Iterator<V>, refuse: Refuse): Generator<V, void> {
  for (;;) {
    let step: IteratorResult<V>;
    try {
      step = read.next();
    } catch {
      throw refuse(OPS_UNREADABLE);
    }
    if (step.done === true) return;
    yield step.value;
  }
}

/** Whether `bytes` begins with `prefix`. */
function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

/** A segment of a job's base, as the patch takes it, with the manifest entry
 *  it is carried by. */
type BaseSegment = Beast2SegmentRef & { readonly entry: CollectionManifestEntry };

/**
 * Applies one job, writing the segments it makes, and answers its manifest:
 * written by the caller, once every job of the unit has done its work.
 *
 * @throws {UnitPatchConflictError} When the job refuses its ops.
 * @throws {Error} For anything else that stops it, after `patch: job N: `.
 */
async function patchJob(io: UnitIO, job: UnitPatchJob, index: number, options: UnitPatchOptions): Promise<Uint8Array> {
  const { fetch, lap } = options;
  const refuse: Refuse = (message) => new PatchRefusal(`patch: job ${index}: ${message}`);
  try {
    const base = openBase(io, job.base, refuse);
    lap?.("load");
    const fold = job.fold.type === "some" ? loadFold(io, job.fold.value, base, index, refuse) : undefined;
    lap?.("compile");
    const ops = openOps(io, job.ops, base, fold, options, refuse);
    const baseEntries = base.manifest.entries;

    // The ops' keys, whole and in order, before any segment of the base is
    // read: ops that do not read are refused first, and the segments they
    // land in are known together.
    let landed: number[];
    try {
      landed = patchBeast2LandingFor(base.type)(baseEntries, ops.keys());
    } catch {
      throw refuse(OPS_UNREADABLE);
    }
    if (fetch) {
      for (const at of landed) io.wantSegment(segmentPath(job.base, baseEntries[at]!.hash));
    }
    lap?.("load");

    const segments: BaseSegment[] = baseEntries.map((entry) => ({
      count: Number(entry.count),
      fence: entry.fence,
      entry,
      read: () => {
        const file = segmentPath(job.base, entry.hash);
        io.segment(file, fetch);
        const bytes = io.read(file);
        if (sha256Hex(bytes) !== entry.hash) {
          throw refuse(`segment ${entry.hash} of the base does not hold the bytes it is named for`);
        }
        if (BigInt(bytes.length) !== entry.bytes || !startsWith(bytes, base.header)) throw refuse(SEGMENT_MISDESCRIBED);
        return bytes;
      },
    }));

    // A segment of the result the base's manifest names is the base's own:
    // only the others are written.
    const held = new Set(baseEntries.map((entry) => entry.hash));
    const entries: CollectionManifestEntry[] = [];
    let made = false;
    const patch = patchBeast2For<EastType, BaseSegment>(base.type, { parallel: true, ...(fold !== undefined && { fold: fold.fold }) });
    await patch(segments, readOps(ops.entries(), refuse), {
      // A segment the job made, beside its manifest under its hash.
      written: (segment) => {
        const hash = sha256Hex(segment.blob);
        if (!held.has(hash)) {
          if (!made) {
            io.makeDirectory(`${job.output}.segments`);
            made = true;
          }
          io.write(segmentPath(job.output, hash), segment.blob);
        }
        entries.push({ hash, fence: segment.fence, count: BigInt(segment.count), bytes: BigInt(segment.blob.length) });
      },
      // A segment of the base as it stands: named again, its file untouched.
      carried: (segment) => {
        entries.push(segment.entry);
      },
    });
    lap?.("execute");
    return encodeCollectionManifest({
      kind: COLLECTION_MANIFEST_KIND,
      level: 0n,
      type: base.type,
      rule: base.manifest.rule,
      header: base.manifest.header,
      entries,
    });
  } catch (err) {
    if (err instanceof PatchRefusal || err instanceof UnitPatchConflictError) throw err;
    if (err instanceof ConflictError) throw new UnitPatchConflictError(index, err.message, []);
    if (err instanceof Beast2SegmentError) throw refuse(SEGMENT_MISDESCRIBED);
    throw new Error(`patch: job ${index}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Applies a patch unit's jobs, one after another in the unit's order, and
 * writes each job's output: the segments it made as it makes them, in
 * `<output>.segments/` under their SHA-256 — but one the base's manifest
 * names, which is the base's — and every job's manifest once all have done
 * their work, so jobs that do not all succeed leave no manifest.
 *
 * @param io - the unit's files
 * @param jobs - the unit's jobs
 * @param options - the unit's `fetch`, the weight a lazily opened ops' pager
 *   keeps, and who hears where the time goes
 * @throws {UnitPatchConflictError} When a job refuses its ops: an operation
 *   the collection disagrees with, in `applyFor`'s words, or an error its fold
 *   raised. It is the first such job, and the first such operation in its key
 *   order.
 * @throws {Error} When a job cannot do its work — a base that is not a Set's
 *   or a Dict's manifest under the Writer's rule and header, ops or a fold of
 *   another type, ops that do not read, a segment that is not the one its
 *   manifest entry names, or a file that cannot be read or written — in the
 *   words every runner uses, after `patch: job N: `.
 *
 * @remarks
 * The first job that does not do its work ends the unit, so the jobs after it
 * are not run; one that ended before it has left its segments, and no
 * manifest names them.
 *
 * @example
 * ```ts
 * // base.beast2 is a Dict<String, Integer>'s manifest; ops.beast2 holds
 * // { "m": insert 7 } as a Dict<String, Variant{delete, insert, update}>.
 * await patchUnitJobs(io, [{ base: "base.beast2", ops: "ops.beast2", fold: none, output: "out.beast2" }], { fetch: false });
 * decodeCollectionManifest(io.read("out.beast2"));  // names the base's segments, but the one "m" landed in
 * ```
 */
export async function patchUnitJobs(io: UnitIO, jobs: readonly UnitPatchJob[], options: UnitPatchOptions): Promise<void> {
  const manifests: Uint8Array[] = [];
  for (let index = 0; index < jobs.length; index++) {
    manifests.push(await patchJob(io, jobs[index]!, index, options));
  }
  jobs.forEach((job, index) => io.write(job.output, manifests[index]!));
  options.lap?.("output");
}
