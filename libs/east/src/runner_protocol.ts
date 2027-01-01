/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The runner protocol: the one unit of work every stock runner executes for a
 * machine, and the result it reports.
 *
 * `east-node exec <unit.beast2>`, `east-c exec …` and `east-py exec …` read a
 * {@link UnitType} blob, do its work, and write a {@link UnitResultType} blob
 * where the unit says. A unit runs a program, writing what it produces by the
 * kind of output it makes; merges parts of one output kind that earlier units
 * wrote; takes a delivered collection in, as the Writer writes it; or patches
 * stored collections, each a Set or a Dict with operations applied by key,
 * written as the Writer writes the result. Everything a unit needs is named by
 * path, and a relative path is relative to the unit file, so a unit file and
 * the files it names are a complete, replayable snapshot of the work. An
 * intake's delivery is the one exception: it may be named by an absolute path,
 * where it lies, since a runner only reads it and a delivery of many gigabytes
 * is not staged beside the unit.
 *
 * A unit may be several of these, done in order in the one process (its
 * `steps`): a later step reads by path what an earlier one wrote, and the first
 * that does not end `ok` ends the unit. So a program and the patch that applies
 * what it emitted are one unit, and no host reads what passes between them.
 *
 * The types live here, beside the collection layer, because every runner and
 * the platform that schedules them read them; east-c declares the same types
 * in C, and the conformance corpus pins that all three runners agree. The
 * TypeScript runner is `executeUnit` (`runner_exec.ts`), which does a unit's
 * work over whatever holds its files (`UnitIO`): east-node's `exec` is its
 * file wrapper, and a browser runs it over the files in memory.
 *
 * A run unit says how its collection inputs are read (`decode`): lazily, a
 * segment at a time as the program reads them, or decoded whole before it
 * runs. A runner's `run` command takes the same choice as `--decode`, lazy
 * unless it says `whole`, so a program reads its inputs the same way whichever
 * runner, and whichever command, runs it.
 *
 * A collection a unit reads is staged as its manifest and the manifest's
 * segments beside it, `<file>.segments/<hash>.beast2`. A host whose store is
 * elsewhere may leave the segments out and place each as the runner first
 * reads it, so a unit downloads what it reads: the unit says so (`fetch`). Its
 * runner then asks for a staged manifest's segment file it finds absent, by
 * creating `<segment file>.want` beside where it would be, and waits for the
 * host to place the file or to write `<segment file>.error`, holding why it
 * cannot, which the runner fails with. The host writes either whole — under a
 * name of its own, renamed into place — since the runner reads each the moment
 * it is there, and a file it finds half-written it reads as such. A unit that
 * does not say so reads
 * an absent segment as the input's own error, at once. Such a unit and the
 * files beside it are a snapshot of the work only once its segments are there.
 *
 * A patch reads only the segments of a collection its operations land in, and
 * a segment beside one of those where the cut rule must look inside it. Its
 * host stages the collection's manifest and may leave every segment out; a
 * job then asks for all the segments its operations land in together, before
 * it waits for any, so a host places them at once.
 *
 * A task or a call is one `run` or one `merge`, and its runner may be of an
 * earlier release than its host: such a unit and its result are frozen, by the
 * rule under *Frozen wires* in `docs/conventions/WIRE_MIGRATION.md`. A host
 * writes every unit with {@link encodeUnit}, which names nothing an earlier
 * runner may lack unless the unit holds it, but for `steps`: that list names
 * every kind of step, and only records write one.
 */

import { ArrayType, BooleanType, FloatType, IntegerType, NeverType, NullType, OptionType, StringType, StructType, VariantType, variantCases, type EastType, type ValueTypeOf } from "./types.js";
import type { variant } from "./containers/variant.js";
import { LocationType } from "./ir.js";
import { encodeBeast2For } from "./serialization/beast2/index.js";
import { printFor } from "./serialization/east.js";

/**
 * The environment variable a runner's `exec` sets to `1` in its own process
 * when its unit asks for segments as it reads them (`fetch`), which the
 * runner's manifest openers read — east-c's, for east-c and east-py alike. A
 * host never sets it for a runner: e3 strips it from every runner it starts,
 * so only a unit turns it on.
 */
export const FETCH_SEGMENTS_ENV = "E3_FETCH_SEGMENTS";

/**
 * Where a unit's output goes, by the kind of output it is.
 *
 * @remarks
 * A `value` is what a program returns. Every other kind is emitted: the
 * program's trailing parameter is `emit`, whose signature the kind fixes — `(T)
 * -> Null`, or `(K, V) -> Null` for a dict and for changes — and the parts it
 * emits combine the way the kind says, whichever unit emitted them.
 *
 * Frozen (*Frozen wires*, `WIRE_MIGRATION.md`): no kind changes, in what it
 * holds or what it means, and a new one is named to sort last.
 */
export const UnitOutputType = VariantType({
  /** The program's result, written to this file: a collection as a manifest
   *  directory there, anything else as one blob. */
  value: StringType,
  /** Elements emitted in order, written through the Writer as the manifest
   *  directory `<dir>/0.beast2`. */
  array: StringType,
  /** Elements emitted in any order, sorted and written as the manifest
   *  directory `<dir>/0.beast2`: the empty one when none was emitted. Equal
   *  elements collapse. Where the RunSorter closes more than one run they are
   *  kept beside the output, in `<dir>.runs/`, merged into it in run order, and
   *  removed. No more than `RUN_MERGE_FAN_IN` are read at once: more are merged
   *  in rounds, each round's consecutive runs in groups of that many. */
  set: StringType,
  /** Entries emitted in any order, sorted and written like a set's. Equal keys
   *  fold with `merge`, an IR file of a `(K, V, V) -> V` function, in the order
   *  they were emitted — within a run as the RunSorter groups them, then across
   *  runs in run order, so it must be associative; without it a repeated key is
   *  refused. */
  dict: StructType({ dir: StringType, merge: OptionType(StringType) }),
  /** Entries that are no table's rows: changes to one, or what a later step of
   *  the unit makes one of. Sorted and written as a dict's are, of any length:
   *  every other collection a unit writes refuses an element of more than
   *  `ELEMENT_MAX_BYTES`. */
  changes: StructType({ dir: StringType, merge: OptionType(StringType) }),
  /** Emitted values folded with `combine`, an IR file of a `(T, T) -> T`
   *  function, starting at `zero`, a file holding a value; the result is
   *  written to `path` as a `value` is. */
  fold: StructType({ path: StringType, zero: StringType, combine: StringType }),
});
export type UnitOutputType = typeof UnitOutputType;
export type UnitOutput = ValueTypeOf<typeof UnitOutputType>;

/**
 * How a run unit's collection inputs are read.
 *
 * @remarks
 * `lazy` opens each Array, Set and Dict input over its file and decodes a
 * segment at a time as the program reads it: its size, a keyed read and the
 * `$.for` loop decode only the segments they reach, and an operation the
 * runner cannot serve so decodes the input whole, once, when it first needs
 * it. `whole` decodes every input before the program runs, which suits a
 * program that reads most of an input at random: lazily, a runner keeps only
 * the segments it decoded last, and a read beyond them decodes its segment
 * again. A value that is not a collection, and a collection whose elements
 * hold a Ref or a function, is decoded whole either way. The program's result
 * is the same either way: only the memory and the time it takes differ.
 *
 * Frozen (*Frozen wires*, `WIRE_MIGRATION.md`): neither changes what it means,
 * and a new one is named to sort last.
 */
export const UnitDecodeType = VariantType({
  /** Each collection input opened over its file, a segment decoded as the
   *  program reaches it. */
  lazy: NullType,
  /** Every input decoded whole before the program runs. */
  whole: NullType,
});
export type UnitDecodeType = typeof UnitDecodeType;
export type UnitDecode = ValueTypeOf<typeof UnitDecodeType>;

/**
 * Where a patch job's operations are.
 *
 * @remarks
 * A `file` holds one collection's operations. A `delta` holds the changes to
 * many: a Dict whose keys are a variant with a case, an **arm**, for each
 * collection, and whose values are a variant of the same cases, each the
 * operation under its key. A Dict's keys are in order and a variant's order by
 * case first, so an arm is one run of the delta, which a job finds by the
 * manifest's fences: it reads the segments that hold its arm and no other.
 */
export const UnitPatchOpsType = VariantType({
  /** The operations, a Dict over the base's keys in key order: a blob or a
   *  manifest directory, staged whole. */
  file: StringType,
  /**
   * The changes one arm of a delta holds.
   *
   * An arm's key may say whose change it is, its **source**: by its case, where
   * the key is a variant; or by its last field `k`, where it is a struct — by
   * that field's case, or by its value where it is a String. A String `k` is no
   * part of the base's key where it is asked for as a source: the changes a job
   * takes by it, or adds up over it, are given their keys with `k` null. A job
   * that names no source and does not sum takes the arm's keys as they stand.
   */
  delta: StructType({
    /** The delta: a manifest directory. */
    delta: StringType,
    /** The arm whose changes the job applies. */
    arm: StringType,
    /** Whose changes, where the arm's keys say; without it, every change of the
     *  arm. */
    source: OptionType(StringType),
    /** Whether the changes that differ only in their source are added up, field
     *  by field, into one: what several sources' changes come to in a total of
     *  them all. A sum that comes to nothing is left out. The arm's key ends in
     *  a String `k`, the job names no `source`, and it has a `fold`, whose
     *  change is a struct of Integers. */
    sum: BooleanType,
  }),
});
export type UnitPatchOpsType = typeof UnitPatchOpsType;
export type UnitPatchOps = ValueTypeOf<typeof UnitPatchOpsType>;

/** One step of a unit's work. */
export const UnitStepType = VariantType({
  /** Evaluate `program`, an IR file, on `inputs`, one file per parameter —
   *  a blob or a manifest directory — read as `decode` says, and write
   *  `output`. Frozen (*Frozen wires*, `WIRE_MIGRATION.md`): it gains no
   *  field, and none changes. */
  run: StructType({
    program: StringType,
    inputs: ArrayType(StringType),
    output: UnitOutputType,
    decode: UnitDecodeType,
  }),
  /**
   * Assemble `parts` of one output kind into one: sorted set, dict or changes
   * parts merged into one, `<dir>/0.beast2`, with a key that several parts hold
   * collapsed or folded in part order, in rounds kept in `<dir>.runs/` where
   * there are more than are read at once; or fold partials folded in order,
   * starting at `zero`. `range` is a file holding `{from: Option<K>, to:
   * Option<K>}` over the parts' key type, and limits the merge to the keys in
   * `[from, to)`. An array's parts never need a unit, and a value has none.
   * Frozen as a `run` is.
   */
  merge: StructType({ parts: ArrayType(StringType), range: OptionType(StringType), output: UnitOutputType }),
  /**
   * Take in `input`, a delivered beast2 file of an Array, Set or Dict — named
   * where it lies, by an absolute path or one relative to the unit — as the
   * Writer writes it: the manifest directory `output`. `type` is a file holding
   * the declared type, an `EastTypeValue` blob, which the delivery's header
   * must name. `segments` limits the unit to the delivery's segments `[from,
   * to)`, by its index, for a piece of a large one. Rows are read a segment at
   * a time, and each segment is either the Writer's bytes, carried as they
   * stand, or read and written again.
   */
  intake: StructType({
    input: StringType,
    type: StringType,
    segments: OptionType(StructType({ from: IntegerType, to: IntegerType })),
    output: StringType,
  }),
  /**
   * Apply operations to stored collections, each job to one: the collection
   * `applyFor` gives for the job's base and its ops, written as the Writer
   * writes that value, segment for segment.
   *
   * A job reads the segments of its base its ops land in — each the segment
   * whose fence is the greatest at or below an op's key, the first for a key
   * below every fence — and a segment beside one of those where the cut rule
   * must look inside it; every other segment is carried into the result by
   * its manifest entry, unread, and need not be staged. Its output is sparse:
   * the result's manifest at `output`, and in `<output>.segments/` exactly the
   * segments it names that the base's manifest does not; every other entry
   * names a segment of the base. It writes no header object: the result's is
   * the base's.
   *
   * Jobs are independent, and a runner runs at most the unit's `threads` at
   * once; what a job writes depends on neither. The patch ends `ok` once every
   * job has written its output, and otherwise as the first job, in the order
   * of `jobs`, that did not: `conflict` when it refused its ops, and `failed`
   * for anything else. A patch that does not end `ok` leaves no job's
   * manifest. It calls no platform function: a unit that only patches names no
   * platforms, and a fold that calls one is refused.
   *
   * A delta's cases that begin with `$` are not collections: each holds, under
   * a String, why the write is refused. A patch given a delta that holds one
   * ends `refused` before any job is begun, with the last such case and its
   * first String.
   *
   * A job whose delta holds no change of its arm and source, or whose sums all
   * come to nothing, reads nothing more, not its base, writes nothing, and is
   * one of the step's `unchanged` in the unit's result. The jobs are named
   * before the delta is written, so the jobs of a delta that do not `sum` must
   * between them take every change it holds, each once: a change none takes ends
   * the patch `failed`, once every job has done its work and before any manifest
   * is written. A patch whose jobs over a delta all sum applies its totals
   * alone, and is not held to that.
   */
  patch: StructType({
    jobs: ArrayType(StructType({
      /** The collection to change: a Set's or a Dict's manifest, under the
       *  Writer's cut rule and header, its segments in
       *  `<base>.segments/`. */
      base: StringType,
      /** The operations, by the base's keys in key order. For a `Dict<K, V>`
       *  base each a `Variant{delete: V, insert: V, update: PatchType(V)}`, and
       *  for a `Set<K>` a `Variant{delete: Null, insert: Null}`: what a patch of
       *  the base holds. With `fold`, the change `A` it takes, which an arm of a
       *  delta holds as the value of a variant of one case. */
      ops: UnitPatchOpsType,
      /** An IR file of a `(K, Option<V>, A) -> Option<V>` function the ops
       *  are folded with, in place of patch operations: given a key, the value
       *  the base holds under it and the key's change, it returns the value
       *  the key holds after, `none` leaving it absent. A Dict's only. */
      fold: OptionType(StringType),
      /** Where the job writes the result's manifest. */
      output: StringType,
    })),
  }),
});
export type UnitStepType = typeof UnitStepType;
export type UnitStep = ValueTypeOf<typeof UnitStepType>;

/**
 * What a unit does: one step, or several in order.
 *
 * @remarks
 * A new kind of work is named to sort last, and one no longer used stays, as
 * `Never` (*Frozen wires*, `WIRE_MIGRATION.md`).
 */
export const UnitWorkType = VariantType({
  ...UnitStepType.cases,
  /**
   * Steps done in order, in one process, each begun once the one before it has
   * ended `ok`; the first that does not ends the unit, and no later one is
   * begun. A step reads by path what an earlier one wrote.
   *
   * A file that several `run` steps name as an input, at one type and read one
   * way, is opened once: the later steps are given the value the first opened,
   * with the segments its pager holds, so what one step decoded the next does
   * not decode again. It is let go once the last step that reads it has ended.
   */
  steps: ArrayType(UnitStepType),
});
export type UnitWorkType = typeof UnitWorkType;
export type UnitWork = ValueTypeOf<typeof UnitWorkType>;

/**
 * The steps of a unit's work, in order: the one it is, or each of its `steps`.
 *
 * @param work - the unit's work
 * @returns the steps
 *
 * @example
 * ```ts
 * unitSteps(variant("steps", [run, patch]));  // [run, patch]
 * unitSteps(run);                             // [run]
 * ```
 */
export function unitSteps(work: UnitWork): readonly UnitStep[] {
  return work.type === "steps" ? work.value : [work];
}

/**
 * A unit of work for a runner: what `exec` reads, as {@link encodeUnit} writes
 * it.
 *
 * @remarks
 * Frozen (*Frozen wires*, `WIRE_MIGRATION.md`): it gains a field only in a
 * release that no earlier runner is to read a unit of.
 *
 * @example
 * ```ts
 * const unit: Unit = {
 *   work: variant("run", {
 *     program: "program.beast2",
 *     inputs: ["sales.beast2"],
 *     output: variant("dict", { dir: "out", merge: some("add.beast2") }),
 *     decode: variant("lazy", null),
 *   }),
 *   platforms: [],
 *   threads: 1n,
 *   fetch: false,
 *   result: "result.beast2",
 * };
 * writeFileSync("unit.beast2", encodeUnit(unit));
 * // east-node exec unit.beast2
 * ```
 */
export const UnitType = StructType({
  /** The work. */
  work: UnitWorkType,
  /** The platform packages the platform calls of its programs need, named as
   *  the runner that executes the unit names them. A unit that only patches
   *  names none. */
  platforms: ArrayType(StringType),
  /** The threads the runner may use, its own pools included: one frames every
   *  output inline. */
  threads: IntegerType,
  /** Whether the host places the segments of the collections the unit reads
   *  as the runner asks for them: a segment file of a staged manifest may be
   *  absent, and the runner asks for it (see the module's description). */
  fetch: BooleanType,
  /** Where the runner writes its {@link UnitResultType}. */
  result: StringType,
});
export type UnitType = typeof UnitType;
export type Unit = ValueTypeOf<typeof UnitType>;

/** `type` with the cases `value` needs: none after its own, and `Never` for those before. A list's
 *  elements keep their whole type: of a unit's, that is `steps`, which only records write. */
function cutTo(type: EastType, value: unknown): EastType {
  if (type.type === "Struct") {
    const held = value as Record<string, unknown>;
    return StructType(Object.entries(type.fields).map(([name, field]) => [name, cutTo(field as EastType, held[name])] as const));
  }
  if (type.type !== "Variant") return type;
  const held = value as variant<string, unknown>;
  const cases = variantCases(type);
  const at = cases.findIndex(([name]) => name === held.type);
  return VariantType(Object.fromEntries(cases.slice(0, at + 1).map(([name, payload], i) => [name, i === at ? cutTo(payload as EastType, held.value) : NeverType])));
}

/**
 * Encodes a unit as the file a runner's `exec` reads.
 *
 * @param unit - The unit
 * @returns The file's bytes: a beast2 blob of the unit, under {@link UnitType}
 *   cut to the cases the unit holds
 *
 * @remarks
 * The file names nothing that sorts after what the unit holds, so an earlier
 * runner reads it: a reader takes a blob whose variants hold the first cases of
 * its own, with `Never` for any of them (beast2's `SPEC.md`, *Decoding
 * algorithm*). Encoded under the whole of `UnitType` a unit would name every
 * kind of work and of output there is, and a runner that lacks one would refuse
 * it. A unit of several `steps` may still be refused so, since its list names
 * every kind of step: only records write one, on a runner of the host's release.
 *
 * @example
 * ```ts
 * const unit: Unit = {
 *   work: variant("merge", { parts: ["a.beast2", "b.beast2"], range: none, output: variant("set", "out") }),
 *   platforms: [],
 *   threads: 1n,
 *   fetch: false,
 *   result: "result.beast2",
 * };
 * writeFileSync("unit.beast2", encodeUnit(unit));
 * ```
 */
export function encodeUnit(unit: Unit): Uint8Array {
  return encodeBeast2For(cutTo(UnitType, unit))(unit);
}

/**
 * How a unit ended.
 *
 * @remarks
 * Frozen (*Frozen wires*, `WIRE_MIGRATION.md`), {@link LocationType} with it:
 * no outcome changes, in what it holds or what it means. A new one may be
 * added.
 */
export const UnitOutcomeType = VariantType({
  /** Every output was written. */
  ok: NullType,
  /** The unit failed: its message, and its source locations innermost first,
   *  as the program's source map gives them — empty when no East code was
   *  running. */
  failed: StructType({ message: StringType, locations: ArrayType(LocationType) }),
  /**
   * A patch job refused its ops: an operation the collection it lands on
   * disagrees with — the conflict `applyFor` raises, in its words — or an
   * error the job's fold raised. `job` is the job's place in its step's
   * `jobs`; the conflict is the first in that job's key order. `locations` are
   * the fold's, innermost first, and empty when no East code was running.
   *
   * A conflict is a stale write, which its caller may make again over the
   * collection as it now stands; a failure is not.
   */
  conflict: StructType({ job: IntegerType, message: StringType, locations: ArrayType(LocationType) }),
  /**
   * The delta a patch was given refuses the write itself: its program found it
   * was not to be made, and emitted why in place of changes. `case` is the
   * delta's case that says so, whose name begins with `$`, and `message` what it
   * says.
   */
  refused: StructType({ case: StringType, message: StringType }),
});
export type UnitOutcomeType = typeof UnitOutcomeType;
export type UnitOutcome = ValueTypeOf<typeof UnitOutcomeType>;

/**
 * The status a runner's `exec` exits with when a patch was refused: an outcome
 * of `conflict` or `refused`.
 *
 * @remarks
 * A host that keeps only a process's exit status can so tell a change that does
 * not fit the collection it was made for from a unit that failed. 1 is a unit
 * that failed, 2 one that could not be read or whose result could not be
 * written, and 3 is what Windows gives a program that aborts.
 */
export const UNIT_REFUSED_EXIT_CODE = 4;

/** The exit code of a runner that could not read its unit, or could not write its result. It leaves none. */
export const UNIT_LOST_EXIT_CODE = 2;

/**
 * The status a runner's `exec` exits with for how its unit ended.
 *
 * @param outcome - How the unit ended
 * @returns 0 for `ok`, 1 for `failed`, and {@link UNIT_REFUSED_EXIT_CODE} for
 *   `conflict` and `refused`
 *
 * @example
 * ```ts
 * unitExitCode(variant("ok", null)); // 0
 * unitExitCode(variant("refused", { case: "$conflict", message: "row 7 is not as it was" })); // 4
 * ```
 */
export function unitExitCode(outcome: UnitOutcome): number {
  switch (outcome.type) {
    case "ok": return 0;
    case "failed": return 1;
    case "conflict":
    case "refused": return UNIT_REFUSED_EXIT_CODE;
  }
}

/**
 * Formats what a host writes to a unit's stderr for how the unit ended.
 *
 * @param outcome - How the unit ended
 * @returns The report's lines, joined by newlines with none after the last;
 *   `null` for an `ok` outcome, which writes nothing
 *
 * @remarks
 * A failure's message follows `Error: `, and a conflict's follows
 * `Conflict: job <n>: `, naming the job whose ops its base refused. Each source
 * location then has a line of its own, `  at <file>:<line>:<column>`, innermost
 * first. A refusal's message follows `Refused: <case>: `, and has no location.
 * east-node's `exec` and a browser's unit server write this; east-c and
 * east-py write the same lines, which the runner corpus holds each to.
 *
 * @example
 * ```ts
 * const outcome: UnitOutcome = variant("conflict", {
 *   job: 0n,
 *   message: 'Cannot insert key "a" - key already exists with value 1',
 *   locations: [],
 * });
 * unitOutcomeReport(outcome);
 * // 'Conflict: job 0: Cannot insert key "a" - key already exists with value 1'
 * ```
 */
export function unitOutcomeReport(outcome: UnitOutcome): string | null {
  if (outcome.type === "ok") return null;
  if (outcome.type === "refused") return `Refused: ${outcome.value.case}: ${outcome.value.message}`;
  const integer = printFor(IntegerType);
  const { message, locations } = outcome.value;
  const head = outcome.type === "conflict" ? `Conflict: job ${integer(outcome.value.job)}: ${message}` : `Error: ${message}`;
  return [head, ...locations.map((l) => `  at ${l.filename}:${integer(l.line)}:${integer(l.column)}`)].join("\n");
}

/** Where a step's time went, in milliseconds. Frozen as its
 *  {@link UnitResultType} is. */
export const UnitTimingsType = StructType({
  /** Loading the program, the platforms and the inputs. */
  load: FloatType,
  /** Compiling the program and the functions its output folds with. */
  compile: FloatType,
  /** Running the program, merging the parts, taking the delivery in, or
   *  patching. */
  execute: FloatType,
  /** Finishing the output. */
  output: FloatType,
});
export type UnitTimingsType = typeof UnitTimingsType;
export type UnitTimings = ValueTypeOf<typeof UnitTimingsType>;

/** What one step of a unit came to, besides how it ended. Frozen as its
 *  {@link UnitResultType} is. */
export const UnitStepResultType = StructType({
  /** Where its time went. */
  timings: UnitTimingsType,
  /** A patch's jobs that had nothing to apply, by their places in its `jobs`,
   *  ascending: the delta each reads holds no change of its arm and source, or
   *  its sums all come to nothing, so the job wrote nothing, and its base stands
   *  as it was. Empty for any other step, and for one that did not end `ok`. A
   *  host takes a job's manifest from its output, and reads one that is missing
   *  as lost unless the job is here. */
  unchanged: ArrayType(IntegerType),
});
export type UnitStepResultType = typeof UnitStepResultType;
export type UnitStepResult = ValueTypeOf<typeof UnitStepResultType>;

/**
 * What a runner reports for a unit, written where the unit's `result` says.
 *
 * @remarks
 * The runner exits 0 when the outcome is `ok`, 1 when it is `failed`, and
 * {@link UNIT_REFUSED_EXIT_CODE} when it is `conflict` or `refused`
 * ({@link unitExitCode}). It exits {@link UNIT_LOST_EXIT_CODE}, leaving no
 * result, when the unit cannot be read or its result cannot be written: the unit
 * has not failed, and a task's execution is recorded as an error. A function call
 * that runs whole has no such answer, and is told as failed, with that exit code.
 * Any other exit, or an exit of 0, 1 or {@link UNIT_REFUSED_EXIT_CODE} with no
 * result, is a crash.
 * Two runners agree on a unit when their outcomes are equal, they began as many
 * steps, and each step's `unchanged` are equal: `peakBytes` and `timings` are
 * measurements.
 *
 * Frozen (*Frozen wires*, `WIRE_MIGRATION.md`): it gains only fields that can be
 * empty, where empty means what the result meant without them.
 */
export const UnitResultType = StructType({
  /** How the unit ended: as the last step it began did. */
  outcome: UnitOutcomeType,
  /** The process's peak resident memory: VmHWM on Linux, `ru_maxrss`
   *  elsewhere; 0 from a host that does not measure memory, as a browser
   *  does not. */
  peakBytes: IntegerType,
  /** What each step it began came to, in order: one that did not end `ok` is
   *  the last. A unit that failed before its first step began none. */
  steps: ArrayType(UnitStepResultType),
});
export type UnitResultType = typeof UnitResultType;
export type UnitResult = ValueTypeOf<typeof UnitResultType>;
