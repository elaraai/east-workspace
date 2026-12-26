/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's delta applied in the launch that ran its program: which
 * collections of the record the launch is given, and what it answers (#1990).
 *
 * A launch is one unit (#2100). The program runs, after a step for each function
 * that runs before it (`BeforeType`), and leaves its delta in the launch's
 * directory; then a `patch` applies it, in the same process, a job for each
 * collection of the record the write may change. The jobs are named before the
 * program runs ({@link planLaunch}), since which of them it changes is known
 * only from the delta: each reads its own changes off it, by the delta's arm
 * and the source a key names, and one that finds none is reported unchanged and
 * read nothing of its collection. So nothing of the delta, and nothing of the
 * record but its state, is read by e3's own process, whatever a write changes.
 *
 * What the unit comes to is the record's answer ({@link LaunchPlan}): the
 * manifests of the jobs that changed; a refusal the delta holds, or a job
 * raised, in the class and the words the process gives it; or a failure, which
 * is the execution's own.
 *
 * A program may instead emit one collection's operations, already told apart
 * from every other's: its output is then the one job's operations as it lies.
 *
 * Every write starts its launch at one door ({@link executeLaunch}) and takes
 * what its delta left at another ({@link appliedDelta}). A delta its launch did
 * not apply — its program's execution was served from the cache, say — is
 * applied by a launch of its own, whose program relays it. So a delta is
 * applied by a runner, whatever became of the launch that made it. A change
 * that is stored already is applied so too ({@link launchOver}). What a delta
 * came to is kept, so one asked for again over the same collections — a
 * function called again over the same drafts — is applied by no launch at all.
 *
 * Every runner that applies a delta in its program's launch says so the same
 * way too: what its launch is given and tells ({@link launchMutation}), and how
 * the delta and what the patch wrote are stored together
 * ({@link storedBeside}).
 *
 * Portable: where the launch keeps its files is its host's: a directory on this
 * machine for a local runner (`execution/mutation-launch.ts`), and memory for
 * one whose units run in this process or a browser's workers
 * (`execution/mutation-memory.ts`).
 *
 * @packageDocumentation
 */

import {
  NullType,
  StringType,
  compareFor,
  encodeBeast2For,
  fromEastTypeValue,
  none,
  segmentKeyTypeOf,
  some,
  toEastTypeValue,
  variant,
  type EastTypeValue,
  type UnitOutcome,
} from '@elaraai/east';
import {
  DELTA_CONFLICT, DELTA_EXTERNAL, RecordSummaryTotalsType, TASK_OBJECT_KIND, TaskObjectType, decodeRecordIndexObject, indexCollectionType,
  type CompositeRecordIndexState,
} from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import type {
  LaunchTargets, LaunchWritten, MutationApply, MutationResult, MutationSpec, TaskExecuteOptions, TaskResult, TaskRunner,
} from './execution/interfaces.js';
import type { PatchJob } from './execution/unit-forms.js';
import { touchReachable } from './gc-graph.js';
import { hashMemo, keptObject, storageMemoKey } from './memo.js';
import { computeHash } from './objects.js';
import { storedRelay } from './record-delta-programs.js';
import { summaryFold } from './record-fold.js';
import { DeltaConflictError, ExternalSourceWriteError, IndexIntegrityError, compositeWritten } from './record-apply.js';
import type { StorageBackend } from './storage/interfaces.js';

const utf8 = new TextEncoder();
const compareString = compareFor(StringType);
const encodeTask = encodeBeast2For(TaskObjectType);

/** The arm of a delta that holds the changes to a record's rows. */
const PRIMARY = 'primary';

/** What a refusal says of an index whose entries are not its record's, after
 *  which of them is not: what to do about it, as a summary's fold says it. */
export const INDEX_DISAGREES = 'the index disagrees with its record; rebuild it (e3 reindex)';

/** One collection of the record a launch's patch may change. */
export interface LaunchJob {
  /** The collection, as a refusal names it. */
  readonly target: string;
  /** The manifest it holds, which the launch places at {@link PatchJob.base},
   *  unread. */
  readonly base: string;
  /** The index it is held in, or `null` for the record's rows. */
  readonly index: string | null;
  /** The source whose rows it is of, or `null` for one every source's changes
   *  go to: a plain record's, or a composite summary's `merged`. */
  readonly source: string | null;
  /** What the patch does to it, naming its files relative to the launch's
   *  directory. */
  readonly job: PatchJob;
}

/** What a launch's patch is given, and what the record's answer is for what it
 *  comes to. */
export interface LaunchPlan {
  /** The jobs, in the order the first refusal is answered in. */
  readonly jobs: readonly LaunchJob[];
  /** The functions its summaries' changes are folded with, by the files the jobs
   *  name them by: each an IR this process keeps, to be read and not changed. */
  readonly folds: ReadonlyMap<string, Uint8Array>;
  /**
   * The answer where the write is refused.
   *
   * @param outcome - How the launch's unit ended
   * @returns The record's refusal, or `null` where the unit ended otherwise
   */
  refused(outcome: UnitOutcome): Extract<MutationApply, { kind: 'refused' }> | null;
  /**
   * The answer once the output of every job that changed is stored.
   *
   * @param manifests - The new manifest of each, by its place among the jobs
   * @returns The record's manifests; or its refusal, where the write may change
   *   no source and changed one
   */
  stored(manifests: ReadonlyMap<number, string>): MutationApply;
  /**
   * What the patch was applied to, as the log of a launch that failed says it:
   * each job by the place a runner's refusal names it by, and its collection.
   *
   * @returns The jobs, in one line
   */
  said(): string;
}

/**
 * Names everything a launch's patch may change, before its program runs.
 *
 * @remarks
 * A job a collection: a plain record's rows and each of its indexes; a
 * composite record's a source at a time, for the sources the write may change,
 * and then, for a summary, its `merged`, which takes what the sources' changes
 * come to. The rows are first and the indexes by name, so of several refusals
 * the same one is answered every time.
 *
 * A write that may change no source of its record has one job still, of the
 * record's first source: something has to read the delta, which holds why its
 * program refused it. A change that job would make is refused.
 *
 * Reads the object of each index, which this process keeps, for whether it is a
 * summary's and under what key. A record's manifests are not read, so a plan
 * costs what the record declares, and not what it holds.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param targets - What the program's output is applied to
 * @param emitted - The file the program's output is, relative to the launch's
 *   directory
 * @returns The plan
 * @throws {Error} When the state names no source, no manifest for a source of an
 *   index, or no object for an index.
 *
 * @example
 * ```ts
 * const plan = await planLaunch(storage, repo, targets, 'output/0.beast2');
 * const unit = patchedUnitOf(program, plan.jobs.map(({ job }) => job));
 * ```
 */
export async function planLaunch(storage: StorageBackend, repo: string, targets: LaunchTargets, emitted: string): Promise<LaunchPlan> {
  const jobs: LaunchJob[] = [];
  const folds = new Map<string, Uint8Array>();
  /** The source whose job only reads the delta, where the write may change none. */
  let unwritable: string | null = null;
  const add = (of: Omit<LaunchJob, 'job'>, ops: PatchJob['ops'], fold: PatchJob['fold']): void => {
    const at = jobs.length;
    jobs.push({ ...of, job: { base: `base-${at}.beast2`, ops, fold, output: `patched-${at}.beast2` } });
  };
  const arm = (name: string, source: string | null, sum = false): PatchJob['ops'] =>
    variant('delta', { delta: emitted, arm: name, source: source === null ? none : some(source), sum });
  /** The file of the fold over a summary's keys. */
  const foldOver = (keyType: EastTypeValue): PatchJob['fold'] => {
    const file = `fold-${folds.size}.beast2`;
    folds.set(file, summaryFold(keyType));
    return some(file);
  };
  /** An index's fold, where it is a summary's. */
  const foldOf = async (name: string, object: string | undefined): Promise<PatchJob['fold']> => {
    if (object === undefined) throw new Error(`the record's state names no object for its index '${name}'`);
    const { form, keyType } = await keptObject(storage, repo, object, decodeRecordIndexObject);
    if (form.type !== 'summary') return none;
    return foldOver(segmentKeyTypeOf(toEastTypeValue(indexCollectionType(NullType, fromEastTypeValue(keyType), RecordSummaryTotalsType)))!);
  };

  switch (targets.kind) {
    case 'plain': {
      const primary = targets.targets.get(PRIMARY);
      if (primary !== undefined) add({ target: PRIMARY, base: primary, index: null, source: null }, arm(PRIMARY, null), none);
      for (const name of [...targets.targets.keys()].filter((name) => name !== PRIMARY).sort(compareString)) {
        add({ target: name, base: targets.targets.get(name)!, index: name, source: null }, arm(name, null), await foldOf(name, targets.indexes.get(name)));
      }
      break;
    }
    case 'composite': {
      const { state } = targets;
      const named = [...state.sources.keys()].sort(compareString);
      if (named.length === 0) throw new Error("the record's state names no source");
      const sources = named.filter((source) => targets.allowed.has(source));
      if (sources.length === 0) {
        unwritable = named[0]!;
        add({ target: `${PRIMARY}:${unwritable}`, base: state.sources.get(unwritable)!, index: null, source: unwritable }, arm(PRIMARY, unwritable), none);
        break;
      }
      for (const source of sources) {
        add({ target: `${PRIMARY}:${source}`, base: state.sources.get(source)!, index: null, source }, arm(PRIMARY, source), none);
      }
      for (const name of [...state.indexes.keys()].sort(compareString)) {
        const { index, sources: held, merged } = state.indexes.get(name)!;
        const fold = await foldOf(name, index);
        for (const source of sources) {
          const base = held.get(source);
          if (base === undefined) throw new Error(`the record's state names no manifest for source '${source}' of its index '${name}'`);
          add({ target: name, base, index: name, source }, arm(name, source), fold);
        }
        if (merged.type === 'some') add({ target: name, base: merged.value, index: name, source: null }, arm(name, null, true), fold);
      }
      break;
    }
    case 'collection': {
      const { target, base, summary } = targets;
      const fold = summary ? foldOver(segmentKeyTypeOf((await DatasetSegments.open(storage, repo, base)).typeValue)!) : none;
      add({ target, base, index: null, source: null }, variant('file', emitted), fold);
      break;
    }
  }

  return {
    jobs,
    folds,
    refused: (outcome) => {
      if (outcome.type === 'conflict') {
        const { target, index, job } = jobs[Number(outcome.value.job)]!;
        const message = `${target}: ${outcome.value.message}`;
        // A summary's fold says itself what is wrong, and what to do about it
        if (job.fold.type === 'some') return { kind: 'refused', refusal: 'integrity', message };
        // The rows' jobs answer first, and an index's changes are worked out
        // from the rows held: so one refused alone finds the index wrong
        if (index !== null) return { kind: 'refused', refusal: 'integrity', message: `${message}: ${INDEX_DISAGREES}` };
        return { kind: 'refused', refusal: 'conflict', message };
      }
      if (outcome.type !== 'refused') return null;
      const { case: said, message } = outcome.value;
      if (said === DELTA_EXTERNAL) return { kind: 'refused', refusal: 'external', message };
      if (said === DELTA_CONFLICT) return { kind: 'refused', refusal: 'conflict', message };
      return null;
    },
    stored: (manifests) => (unwritable !== null && manifests.size > 0
      ? { kind: 'refused', refusal: 'external', message: `cannot mutate external source '${unwritable}'` }
      : { kind: 'applied', written: writtenBy(targets, jobs, manifests) }),
    said: () => jobs.map(({ target, source, base }, at) =>
      `job ${at} is ${target}${source === null || target.endsWith(`:${source}`) ? '' : ` of source ${source}`}, ${base}`).join('; '),
  };
}

/** What a launch left of what it was given, from the manifests of the jobs that
 *  changed: in the jobs' order, whichever was stored first. */
function writtenBy(targets: LaunchTargets, jobs: readonly LaunchJob[], manifests: ReadonlyMap<number, string>): LaunchWritten {
  const changes = [...manifests].sort(([a], [b]) => a - b).map(([at, manifest]) => ({ ...jobs[at]!, manifest }));
  switch (targets.kind) {
    case 'plain': return { kind: 'plain', targets: new Map(changes.map(({ target, manifest }) => [target, manifest])) };
    case 'collection': return { kind: 'collection', manifest: manifests.get(0) ?? targets.base };
    case 'composite': {
      const sources = new Map<string, string>();
      const indexes = new Map<string, { readonly sources: Map<string, string>; merged?: string }>();
      for (const { index, source, manifest } of changes) {
        if (index === null) {
          sources.set(source!, manifest);
          continue;
        }
        let changed = indexes.get(index);
        if (changed === undefined) indexes.set(index, changed = { sources: new Map() });
        if (source === null) changed.merged = manifest;
        else changed.sources.set(source, manifest);
      }
      return { kind: 'composite', result: compositeWritten(targets.state, { sources, indexes }) };
    }
  }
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

/** What the patch of a launch came to, where it is run after its program and not
 *  beside it. */
export type LaunchedPatch<E> =
  /** The execution ended with it: it was stopped. */
  | { readonly ended: E }
  /** It failed, and its execution with it, as a program's own failure is: why,
   *  and whether its unit ran to say so, or could not be run. */
  | { readonly failed: string; readonly ran: boolean }
  /** It answered: the refusal, or, where the delta was applied, what stores what
   *  the unit wrote. */
  | { readonly store: () => Promise<MutationApply> };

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

/** What a write's launch came to ({@link executeLaunch}). */
export interface LaunchAnswer extends MutationResult {
  /** The execution's task and its inputs, by hash, which its record and its log
   *  are found by: the program's, or, where the delta it left could not be
   *  applied by a launch of its own, that launch's. */
  readonly taskHash: string;
  readonly inputHashes: readonly string[];
}

/** What of a runner a launch asks. */
export type LaunchRunner = Pick<TaskRunner, 'executeMutation'>;

/** What a delta came to. */
type DeltaAnswer = Exclude<MutationApply, { kind: 'left' }>;

/** How many deltas' answers are kept. */
const ANSWERS_KEPT = 256;

/** What deltas came to, by the delta and all it was applied to ({@link answerKey}).
 *  Each is named by its content, so an answer never goes stale; what it names
 *  may be collected, which {@link keptAnswer} looks for. */
const answers = hashMemo<DeltaAnswer>(ANSWERS_KEPT);

/** Names in order, each with its hash. */
const inOrder = (hashes: ReadonlyMap<string, string>): [string, string][] => [...hashes].sort(([a], [b]) => compareString(a, b));

/** The key of what a delta comes to over what it is applied to. */
function answerKey(storage: StorageBackend, repo: string, delta: string, targets: LaunchTargets): string {
  let over: unknown[];
  switch (targets.kind) {
    case 'plain':
      over = [inOrder(targets.targets), inOrder(targets.indexes)];
      break;
    case 'collection':
      over = [targets.target, targets.base, targets.summary];
      break;
    case 'composite': {
      const { state: { sources, indexes }, allowed } = targets;
      over = [
        inOrder(sources), [...allowed].sort(compareString),
        [...indexes].sort(([a], [b]) => compareString(a, b)).map(([name, held]) => [name, held.index, inOrder(held.sources), manifestsIn(held.merged)]),
      ];
      break;
    }
  }
  return storageMemoKey(storage, repo, delta, computeHash(utf8.encode(JSON.stringify([targets.kind, ...over]))));
}

/** The manifest a summary's `merged` is, where the index is a summary. */
const manifestsIn = (merged: CompositeRecordIndexState['merged']): string[] => (merged.type === 'some' ? [merged.value] : []);

/** The manifests a delta is applied to. */
function manifestsOf(targets: LaunchTargets): string[] {
  switch (targets.kind) {
    case 'plain': return [...targets.targets.values()];
    case 'collection': return [targets.base];
    case 'composite': {
      const { sources, indexes } = targets.state;
      return [...sources.values(), ...[...indexes.values()].flatMap((index) => [...index.sources.values(), ...manifestsIn(index.merged)])];
    }
  }
}

/** The manifests a delta left. */
function manifestsLeft(written: LaunchWritten): string[] {
  switch (written.kind) {
    case 'plain': return [...written.targets.values()];
    case 'collection': return [written.manifest];
    case 'composite': {
      const { sources, indexes } = written.result;
      return [...sources.values(), ...[...indexes.values()].flatMap((index) => [...index.sources.values(), ...(index.merged === undefined ? [] : [index.merged])])];
    }
  }
}

/**
 * What a delta came to when this process last applied it to the same
 * collections, where the store holds what that wrote.
 *
 * @remarks
 * What the launch wrote may be named by nothing since, so it is re-referenced
 * as a launch that wrote it again would leave it: every object but those the
 * delta was applied to reach, which a launch carries unwritten too.
 *
 * @returns The answer, or `undefined` where there is none to give
 */
async function keptAnswer(storage: StorageBackend, repo: string, key: string, targets: LaunchTargets): Promise<DeltaAnswer | undefined> {
  const answer = answers.get(key);
  if (answer === undefined || answer.kind === 'refused') return answer;
  return await touchReachable(storage, repo, manifestsLeft(answer.written), { held: manifestsOf(targets) }) ? answer : undefined;
}

/**
 * Runs a program and applies what it emits: in the launch that runs it, or,
 * where that left what it emitted, in a launch of its own over what is stored.
 *
 * @remarks
 * A launch leaves its delta where its program's execution was served from the
 * cache, or was picked up part way: the delta is stored, and nothing applied
 * it. The program is not run again for it, whatever it costs: the second launch
 * relays the delta ({@link storedRelay}) and applies that, to the same bytes.
 * There is no second launch either where this process has applied the same delta
 * to the same collections, as when a call is made again over the same drafts:
 * its answer is given again ({@link keptAnswer}).
 *
 * @param storage - Storage backend
 * @param runner - The runner
 * @param repo - Repository identifier
 * @param spec - The program, its inputs, and what its output is applied to
 * @param options - The execution's options, which a second launch is given too
 * @returns The program's execution and how what it emitted was applied, which
 *   {@link appliedDelta} takes; or the execution that did not succeed
 * @throws {Error} When a launch of its own did not apply it either.
 *
 * @example
 * ```ts
 * const { execution, apply } = await executeLaunch(storage, runner, repo, { taskHash, inputHashes, targets });
 * if (execution.state === 'success') appliedDelta(targets, apply).targets.get('primary');
 * ```
 */
export async function executeLaunch(
  storage: StorageBackend, runner: LaunchRunner, repo: string, spec: MutationSpec, options: TaskExecuteOptions = {},
): Promise<LaunchAnswer> {
  const { taskHash, inputHashes, targets } = spec;
  const { execution, apply } = await runner.executeMutation(storage, spec, options);
  const answer: LaunchAnswer = { taskHash, inputHashes, execution, apply };
  if (execution.state !== 'success' || execution.outputHash === undefined) return answer;

  const delta = execution.outputHash;
  const key = answerKey(storage, repo, delta, targets);
  if (apply.kind !== 'left') {
    answers.set(key, apply);
    return answer;
  }
  const kept = await keptAnswer(storage, repo, key, targets);
  if (kept !== undefined) return { ...answer, apply: kept };

  const { typeValue } = await DatasetSegments.open(storage, repo, delta);
  const relayed = await launched(storage, runner, repo, storedRelay(typeValue), [delta], targets, options);
  if (relayed.execution.state !== 'success') return relayed;
  if (relayed.apply.kind === 'left') {
    throw new Error(`no launch applied the delta ${delta}: its program's left it (${apply.why}), and so did its own (${relayed.apply.why})`);
  }
  answers.set(key, relayed.apply);
  return { ...answer, apply: relayed.apply };
}

/**
 * Applies a change that is stored: a launch of one of e3's own programs over
 * what is stored, whose output is applied to the collections it is of.
 *
 * @remarks
 * The programs are `record-delta-programs.ts`'s. Each runs on east-c, and is run
 * again however often it ran before over the same inputs, since a launch the
 * cache answers applies nothing.
 *
 * @param storage - Storage backend
 * @param runner - The runner
 * @param repo - Repository identifier
 * @param program - The program's IR: a function of the inputs, and an emit
 * @param inputs - What it reads: a stored value by its hash, or a value's bytes,
 *   stored here
 * @param targets - What its output is applied to
 * @param options - The execution's options
 * @returns The launch's execution, and how its output was applied
 * @throws {Error} When the launch succeeded and did not apply its output.
 *
 * @example
 * ```ts
 * const program = summaryNet(delta.typeValue, 'by_month');
 * const { apply } = await launchOver(storage, runner, repo, program, [delta.hash],
 *   { kind: 'collection', target: 'by_month', base: merged, summary: true });
 * ```
 */
export async function launchOver(
  storage: StorageBackend, runner: LaunchRunner, repo: string, program: Uint8Array, inputs: readonly (string | Uint8Array)[],
  targets: LaunchTargets, options: TaskExecuteOptions = {},
): Promise<LaunchAnswer> {
  const answer = await launched(storage, runner, repo, program, inputs, targets, options);
  if (answer.execution.state === 'success' && answer.apply.kind === 'left') {
    throw new Error(`the launch of ${answer.taskHash} did not apply what it emitted: ${answer.apply.why}`);
  }
  return answer;
}

/** The launch of {@link launchOver}, whatever became of it. */
async function launched(
  storage: StorageBackend, runner: LaunchRunner, repo: string, program: Uint8Array, inputs: readonly (string | Uint8Array)[],
  targets: LaunchTargets, options: TaskExecuteOptions,
): Promise<LaunchAnswer> {
  const task = launchTask(program, inputs.length);
  const [, taskHash, ...stored] = await storage.objects.writeMany(repo, [program, task, ...inputs.filter((input) => typeof input !== 'string')]);
  const inputHashes = inputs.map((input) => (typeof input === 'string' ? input : stored.shift()!));
  // The program is pure: any runtime runs it alike (#1573)
  const { execution, apply } = await runner.executeMutation(storage, { taskHash: taskHash!, inputHashes, targets }, { ...options, force: true, anyRuntime: true });
  return { taskHash: taskHash!, inputHashes, execution, apply };
}

/**
 * The task one of e3's own programs over a stored change runs as
 * ({@link launchOver}): East and nothing else, on east-c.
 *
 * @param program - The program's IR
 * @param inputs - How many inputs it reads
 * @returns The task object's bytes, whose hash is the task's
 */
export function launchTask(program: Uint8Array, inputs: number): Uint8Array {
  return encodeTask({
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: computeHash(program), before: [] }),
    runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
    inputs: Array.from({ length: inputs }, () => ({ path: [], index: none, source: none, partition: none })),
    output: { path: [], kind: variant('dict', { merge: none }) },
    role: variant('data', null),
    environment: none,
  });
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
 * What a delta left of what it was applied to, once its launch has answered
 * ({@link executeLaunch}, {@link launchOver}): the manifests, or the refusal,
 * thrown.
 *
 * @param targets - What the delta is applied to
 * @param apply - What the launch answered
 * @returns The manifests of the collections it changed
 * @throws {ExternalSourceWriteError} When it writes a source no mutation may.
 * @throws {DeltaConflictError} When the write is stale.
 * @throws {IndexIntegrityError} When an index disagrees with its record, or a
 *   summary cannot hold a total.
 * @throws {Error} When no launch applied it.
 *
 * @example
 * ```ts
 * const { execution, apply } = await executeLaunch(storage, runner, repo, { taskHash, inputHashes, targets });
 * const { targets: written } = appliedDelta(targets, apply);
 * const primary = written.get('primary') ?? state.primary;
 * ```
 */
export function appliedDelta<T extends LaunchTargets>(targets: T, apply: MutationApply): WrittenOf<T> {
  if (apply.kind === 'left') throw new Error(`no launch applied the delta: ${apply.why}`);
  if (apply.kind === 'refused') throw new REFUSALS[apply.refusal](apply.message);
  if (apply.written.kind !== targets.kind) {
    throw new Error(`a launch answered a ${targets.kind} record's delta with a ${apply.written.kind} record's manifests`);
  }
  return apply.written as WrittenOf<T>;
}

/** The class a refusal is thrown in, by what a launch calls it. */
const REFUSALS = {
  external: ExternalSourceWriteError,
  conflict: DeltaConflictError,
  integrity: IndexIntegrityError,
} as const;
