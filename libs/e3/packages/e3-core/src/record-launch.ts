/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's delta applied in the launch that ran its program: what a runner
 * does between the two units, whatever it runs them on (#1990).
 *
 * The program leaves its delta in the launch's directory. Which collection of
 * the record each change goes to is the record's own rule, and is read off the
 * delta here as the process reads it (`routeDelta`, `routeCompositeDelta` in
 * `record-apply.ts`); but each collection's changes are written to a file, the
 * operations of one job of a `patch` unit, and the runner applies them. The
 * jobs' manifests are then the record's, or the first job's refusal is the
 * record's refusal, in the class and the words the process gives it.
 *
 * The launch answers only what it is sure the process would. A delta that
 * opens with a refusal is refused before any unit runs. Anything else that
 * stops the routing — a change to a source no mutation may write, a target the
 * record does not hold, a collection an older e3 cut, sources' changes whose
 * sum no Integer holds — leaves the delta to the process (`left`), which
 * applies it from the start and so refuses the same thing it would have
 * refused first.
 *
 * A program may instead emit one collection's operations, already told apart
 * from every other's: its output is then the job's operations as it lies, and
 * nothing here reads a change of it (`routeCollection`).
 *
 * A write then takes what its delta left from one door whichever applied it
 * ({@link appliedDelta}).
 *
 * Every runner that applies a delta in its program's launch says so the same
 * way too: what its launch is given and tells ({@link launchMutation}), the
 * line its log has of a delta it left ({@link leftToProcess}), and how the
 * delta and what the patch wrote are stored together ({@link storedBeside}).
 *
 * Portable: where the launch keeps its files is its host's
 * ({@link MutationFiles}): a directory on this machine for a local runner
 * (`execution/mutation-launch.ts`), and memory for one whose units run in this
 * process or a browser's workers (`execution/mutation-memory.ts`).
 *
 * @packageDocumentation
 */

import {
  Beast2ManifestWriter,
  DictType,
  decodeBeast2ElementsFor,
  decodeCollectionManifest,
  dictPatchOpsType,
  fromEastTypeValue,
  isTypeValueEqual,
  none,
  patchBeast2LanderFor,
  printFor,
  printType,
  segmentKeyTypeOf,
  setPatchOpsType,
  some,
  toEastTypeValue,
  type CollectionManifest,
  type EastType,
  type EastTypeValue,
} from '@elaraai/east';
import { RecordSummaryTotalsType } from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import type {
  CollectionTarget, LaunchTargets, LaunchWritten, MutationApply, MutationResult, MutationSpec, MutationTargets, MutationWritten,
  TaskExecuteOptions, TaskResult, TaskRunner,
} from './execution/interfaces.js';
import type { PatchJob } from './execution/unit-forms.js';
import { isIntegerChange, summaryFold } from './record-fold.js';
import {
  DeltaConflictError,
  DeltaCursor,
  ExternalSourceWriteError,
  SummaryIntegrityError,
  addedBy,
  applyCompositeDeltaEntries,
  applyDeltaEntries,
  applyOperations,
  checkLeadingRefusals,
  compositeWritten,
  deltaEntries,
  readDelta,
  routeCompositeDelta,
  routeDelta,
  type CompositeDeltaRouted,
  type DeltaEntry,
  type DeltaTargetRun,
  type DeltaTargetWriter,
} from './record-apply.js';
import { manifestCutElsewhere } from './store-collection.js';
import type { StorageBackend } from './storage/interfaces.js';

/** How many of a job's files are written at once, and not yet settled. */
const WRITES_AHEAD = 16;

/**
 * Where a launch keeps the files its units name.
 */
export interface MutationFiles {
  /**
   * Keeps a file.
   *
   * @param name - Its name, relative to the launch's directory: a file there,
   *   or one in a directory beside it, `<file>.segments/<hash>.beast2`
   * @param bytes - What it holds
   */
  write(name: string, bytes: Uint8Array): void | Promise<void>;
}

/** The delta a mutation's program left in its launch. */
export interface LaunchDelta {
  /** The file its manifest is, relative to the launch's directory. */
  readonly file: string;
  /** Its manifest's bytes. */
  readonly manifest: Uint8Array;
  /**
   * Reads one of its segments.
   *
   * @param hash - The segment, as the manifest names it
   * @returns Its bytes
   */
  segment(hash: string): Promise<Uint8Array>;
}

/** One collection of the record a launch's patch unit changes. */
export interface MutationJob {
  /** The target, as a refusal names it. */
  readonly target: string;
  /** The collection it changes: its manifest's hash, which the launch places
   *  at {@link PatchJob.base}, and the manifest. */
  readonly base: { readonly stored: string; readonly manifest: CollectionManifest };
  /** The segments of it the operations land in, in order: what the job reads
   *  before anything else of it. `null` where nothing here read the operations:
   *  a runner that can wait for a segment asks for them itself, and a host
   *  whose units cannot finds them first ({@link landingSegments}). */
  readonly lands: readonly string[] | null;
  /** The job, whose operations and fold are written. */
  readonly job: PatchJob;
}

/** A mutation's delta, routed to the collections it changes. */
export type RoutedMutation =
  /** Nothing is left to run: it changes nothing, it is refused, or it is left
   *  to the process. */
  | { readonly answer: MutationApply }
  /** A patch unit is to run these jobs, in this order. */
  | {
    readonly jobs: readonly MutationJob[];
    /**
     * The answer where a job refused its operations (the unit's `conflict`).
     *
     * @param job - The job's place among the jobs
     * @param message - Its refusal
     * @returns The record's refusal
     */
    refused(job: number, message: string): MutationApply;
    /**
     * The answer once every job's output is stored.
     *
     * @param manifests - Each job's manifest, in the jobs' order
     * @returns The record's manifests
     */
    stored(manifests: readonly string[]): MutationApply;
  };

/** A job as it is routed, with what orders it among the others. */
interface Routing extends MutationJob {
  /** Whether it is a composite summary's `merged`. */
  readonly merged: boolean;
}

/**
 * Routes a mutation's delta to a patch unit's jobs, writing each job's
 * operations, and its fold where it has one, to the launch's files.
 *
 * @remarks
 * The jobs are in the order the process writes the same targets in, a
 * composite summary's sources before their `merged`, so the unit's first
 * refusal is the one the process raises first.
 *
 * Holds a segment of the delta and one of each job's operations being written,
 * and reads of the store only the manifests of the collections the delta
 * changes.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param targets - What the delta is applied to
 * @param delta - The delta, or `null` where its program emitted nothing
 * @param files - Where the launch keeps its files
 * @returns The jobs, or the answer where there is nothing to run
 *
 * @example
 * ```ts
 * const routed = await routeMutation(storage, repo, targets, delta, { write: (name, bytes) => { files.set(name, bytes); } });
 * if ('answer' in routed) return routed.answer;
 * const unit = patchUnitOf(routed.jobs.map(({ job }) => job), 1, false);
 * ```
 */
export async function routeMutation(
  storage: StorageBackend,
  repo: string,
  targets: LaunchTargets,
  delta: LaunchDelta | null,
  files: MutationFiles,
): Promise<RoutedMutation> {
  if (delta === null) return { answer: { kind: 'applied', written: unchanged(targets) } };
  const left = (err: unknown): RoutedMutation => ({ answer: { kind: 'left', why: err instanceof Error ? err.message : String(err) } });
  if (targets.kind === 'collection') {
    try {
      return await routeCollection(storage, repo, targets, delta, files);
    } catch (err) {
      return left(err);
    }
  }

  let cursor: DeltaCursor;
  try {
    const { type, entries } = decodeCollectionManifest(delta.manifest);
    cursor = new DeltaCursor(readDelta('the delta', type, entries.length, (i) => delta.segment(entries[i]!.hash)));
    await checkLeadingRefusals(cursor);
  } catch (err) {
    if (err instanceof ExternalSourceWriteError) return { answer: { kind: 'refused', refusal: 'external', message: err.message } };
    if (err instanceof DeltaConflictError) return { answer: { kind: 'refused', refusal: 'conflict', message: err.message } };
    return left(err);
  }

  const begun: Routing[] = [];
  const write: DeltaTargetWriter<Routing> = (run, ops) => {
    const { taken, routing, written } = writeJob(run, ops, begun.length, files);
    begun.push(routing);
    return { taken, written };
  };
  let plain: Map<string, Routing> | undefined;
  let composite: CompositeDeltaRouted<Routing> | undefined;
  try {
    if (targets.kind === 'plain') plain = await routeDelta(storage, repo, targets.targets, cursor, write);
    else composite = await routeCompositeDelta(storage, repo, targets.state, cursor, targets.allowed, write);
  } catch (err) {
    return left(err);
  }

  // As the process raises them: a target's jobs together, where the first of
  // them began, and a summary's merged after its sources
  const began = new Map<string, number>();
  begun.forEach(({ target }, i) => { if (!began.has(target)) began.set(target, i); });
  const jobs = [...begun].sort((a, b) => began.get(a.target)! - began.get(b.target)! || Number(a.merged) - Number(b.merged));

  const answer = (manifests: readonly string[]): MutationApply => {
    const of = new Map(jobs.map((job, i) => [job, manifests[i]!]));
    const manifestsOf = (written: ReadonlyMap<string, Routing>): Map<string, string> => new Map([...written].map(([name, job]) => [name, of.get(job)!]));
    if (plain !== undefined) return { kind: 'applied', written: { kind: 'plain', targets: manifestsOf(plain) } };
    const { state } = targets as Extract<MutationTargets, { kind: 'composite' }>;
    return {
      kind: 'applied',
      written: {
        kind: 'composite',
        result: compositeWritten(state, {
          sources: manifestsOf(composite!.sources),
          indexes: new Map([...composite!.indexes].map(([name, { sources, merged }]) =>
            [name, { sources: manifestsOf(sources), ...(merged !== undefined && { merged: of.get(merged)! }) }])),
        }),
      },
    };
  };
  if (jobs.length === 0) return { answer: answer([]) };
  return {
    jobs,
    refused: (at, message) => {
      const { target, job } = jobs[at]!;
      return { kind: 'refused', refusal: job.fold.type === 'some' ? 'integrity' : 'conflict', message: `${target}: ${message}` };
    },
    stored: answer,
  };
}

/** What a program that emits nothing leaves. */
function unchanged(targets: LaunchTargets): LaunchWritten {
  switch (targets.kind) {
    case 'plain': return { kind: 'plain', targets: new Map() };
    case 'composite': return { kind: 'composite', result: { sources: new Map(), indexes: new Map() } };
    case 'collection': return { kind: 'collection', manifest: targets.base };
  }
}

/**
 * The one job of a program that emitted a collection's operations: its output
 * is the job's operations as it lies, so none of it is read here but the type
 * its manifest names.
 *
 * @throws {Error} When the operations are not the collection's: the launch
 *   leaves them, and the process refuses them in its own words.
 */
async function routeCollection(
  storage: StorageBackend,
  repo: string,
  { target, base, summary }: CollectionTarget,
  delta: LaunchDelta,
  files: MutationFiles,
): Promise<RoutedMutation> {
  const segments = await DatasetSegments.open(storage, repo, base);
  const { keyType, opsType } = operationsOf(target, segments, summary);
  const { type } = decodeCollectionManifest(delta.manifest);
  if (!isTypeValueEqual(type, toEastTypeValue(opsType))) {
    throw new Error(`the changes to '${target}' are ${printType(fromEastTypeValue(type))}, and it takes ${printType(opsType)}`);
  }
  let fold: PatchJob['fold'] = none;
  if (summary) {
    fold = some('fold-0.beast2');
    await files.write(fold.value, summaryFold(keyType).ir);
  }
  return {
    jobs: [{
      target,
      base: { stored: segments.hash, manifest: segments.manifest },
      lands: null,
      job: { base: 'base-0.beast2', ops: delta.file, fold, output: 'patched-0.beast2' },
    }],
    refused: (_at, message) => ({ kind: 'refused', refusal: summary ? 'integrity' : 'conflict', message: `${target}: ${message}` }),
    stored: ([manifest]) => ({ kind: 'applied', written: { kind: 'collection', manifest: manifest! } }),
  };
}

/**
 * The segments of a collection a program's operations land in, in order: what
 * a host stages before a unit that cannot wait for one runs, where the
 * operations were not read as they were routed ({@link MutationJob.lands}).
 *
 * @param delta - The operations, as the program left them
 * @param base - The collection's manifest
 * @returns The segments
 */
export async function landingSegments(delta: LaunchDelta, base: CollectionManifest): Promise<string[]> {
  const { type, entries } = decodeCollectionManifest(delta.manifest);
  const landing = patchBeast2LanderFor(base.type)(base.entries);
  const lands: string[] = [];
  let landed: number | null = null;
  for (const { hash } of entries) {
    for await (const element of decodeBeast2ElementsFor(type)([await delta.segment(hash)])) {
      const segment = landing((element as readonly [unknown, unknown])[0]);
      if (segment === null || segment === landed) continue;
      lands.push(base.entries[segment]!.hash);
      landed = segment;
    }
  }
  return lands;
}

/**
 * What a launch applies its program's delta to, and who hears how that ended:
 * what a runner gives a mutation's execution, and no other.
 */
export interface MutationLaunch {
  /** What the delta is applied to. */
  readonly targets: LaunchTargets;
  /**
   * Told how the delta was applied, once the execution is recorded a success.
   *
   * @param executionId - The execution whose delta it is
   * @param apply - How it was applied
   */
  answered(executionId: string, apply: MutationApply): void;
}

/**
 * What a launch came to: an execution that ended with its patch unit, or its
 * answer, given by `store` once the patch has run. Where the delta was
 * applied, that stores what the unit wrote.
 */
export type LaunchedPatch<E> = { readonly ended: E } | { readonly store: () => Promise<MutationApply> };

/**
 * Runs a mutation's program through a runner that applies what it emits in the
 * same launch, and answers as `TaskRunner.executeMutation` does.
 *
 * @remarks
 * The delta is left, with why, where the launch told nothing of it: its
 * program did not succeed, its execution was served from the cache, or it ran
 * where no launch applies a delta. What a launch told is taken by its
 * execution, since a runner may run the program and then answer with an
 * attempt it made elsewhere.
 *
 * @param spec - The program, its inputs, and what its delta is applied to
 * @param execute - Executes the program, its launch given what to apply to and
 *   whom to tell
 * @returns The program's execution, and how its delta was applied
 *
 * @example
 * ```ts
 * executeMutation(storage, spec, options) {
 *   return launchMutation(spec, (launch) => this.run(storage, spec.taskHash, spec.inputHashes, options, launch));
 * }
 * ```
 */
export async function launchMutation(spec: MutationSpec, execute: (launch: MutationLaunch) => Promise<TaskResult>): Promise<MutationResult> {
  const applies = new Map<string, MutationApply>();
  const execution = await execute({ targets: spec.targets, answered: (executionId, apply) => { applies.set(executionId, apply); } });
  const why = execution.state !== 'success' ? 'its program did not succeed'
    : execution.cached ? "its program's execution was served from the cache"
      : 'its program ran where no launch applies what it emits';
  return { execution, apply: applies.get(execution.executionId) ?? { kind: 'left', why } };
}

/**
 * Runs a program and applies what it emits, in one launch where the runner has
 * one for it: a runner that applies nothing runs the program, and leaves what
 * it emits.
 *
 * @param storage - Storage backend
 * @param runner - The runner
 * @param spec - The program, its inputs, and what its output is applied to
 * @param options - The execution's options
 * @returns The program's execution, and how what it emitted was applied, which
 *   {@link appliedDelta} takes
 */
export async function executeLaunch(
  storage: StorageBackend,
  runner: Pick<TaskRunner, 'execute' | 'executeMutation'>,
  spec: MutationSpec,
  options?: TaskExecuteOptions,
): Promise<MutationResult> {
  if (runner.executeMutation !== undefined) return runner.executeMutation(storage, spec, options);
  return {
    execution: await runner.execute(storage, spec.taskHash, spec.inputHashes, options),
    apply: { kind: 'left', why: 'the program ran where no launch applies what it emits' },
  };
}

/**
 * What an execution's log says where its launch left the delta.
 *
 * @param why - Why it did
 * @returns The line
 */
export function leftToProcess(why: string): string {
  return `the launch did not apply the delta, so e3 applies it in its own process: ${why}`;
}

/**
 * Waits for an execution's output to be stored and, where it is a delta its
 * launch applied, for what the patch wrote to be stored beside it.
 *
 * @remarks
 * A failure of either is raised once both have settled, so neither is still at
 * work on the launch's files after.
 *
 * @param storing - The output, being stored
 * @param launched - What its launch came to, or `null` for an execution that
 *   is no mutation's
 * @returns The output's hash, and how the delta was applied
 * @throws Whatever storing either throws: the output's first.
 */
export async function storedBeside(
  storing: Promise<string>,
  launched: { readonly store: () => Promise<MutationApply> } | null,
): Promise<{ outputHash: string; applied: MutationApply | undefined }> {
  const applying = launched?.store();
  await Promise.allSettled([storing, applying]);
  return { outputHash: await storing, applied: await applying };
}

/** The manifests a delta left of the targets it was applied to. */
export type WrittenOf<T extends LaunchTargets> = Extract<LaunchWritten, { kind: T['kind'] }>;

/**
 * What a mutation's delta left of its record, once its program's launch has
 * answered: the launch's manifests where it applied the delta, and the
 * process's where it left it.
 *
 * @remarks
 * A refusal is thrown in the class and the words the process refuses the same
 * delta in, so a caller handles one refusal whichever of them met it.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param targets - What the delta is applied to
 * @param deltaHash - The delta, stored: the program's output
 * @param apply - What the launch answered
 * @returns The manifests of the collections it changed
 * @throws {ExternalSourceWriteError} When it writes a source no mutation may.
 * @throws {DeltaConflictError} When the write is stale.
 * @throws {SummaryIntegrityError} When a summary cannot hold a total.
 * @throws {Error} When the delta cannot be applied at all.
 *
 * @example
 * ```ts
 * const { execution, apply } = await runner.executeMutation(storage, { taskHash, inputHashes, targets });
 * const { targets: written } = await appliedDelta(storage, repo, targets, execution.outputHash!, apply);
 * const primary = written.get('primary') ?? state.primary;
 * ```
 */
export async function appliedDelta<T extends LaunchTargets>(
  storage: StorageBackend,
  repo: string,
  targets: T,
  deltaHash: string,
  apply: MutationApply,
): Promise<WrittenOf<T>> {
  if (apply.kind === 'left') {
    const written: LaunchWritten = targets.kind === 'collection'
      ? { kind: 'collection', manifest: await applyOperations(storage, repo, targets, deltaHash) }
      : await appliedEntries<MutationTargets>(storage, repo, targets, deltaEntries(storage, repo, deltaHash));
    return written as WrittenOf<T>;
  }
  if (apply.kind === 'refused') throw new REFUSALS[apply.refusal](apply.message);
  if (apply.written.kind !== targets.kind) {
    throw new Error(`a launch answered a ${targets.kind} record's delta with a ${apply.written.kind} record's manifests`);
  }
  return apply.written as WrittenOf<T>;
}

/** The class the process refuses a delta in, by what a launch calls it. */
const REFUSALS = {
  external: ExternalSourceWriteError,
  conflict: DeltaConflictError,
  integrity: SummaryIntegrityError,
} as const;

/**
 * Applies a mutation's delta in this process, given as its entries: how a
 * caller that holds the delta applies it, whichever kind of record it is of.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param targets - What the delta is applied to
 * @param entries - The delta's entries, in canonical order
 * @returns The manifests of the collections it changed
 * @throws As {@link appliedDelta} does
 */
export async function appliedEntries<T extends MutationTargets>(
  storage: StorageBackend, repo: string, targets: T, entries: Iterable<DeltaEntry> | AsyncIterable<DeltaEntry>,
): Promise<WrittenOf<T>> {
  const written: MutationWritten = targets.kind === 'plain'
    ? { kind: 'plain', targets: await applyDeltaEntries(storage, repo, new Map(targets.targets), entries) }
    : { kind: 'composite', result: await applyCompositeDeltaEntries(storage, repo, targets.state, entries, targets.allowed) };
  return written as WrittenOf<T>;
}

/**
 * What a patch job takes as a collection's operations: a Dict of its keys to
 * East's patch operations on it, or, for a summary's, to what each adds to a
 * total.
 *
 * @param target - The collection, as a refusal names it
 * @param segments - The collection, opened
 * @param summary - Whether it is a summary's
 * @returns The collection's key type, and the operations' type
 * @throws {Error} When it is keyed by nothing, or was cut under another rule:
 *   no patch changes it.
 * @internal
 */
export function operationsOf(
  target: string, segments: DatasetSegments, summary: boolean,
): { readonly keyType: EastTypeValue; readonly opsType: DictType<EastType, EastType> } {
  const collection = fromEastTypeValue(segments.typeValue);
  const keyType = segmentKeyTypeOf(segments.typeValue);
  if (keyType === null || (collection.type !== 'Dict' && collection.type !== 'Set')) {
    throw new Error(`a patch addresses Set and Dict targets by key, and '${target}' holds ${collection.type}`);
  }
  const cut = manifestCutElsewhere(segments.manifest);
  if (cut !== null) throw new Error(`'${target}' was cut ${cut}`);
  const opType: EastType = summary ? RecordSummaryTotalsType
    : collection.type === 'Dict' ? dictPatchOpsType(collection.value as EastType)
      : setPatchOpsType(collection.key as EastType);
  return { keyType, opsType: DictType(fromEastTypeValue(keyType), opType) };
}

/**
 * Writes one target's operations, taken from a cursor as far as they run, as
 * the Dict a patch job takes: East's patch operations for its collection, or,
 * for a summary's arm, what each adds to a total, with the fold that adds it.
 *
 * @returns The job, which is complete once `written` settles, and `taken`,
 *   settled once the cursor is the next target's
 */
function writeJob(
  run: DeltaTargetRun,
  cursor: DeltaCursor,
  at: number,
  files: MutationFiles,
): { taken: Promise<void>; routing: Routing; written: Promise<Routing> } {
  const { target, segments, merged } = run;
  let release!: () => void;
  const taken = new Promise<void>((resolve) => { release = resolve; });
  const lands: string[] = [];
  const job: { -readonly [K in keyof PatchJob]: PatchJob[K] } = {
    base: `base-${at}.beast2`,
    ops: `ops-${at}.beast2`,
    fold: none,
    output: `patched-${at}.beast2`,
  };
  const routing: Routing = { target, merged, base: { stored: segments.hash, manifest: segments.manifest }, lands, job };

  const write = async (): Promise<Routing> => {
    // A summary's arm adds to its totals (#1039): told by its first op, as
    // every op of one target is the same kind.
    const first = await cursor.peek();
    const summary = first !== undefined && first.target === target && (first.op as { type: string }).type === 'add';
    const { keyType, opsType } = operationsOf(target, segments, summary);
    if (summary) {
      const fold = `fold-${at}.beast2`;
      await files.write(fold, summaryFold(keyType).ir);
      job.fold = some(fold);
    }
    const printKey = printFor(fromEastTypeValue(keyType));
    const landing = patchBeast2LanderFor(segments.typeValue)(segments.manifest.entries);

    const writing: Array<Promise<void>> = [];
    const keep = (name: string, bytes: Uint8Array): void => {
      const kept = Promise.resolve(files.write(name, bytes));
      kept.catch(() => { /* raised where the writes are waited for, below */ });
      writing.push(kept);
    };
    const writer = new Beast2ManifestWriter(opsType, {
      object: (hash, bytes) => { keep(`${job.ops}.segments/${hash}.beast2`, bytes); },
      manifest: (bytes) => { keep(job.ops, bytes); },
    });
    /** Waits for the writes begun, so no more than a few are held. */
    const settle = async (): Promise<void> => {
      await Promise.all(writing);
      writing.length = 0;
    };
    try {
      let landed: number | null = null;
      for (let entry = await cursor.peek(); entry !== undefined && entry.target === target; entry = await cursor.peek()) {
        cursor.take();
        const { key, op } = entry;
        const segment = landing(key);
        if (segment !== null && segment !== landed) {
          lands.push(segments.manifest.entries[segment]!.hash);
          landed = segment;
        }
        let change = op;
        if (summary) {
          const added = addedBy(target, key, op, printKey);
          // The sum of several sources' changes, which a file would wrap
          if (!isIntegerChange(added)) throw new Error(`the change to '${target}' is one no Integer holds`);
          change = added;
        }
        writer.add([key, change] as never);
        if (writing.length >= WRITES_AHEAD) await settle();
      }
      release();
      writer.finish();
      await settle();
      return routing;
    } finally {
      // One that fails leaves no write behind it: the launch removes its
      // directory once it has an answer
      await Promise.allSettled(writing);
    }
  };
  const written = write();
  // A write that fails before its last op is taken releases the cursor too
  written.then(release, release);
  return { taken, routing, written };
}
