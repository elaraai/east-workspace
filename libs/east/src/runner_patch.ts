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
 * The operations are a file's, or the changes one arm of a delta holds
 * (`runner_delta.ts`). Before any job is begun, each job's delta is opened and
 * held to hold what the job asks of it, in the jobs' order, and no two jobs to
 * take one change; then a delta that holds why its write is refused ends the
 * patch ({@link UnitDeltaRefusedError}). Once every job has done its work, and
 * before any manifest is written, a change of a delta that none of its jobs
 * took ends it too.
 *
 * A job does its work in one order, which every runner keeps, so that a unit
 * given bad input ends the same way whichever runs it:
 *
 * 0. its delta, where its ops are one's, is read up to its first change; with
 *    none the job is done, its collection unchanged and nothing of it read;
 * 1. its base's manifest is read and held to the Writer's cut rule and header,
 *    its entries to names that are hashes and to fences in key order;
 * 2. its fold, where it names one, is loaded and held to the base's types;
 * 3. its ops' type is read from their header, or the delta's, before any more of
 *    their values, and held to the type a patch of the base holds, or the type
 *    its fold takes;
 * 4. its ops' keys are read whole, in order, which finds the segments they
 *    land in — and, where the unit's host places segments as they are read,
 *    asks for all of them before waiting for any. There, 0 to 4 are done for
 *    every job that reads a delta before 5 is for any job, so the unit waits
 *    once for the segments of them all, not once a job; what stops a job in
 *    them is still raised in the job's turn;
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
 * is a conflict, not a failure ({@link UnitPatchConflictError}), and so are
 * changes a job adds up to more than an Integer holds.
 */

import { type EastTypeValue, fromEastTypeValue, toEastTypeValue } from "./type_of_type.js";
import { DictType, OptionType, type EastType } from "./types.js";
import { variant, type option } from "./containers/variant.js";
import { compareFor, isTypeValueStructurallyEqual } from "./comparison.js";
import { EastError } from "./error.js";
import type { Location } from "./location.js";
import type { IR } from "./ir.js";
import type { EastIR } from "./eastir.js";
import { walkIR } from "./walker.js";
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
import type { UnitPatchOps, UnitStep, UnitTimings } from "./runner_protocol.js";
import { type UnitIO, loadUnitProgram, openUnitInputs, readUnitRange, segmentPath, unitFileFormat } from "./runner_io.js";
import { UnitDelta, type UnitDeltaArm, UnitDeltaSumError, printStoredType } from "./runner_delta.js";

/** One job of a patch unit: a collection, the operations to apply to it, the
 *  fold they are folded with if any, and where the result goes. */
export type UnitPatchJob = Extract<UnitStep, { type: "patch" }>["value"]["jobs"][number];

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

/**
 * A delta that refuses the write it was to hold: its program found the write
 * was not to be made, and emitted why under a case whose name begins with `$`.
 * A unit that ends so records the `refused` outcome.
 */
export class UnitDeltaRefusedError extends Error {
  /** The delta's case that says why. */
  readonly refusal: string;

  /**
   * @param refusal - the delta's case that says why
   * @param message - what it says
   */
  constructor(refusal: string, message: string) {
    super(message);
    this.name = "UnitDeltaRefusedError";
    this.refusal = refusal;
  }
}

/** How a patch unit's jobs run, beyond the jobs themselves. */
export interface UnitPatchOptions {
  /** Whether the unit's host places segments as they are read: the unit's
   *  `fetch`. A job then asks for every segment its operations land in before
   *  it reads the first, and the jobs of a delta all ask before any reads. */
  fetch: boolean;
  /** The decoded weight, in bytes, the pager of operations opened lazily, or of
   *  a delta, keeps: a host's `EAST_PAGED_CACHE_BYTES`, as for a run unit's
   *  inputs. */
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

/** The refusals of the job at `index`. */
const refusalsOf = (index: number): Refuse => (message) => new PatchRefusal(`patch: job ${index}: ${message}`);

/** The ops that cannot be read: their file, their encoding or their order. */
const OPS_UNREADABLE = "the ops cannot be read as a Dict in key order";

/** A segment read whose content is not what its place in the base says. */
const SEGMENT_MISDESCRIBED = "a segment of the base is not the segment its manifest entry describes";

/** A manifest whose entries are not ones the Writer writes. */
const MANIFEST_MALFORMED = "the base's manifest is not one the Writer writes";

/** A SHA-256 in lowercase hex: the only name a segment's file is read by. */
const HASH_NAME = /^[0-9a-f]{64}$/;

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
    throw refuse(`fold: expected a function (K, Option<V>, A) -> Option<V> over the base (K = ${printStoredType(keyType)}, V = ${printStoredType(toEastTypeValue(base.value))}), got ${printStoredType(fnType)}`);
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

/** A job's ops, by the base's keys in key order. Each is read again from the
 *  start by every call. */
interface JobOps {
  keys(): Iterable<unknown>;
  entries(): Iterable<readonly [key: unknown, op: unknown]>;
}

/**
 * Holds a job's ops to the type it takes: a patch of its base's, or its fold's
 * changes by the base's keys.
 *
 * @returns the type it takes
 * @throws {PatchRefusal} When they are of another.
 */
function checkOpsType(actual: EastTypeValue, base: Base, fold: Fold | undefined, refuse: Refuse): EastTypeValue {
  const expected: EastTypeValue = fold !== undefined
    ? variant("Dict", { key: toEastTypeValue(base.key), value: fold.change })
    : toEastTypeValue(DictType(base.key, base.value !== null ? dictPatchOpsType(base.value) : setPatchOpsType(base.key)));
  if (!isTypeValueStructurallyEqual(actual, expected)) {
    throw refuse(`the ops hold ${printStoredType(actual)}, and ${fold !== undefined ? "its fold takes" : "a patch of the base holds"} ${printStoredType(expected)}`);
  }
  return expected;
}

/**
 * The type a file of ops holds, read from its header: of a blob, or of a
 * manifest directory.
 *
 * @throws {Error} When the file is no beast2 file.
 */
function storedOpsType(io: UnitIO, path: string): EastTypeValue {
  if (unitFileFormat(path) !== "beast2") throw new Error();
  const reader: Beast2SyncRangeReader = {
    size: io.size(path),
    read: (offset, length) => readUnitRange(io, path, offset, length),
  };
  return readBeast2Manifest(reader)?.type ?? readBeast2HeaderType(reader);
}

/** Opens a file of ops as the type it is held to, lazily where it can: a segment
 *  is decoded as the work reaches it. */
function openStoredOps(io: UnitIO, path: string, type: EastTypeValue, options: UnitPatchOptions): JobOps {
  return openUnitInputs(io, [path], [type], variant("lazy", null), {
    fetch: options.fetch,
    ...(options.cacheBytes !== undefined && { cacheBytes: options.cacheBytes }),
  })[0] as Map<unknown, unknown>;
}

/**
 * Opens a job's ops: a beast2 Dict over the base's keys, a blob or a manifest
 * directory, its type read from its header and held to the one the job takes
 * before any of its values is read.
 *
 * @throws {PatchRefusal} When the file cannot be read as a beast2 Dict, or
 *   holds another type.
 */
function openOps(io: UnitIO, path: string, base: Base, fold: Fold | undefined, options: UnitPatchOptions, refuse: Refuse): JobOps {
  let actual: EastTypeValue;
  try {
    actual = storedOpsType(io, path);
  } catch {
    throw refuse(OPS_UNREADABLE);
  }
  const expected = checkOpsType(actual, base, fold, refuse);
  try {
    return openStoredOps(io, path, expected, options);
  } catch {
    throw refuse(OPS_UNREADABLE);
  }
}

/** An arm of a delta, as a job's ops. */
const arrivingOps = (arm: UnitDeltaArm): JobOps => ({
  *keys() {
    for (const [key] of arm.changes()) yield key;
  },
  entries: () => arm.changes(),
});

/** A job's ops as an arm of a delta gives them, held to the type it takes. */
function armOps(arm: UnitDeltaArm, base: Base, fold: Fold | undefined, refuse: Refuse): JobOps {
  checkOpsType(variant("Dict", { key: arm.keyType, value: arm.changeType }), base, fold, refuse);
  return arrivingOps(arm);
}

/** What reading a job's ops raised, as the job raises it: ops that cannot be
 *  read, unless it is changes no Integer holds the sum of. */
function opsError(err: unknown, refuse: Refuse): Error {
  return err instanceof UnitDeltaSumError ? err : refuse(OPS_UNREADABLE);
}

/** The ops in key order, whatever reading them raises raised as the job
 *  raises it. */
function* readOps<V>(ops: Iterable<V>, refuse: Refuse): Generator<V, void> {
  const read = ops[Symbol.iterator]();
  for (;;) {
    let step: IteratorResult<V>;
    try {
      step = read.next();
    } catch (err) {
      throw opsError(err, refuse);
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

/** A job made ready: all it needs before a segment of its base is read. */
interface ReadyJob {
  base: Base;
  fold: Fold | undefined;
  ops: JobOps;
}

/** What stopped a job, as the unit ends with it: its conflict, or a failure in
 *  the words every runner uses, after `patch: job N: `. */
function jobError(err: unknown, index: number): Error {
  if (err instanceof PatchRefusal || err instanceof UnitPatchConflictError) return err;
  if (err instanceof ConflictError || err instanceof UnitDeltaSumError) return new UnitPatchConflictError(index, err.message, []);
  if (err instanceof Beast2SegmentError) return refusalsOf(index)(SEGMENT_MISDESCRIBED);
  return new Error(`patch: job ${index}: ${err instanceof Error ? err.message : String(err)}`);
}

/**
 * Makes one job ready: opens its base, its fold and its ops, and finds the
 * segments its ops land in, which it asks for where the unit's host places
 * them. `null` is a job whose delta holds no change of its own (`arm`):
 * nothing of it is read, or written.
 *
 * @throws {Error} When the job cannot be, as {@link jobError} says it.
 */
function readyJob(io: UnitIO, job: UnitPatchJob, index: number, arm: UnitDeltaArm | null, options: UnitPatchOptions): ReadyJob | null {
  const { lap } = options;
  const refuse = refusalsOf(index);
  try {
    if (arm !== null) {
      const first = readOps(arm.changes(), refuse).next();
      if (first.done === true) {
        lap?.("load");
        return null;
      }
    }
    const base = openBase(io, job.base, refuse);
    lap?.("load");
    const fold = job.fold.type === "some" ? loadFold(io, job.fold.value, base, index, refuse) : undefined;
    lap?.("compile");
    const ops = arm !== null
      ? armOps(arm, base, fold, refuse)
      : openOps(io, (job.ops as Extract<UnitPatchOps, { type: "file" }>).value, base, fold, options, refuse);
    const baseEntries = base.manifest.entries;

    // The ops' keys, whole and in order, before any segment of the base is
    // read: ops that do not read are refused first, and the segments they
    // land in are known together.
    let landed: number[];
    try {
      landed = patchBeast2LandingFor(base.type)(baseEntries, ops.keys());
    } catch (err) {
      throw opsError(err, refuse);
    }
    if (options.fetch) {
      for (const at of landed) io.wantSegment(segmentPath(job.base, baseEntries[at]!.hash));
    }
    lap?.("load");
    return { base, fold, ops };
  } catch (err) {
    throw jobError(err, index);
  }
}

/**
 * Applies one job, writing the segments it makes, and answers its manifest:
 * written by the caller, once every job of the unit has done its work.
 *
 * @throws {UnitPatchConflictError} When the job refuses its ops.
 * @throws {Error} For anything else that stops it, after `patch: job N: `.
 */
async function patchJob(io: UnitIO, job: UnitPatchJob, index: number, { base, fold, ops }: ReadyJob, options: UnitPatchOptions): Promise<Uint8Array> {
  const { fetch, lap } = options;
  const refuse = refusalsOf(index);
  const baseEntries = base.manifest.entries;
  try {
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
    throw jobError(err, index);
  }
}

/** A call made now, whose answer is asked for later: what it answered, or what
 *  it threw, thrown then. */
function madeNow<T>(call: () => T): () => T {
  try {
    const answer = call();
    return () => answer;
  } catch (err) {
    return () => { throw err; };
  }
}

/** A delta some of a patch's jobs read. */
interface JobsDelta {
  delta: UnitDelta;
  /** The first job that reads it: the one a delta that cannot be read is that
   *  job's. */
  first: number;
  /** The jobs that take its changes as they are, by their places. */
  taking: Map<number, UnitDeltaArm>;
}

/**
 * Opens the deltas a patch's jobs read, each once, and what each job takes of
 * its own, in the jobs' order, holding no two jobs that do not sum to take one
 * change.
 *
 * @returns the deltas, and each job's arm: `null` where its ops are a file's
 * @throws {PatchRefusal} When a delta is not one, or does not hold what a job
 *   asks of it.
 */
function openDeltas(io: UnitIO, jobs: readonly UnitPatchJob[], options: UnitPatchOptions): { deltas: readonly JobsDelta[]; arms: readonly (UnitDeltaArm | null)[] } {
  const deltas = new Map<string, JobsDelta>();
  const arms = jobs.map((job, index) => {
    if (job.ops.type === "file") return null;
    const from = job.ops.value;
    try {
      let read = deltas.get(from.delta);
      if (read === undefined) {
        read = { delta: new UnitDelta(io, from.delta, options), first: index, taking: new Map() };
        deltas.set(from.delta, read);
      }
      const arm = read.delta.arm(from, job.fold.type === "some");
      if (!from.sum) {
        for (const [other, taken] of read.taking) {
          if (arm.overlaps(taken)) throw new Error(`it takes changes of arm '${from.arm}' that job ${other} takes`);
        }
        read.taking.set(index, arm);
      }
      return arm;
    } catch (err) {
      throw refusalsOf(index)(err instanceof Error ? err.message : String(err));
    }
  });
  return { deltas: [...deltas.values()], arms };
}

/** Where a job's operations land in its base: the base's manifest, and the
 *  segments they land in by their places in it, ascending. */
export interface UnitPatchLanding {
  readonly manifest: CollectionManifest;
  readonly landed: readonly number[];
}

/**
 * Finds the segments a patch unit's jobs will read first: what a host whose
 * units cannot wait for a segment stages before it runs them, where a unit
 * whose host places segments as they are read (`fetch`) asks for them itself.
 *
 * @param io - the unit's files: each delta and file of operations, and each
 *   base's manifest once `stage` has placed it. No segment of a base is read
 * @param jobs - the unit's jobs
 * @param stage - places the base's manifest of the job at the place it is given;
 *   called for each job the unit reads the base of, and for no other: one whose
 *   operations are a file's, and one whose delta holds a change of its own
 * @returns where each job's operations land, by the job's place: `null` for one
 *   whose delta holds no change of its own, and for one that cannot be made
 *   ready, of which the unit itself says why
 *
 * @remarks
 * A re-cut may read on past a segment its job lands in, and back to the one
 * before it, so a host stages those beside each too.
 *
 * @example
 * ```ts
 * const landings = await patchUnitLandings(io, jobs, async (at) => { files.set(jobs[at]!.base, await read(bases[at]!)); });
 * const needed = landings.map((landing) => landing?.landed.map((at) => landing.manifest.entries[at]!.hash) ?? []);
 * ```
 */
export async function patchUnitLandings(io: UnitIO, jobs: readonly UnitPatchJob[], stage: (index: number) => Promise<void>): Promise<(UnitPatchLanding | null)[]> {
  const options: UnitPatchOptions = { fetch: false };
  const landings: (UnitPatchLanding | null)[] = jobs.map(() => null);
  let arms: readonly (UnitDeltaArm | null)[];
  try {
    ({ arms } = openDeltas(io, jobs, options));
  } catch {
    return landings;
  }
  for (const [index, job] of jobs.entries()) {
    const arm = arms[index]!;
    try {
      if (arm !== null && arm.changes().next().done === true) continue;
    } catch {
      continue;
    }
    await stage(index);
    try {
      const { manifest, type } = openBase(io, job.base, refusalsOf(index));
      let ops: JobOps;
      if (arm !== null) {
        ops = arrivingOps(arm);
      } else {
        const { value: file } = job.ops as Extract<UnitPatchOps, { type: "file" }>;
        ops = openStoredOps(io, file, storedOpsType(io, file), options);
      }
      landings[index] = { manifest, landed: patchBeast2LandingFor(type)(manifest.entries, ops.keys()) };
    } catch {
      continue;
    }
  }
  return landings;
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
 * @returns the jobs that had nothing to apply, by their places, ascending: the
 *   delta each reads holds no change of its own, and nothing was written for it
 * @throws {UnitDeltaRefusedError} When a delta holds why its write is refused,
 *   before any job is begun.
 * @throws {UnitPatchConflictError} When a job refuses its ops: an operation
 *   the collection disagrees with, in `applyFor`'s words, an error its fold
 *   raised, or changes that add up to what no Integer holds. It is the first
 *   such job, and the first such operation in its key order.
 * @throws {Error} When a job cannot do its work — a delta that is not one, or
 *   has no such arm, a base that is not a Set's or a Dict's manifest under the
 *   Writer's rule and header, ops or a fold of another type, ops that do not
 *   read, a segment that is not the one its manifest entry names, or a file
 *   that cannot be read or written — in the words every runner uses, after
 *   `patch: job N: `; and when a delta holds a change none of its jobs took.
 *
 * @remarks
 * The first job that does not do its work ends the unit, so the jobs after it
 * are not run; one that ended before it has left its segments, and no
 * manifest names them.
 *
 * The jobs of a delta are named before it is written, so a change of an arm or
 * a source no job names must not pass unseen: those that do not sum must take
 * every change between them. A delta whose jobs all sum has its totals applied
 * alone, and is not held to that.
 *
 * @example
 * ```ts
 * // base.beast2 is a Dict<String, Integer>'s manifest; ops.beast2 holds
 * // { "m": insert 7 } as a Dict<String, Variant{delete, insert, update}>.
 * await patchUnitJobs(io, [{ base: "base.beast2", ops: variant("file", "ops.beast2"), fold: none, output: "out.beast2" }], { fetch: false });
 * decodeCollectionManifest(io.read("out.beast2"));  // names the base's segments, but the one "m" landed in
 * ```
 */
export async function patchUnitJobs(io: UnitIO, jobs: readonly UnitPatchJob[], options: UnitPatchOptions): Promise<number[]> {
  const { deltas, arms } = openDeltas(io, jobs, options);
  for (const { delta, first } of deltas) {
    let refusal: ReturnType<UnitDelta["refusal"]>;
    try {
      delta.checkFences();
      refusal = delta.refusal();
    } catch {
      throw refusalsOf(first)(OPS_UNREADABLE);
    }
    if (refusal !== null) throw new UnitDeltaRefusedError(refusal.case, refusal.message);
  }
  options.lap?.("load");
  // A host that places segments as they are read is asked for those of every
  // job of a delta together. A job with a file of ops of its own is made ready
  // in its turn: each would keep a pager of its ops open until then.
  const ready = jobs.map((job, index) => {
    const make = (): ReadyJob | null => readyJob(io, job, index, arms[index]!, options);
    return options.fetch && arms[index] !== null ? madeNow(make) : make;
  });
  const manifests: (Uint8Array | null)[] = [];
  for (let index = 0; index < jobs.length; index++) {
    const job = ready[index]!();
    manifests.push(job === null ? null : await patchJob(io, jobs[index]!, index, job, options));
  }
  for (const { delta, first, taking } of deltas) {
    if (taking.size === 0) continue;
    let untaken: string | null;
    try {
      untaken = delta.untaken([...taking.values()]);
    } catch {
      throw refusalsOf(first)(OPS_UNREADABLE);
    }
    if (untaken !== null) throw new PatchRefusal(`patch: no job takes the delta's change under ${untaken}`);
  }
  const unchanged: number[] = [];
  jobs.forEach((job, index) => {
    const manifest = manifests[index]!;
    if (manifest === null) unchanged.push(index);
    else io.write(job.output, manifest);
  });
  options.lap?.("output");
  return unchanged;
}
