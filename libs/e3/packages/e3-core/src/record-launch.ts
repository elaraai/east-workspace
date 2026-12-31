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
 * Every write starts its launch at one door ({@link executeLaunch}) and takes
 * what its delta left at another ({@link appliedDelta}). A delta its launch did
 * not apply — its program's execution was served from the cache, say — is
 * applied by a launch of its own, whose program relays it. So a delta is
 * applied by a runner, whatever became of the launch that made it. What a delta
 * came to is kept, so one asked for again over the same collections — a
 * function called again over the same drafts — is applied by no launch at all.
 *
 * A change that is stored already, and is of one collection, is no launch's: it
 * is applied by a task whose output is that collection changed
 * ({@link executePatch}, #2141). Its execution names what it was applied to and
 * what it left, so it is served from the cache, joined and found again as any
 * task's is, whoever asks.
 *
 * Every runner that applies a delta in its program's launch says so the same
 * way too: what its launch is given and tells ({@link launchMutation}), and how
 * the delta and what the patch wrote are stored together
 * (`execution/program-patch.ts`).
 *
 * Portable: where the launch keeps its files is its host's: a directory on this
 * machine for a local runner (`execution/staged-patch.ts`), and memory for
 * one whose units run in this process or a browser's workers
 * (`execution/patch-memory.ts`).
 *
 * @packageDocumentation
 */

import {
  NullType,
  StringType,
  UNIT_REFUSED_EXIT_CODE,
  compareFor,
  encodeBeast2For,
  fromEastTypeValue,
  none,
  segmentKeyTypeOf,
  some,
  toEastTypeValue,
  variant,
} from '@elaraai/east';
import {
  DELTA_CONFLICT, DELTA_EXTERNAL, RecordSummaryTotalsType, TASK_OBJECT_KIND, TaskObjectType, decodeRecordIndexObject, indexCollectionType,
  type CompositeRecordIndexState, type TaskInput, type TaskOutputKind,
} from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import type {
  MutationApply, MutationResult, MutationSpec, MutationTargets, MutationWritten, TaskExecuteOptions, TaskResult, TaskRunner,
} from './execution/interfaces.js';
import { UNIT_EMITTED_FILE, type PatchJob, type PatchPlan, type PatchedCollection } from './execution/unit-forms.js';
import { touchReachable } from './gc-graph.js';
import { hashMemo, keptObject, storageMemoKey } from './memo.js';
import { computeHash } from './objects.js';
import { storedRelay, type PatchProgram } from './record-delta-programs.js';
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
export interface LaunchJob extends PatchedCollection {
  /** The collection, as a refusal names it. */
  readonly target: string;
  /** The index it is held in, or `null` for the record's rows. */
  readonly index: string | null;
  /** The source whose rows it is of, or `null` for one every source's changes
   *  go to: a plain record's, or a composite summary's `merged`. */
  readonly source: string | null;
}

/** What a launch's patch is given, and what the record's answer is for what it
 *  comes to: its manifests; or its refusal, of a write that is refused, or that
 *  may change no source and changed one. */
export interface LaunchPlan extends PatchPlan<MutationApply> {
  readonly jobs: readonly LaunchJob[];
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
 * @returns The plan
 * @throws {Error} When the state names no source, no manifest for a source of an
 *   index, or no object for an index.
 *
 * @example
 * ```ts
 * const plan = await planLaunch(storage, repo, targets);
 * const unit = patchedUnitOf(program, plan.jobs.map(({ job }) => job));
 * ```
 */
export async function planLaunch(storage: StorageBackend, repo: string, targets: MutationTargets): Promise<LaunchPlan> {
  const jobs: LaunchJob[] = [];
  const folds = new Map<string, Uint8Array>();
  /** The source whose job only reads the delta, where the write may change none. */
  let unwritable: string | null = null;
  const add = (of: Omit<LaunchJob, 'job'>, ops: PatchJob['ops'], fold: PatchJob['fold']): void => {
    const at = jobs.length;
    jobs.push({ ...of, job: { base: `base-${at}.beast2`, ops, fold, output: `patched-${at}.beast2` } });
  };
  const arm = (name: string, source: string | null, sum = false): PatchJob['ops'] =>
    variant('delta', { delta: UNIT_EMITTED_FILE, arm: name, source: source === null ? none : some(source), sum });
  /** The file of an index's fold, where it is a summary's. */
  const foldOf = async (name: string, object: string | undefined): Promise<PatchJob['fold']> => {
    if (object === undefined) throw new Error(`the record's state names no object for its index '${name}'`);
    const { form, keyType } = await keptObject(storage, repo, object, decodeRecordIndexObject);
    if (form.type !== 'summary') return none;
    const file = `fold-${folds.size}.beast2`;
    folds.set(file, summaryFold(segmentKeyTypeOf(toEastTypeValue(indexCollectionType(NullType, fromEastTypeValue(keyType), RecordSummaryTotalsType)))!));
    return some(file);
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
function writtenBy(targets: MutationTargets, jobs: readonly LaunchJob[], manifests: ReadonlyMap<number, string>): MutationWritten {
  const changes = [...manifests].sort(([a], [b]) => a - b).map(([at, manifest]) => ({ ...jobs[at]!, manifest }));
  switch (targets.kind) {
    case 'plain': return { kind: 'plain', targets: new Map(changes.map(({ target, manifest }) => [target, manifest])) };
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
  readonly targets: MutationTargets;
  /**
   * Told how the delta was applied, once the execution is recorded a success.
   *
   * @param executionId - The execution whose delta it is
   * @param apply - How it was applied
   */
  answered(executionId: string, apply: MutationApply): void;
}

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
function answerKey(storage: StorageBackend, repo: string, delta: string, targets: MutationTargets): string {
  let over: unknown[];
  switch (targets.kind) {
    case 'plain':
      over = [inOrder(targets.targets), inOrder(targets.indexes)];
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
function manifestsOf(targets: MutationTargets): string[] {
  switch (targets.kind) {
    case 'plain': return [...targets.targets.values()];
    case 'composite': {
      const { sources, indexes } = targets.state;
      return [...sources.values(), ...[...indexes.values()].flatMap((index) => [...index.sources.values(), ...manifestsIn(index.merged)])];
    }
  }
}

/** The manifests a delta left. */
function manifestsLeft(written: MutationWritten): string[] {
  switch (written.kind) {
    case 'plain': return [...written.targets.values()];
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
async function keptAnswer(storage: StorageBackend, repo: string, key: string, targets: MutationTargets): Promise<DeltaAnswer | undefined> {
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

  const relayed = await relayDelta(storage, runner, repo, delta, targets, options);
  if (relayed.execution.state !== 'success') return relayed;
  if (relayed.apply.kind === 'left') {
    throw new Error(`no launch applied the delta ${delta}: its program's left it (${apply.why}), and so did its own (${relayed.apply.why})`);
  }
  answers.set(key, relayed.apply);
  return { ...answer, apply: relayed.apply };
}

/**
 * Applies a stored delta by a launch of its own, whose program relays it
 * ({@link storedRelay}).
 *
 * @param storage - Storage backend
 * @param runner - The runner
 * @param repo - Repository identifier
 * @param delta - The delta's hash
 * @param targets - What it is applied to
 * @param options - The execution's options. It runs again however often it ran
 *   before: a launch the cache answers applies nothing
 * @returns The launch's execution, and how the delta was applied
 * @internal
 */
export async function relayDelta(
  storage: StorageBackend, runner: LaunchRunner, repo: string, delta: string, targets: MutationTargets, options: TaskExecuteOptions = {},
): Promise<LaunchAnswer> {
  const { typeValue } = await DatasetSegments.open(storage, repo, delta);
  const program = storedRelay(typeValue);
  const [, taskHash] = await storage.objects.writeMany(repo, [program, storedTask(program, [none], variant('changes', { merge: none }))]);
  const spec = { taskHash: taskHash!, inputHashes: [delta] };
  return { ...spec, ...await runner.executeMutation(storage, { ...spec, targets }, { ...options, force: true }) };
}

/**
 * The task one of e3's own programs over what is stored runs as: East and
 * nothing else, on east-c.
 *
 * @param program - The program's IR
 * @param inputs - How each input it reads is cut, where the task may run in
 *   pieces; none for one every piece is given whole
 * @param output - What its output is made of
 * @returns The task object's bytes, whose hash is the task's
 */
export function storedTask(program: Uint8Array, inputs: readonly TaskInput['partition'][], output: TaskOutputKind): Uint8Array {
  return encodeTask({
    kind: TASK_OBJECT_KIND,
    body: variant('east', { program: computeHash(program), before: [] }),
    runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
    inputs: inputs.map((partition) => ({ path: [], index: none, source: none, partition })),
    output: { path: [], kind: output },
    role: variant('data', null),
    environment: none,
  });
}

/**
 * The task a stored change of one collection is applied by
 * ({@link executePatch}): the collection is its first input, and the collection
 * changed its output.
 *
 * @param program - The program that says what the change does to the collection
 * @returns The task object's bytes, whose hash is the task's
 */
export function patchTask({ ir, inputs, fold }: PatchProgram): Uint8Array {
  return storedTask(ir, Array.from({ length: inputs }, () => none), variant('patch', { fold: fold === null ? none : some(computeHash(fold)) }));
}

/** What a stored change of a collection came to ({@link executePatch}). */
export interface PatchAnswer {
  /** The execution's task and its inputs, by hash, which its record and its log
   *  are found by. */
  readonly taskHash: string;
  readonly inputHashes: string[];
  /** The execution, whose output is the collection as the change leaves it. */
  readonly execution: TaskResult;
  /** Whether the collection refuses the change: a row it changes is not as the
   *  change was made against, or a summary cannot hold a total. The execution
   *  failed with it, and one that failed for any other reason says nothing of
   *  the kind. */
  readonly refused: boolean;
}

/**
 * Applies a stored change to one collection, by a task whose output is the
 * collection changed.
 *
 * @remarks
 * The programs are `record-delta-programs.ts`'s, and run on east-c. One that ran
 * before over the same collection and the same change is served from the cache,
 * unless the options force it, or what it wrote is gone ({@link executeWhole}).
 *
 * @param storage - Storage backend
 * @param runner - The runner
 * @param repo - Repository identifier
 * @param program - The program
 * @param inputs - What it reads: the collection first, and each a stored value by
 *   its hash, or a value's bytes, stored here
 * @param options - The execution's options
 * @returns The execution, and whether the collection refused the change
 *
 * @example
 * ```ts
 * const { execution, refused } = await executePatch(storage, runner, repo, summaryNet(delta.typeValue, 'by_month'), [merged, delta.hash]);
 * if (execution.state === 'success') execution.outputHash; // the totals, with the delta's changes added
 * ```
 */
export async function executePatch(
  storage: StorageBackend, runner: Pick<TaskRunner, 'execute'>, repo: string, program: PatchProgram, inputs: readonly (string | Uint8Array)[],
  options: TaskExecuteOptions = {},
): Promise<PatchAnswer> {
  const [taskHash, ...stored] = await storage.objects.writeMany(repo, [
    patchTask(program), ...inputs.filter((input) => typeof input !== 'string'), program.ir, ...(program.fold === null ? [] : [program.fold]),
  ]);
  const inputHashes = inputs.map((input) => (typeof input === 'string' ? input : stored.shift()!));
  const execution = await executeWhole(storage, runner, repo, taskHash!, inputHashes, inputHashes.slice(0, 1), options);
  return { taskHash: taskHash!, inputHashes, execution, refused: execution.state === 'failed' && execution.exitCode === UNIT_REFUSED_EXIT_CODE };
}

/**
 * Runs a task whose output the caller goes on to read: one the cache serves is
 * looked for first, and made again where something of it is gone.
 *
 * @remarks
 * What the cache serves is kept from gc by a record that gc may have pruned
 * since. Looked for, it is renewed too, so gc beside running work leaves it
 * while it is read. What it shares with a collection it is a later version of is
 * passed over, so the look costs what the execution wrote, and not what the
 * collection holds (`TouchReachableOptions.held`).
 *
 * @param storage - Storage backend
 * @param runner - The runner
 * @param repo - Repository identifier
 * @param taskHash - The task
 * @param inputHashes - Its inputs
 * @param held - The collection its output is a later version of, where it is one
 * @param options - The execution's options
 * @returns The execution, whose output is whole where it succeeded, but for what
 *   `held` itself lacks
 *
 * @example
 * ```ts
 * const execution = await executeWhole(storage, runner, repo, taskHash, [delivery, rows], [rows], { signal });
 * if (execution.outputHash !== undefined) await DatasetSegments.open(storage, repo, execution.outputHash);
 * ```
 */
export async function executeWhole(
  storage: StorageBackend, runner: Pick<TaskRunner, 'execute'>, repo: string, taskHash: string, inputHashes: string[], held: readonly string[],
  options: TaskExecuteOptions = {},
): Promise<TaskResult> {
  const execution = await runner.execute(storage, taskHash, inputHashes, options);
  if (!execution.cached || execution.outputHash === undefined || await touchReachable(storage, repo, [execution.outputHash], { held })) return execution;
  return runner.execute(storage, taskHash, inputHashes, { ...options, force: true });
}

/**
 * What an execution that did not succeed is told by, to whoever asked for the
 * work: a Save, a load, a merge of a summary's totals.
 *
 * @remarks
 * One that failed is told by its log, which holds its program's own words. One
 * that ended in an error did not fail by its program, and its log may say nothing
 * of why, or only how long its steps took: so the error comes first, and then what
 * the log holds that the error does not quote. Where e3 stopped it, the log ends
 * with the cause, and is told as it is.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - The execution's task
 * @param inHash - Its inputs' hash
 * @param result - The execution
 * @param maxLogBytes - The most of its stderr log that is read: the last. An
 *   error is told whole
 * @returns What it is told by, empty where nothing says; and whether its log is
 *   longer than what was read of it
 *
 * @example
 * ```ts
 * const { stderr } = await failureOf(storage, repo, taskHash, inputsHash(inputHashes), execution, 64 * 1024);
 * // 'Failed to read output: Error: ENOSPC: no space left on device\ne3: its program took 5.8 ms …'
 * ```
 */
export async function failureOf(
  storage: StorageBackend, repo: string, taskHash: string, inHash: string, result: TaskResult, maxLogBytes: number,
): Promise<{ readonly stderr: string; readonly cut: boolean }> {
  let log = '';
  let cut = false;
  if (result.executionId !== '') {
    try {
      const { totalSize } = await storage.logs.read(repo, taskHash, inHash, result.executionId, 'stderr', { offset: 0, limit: 0 });
      const offset = Math.max(0, totalSize - maxLogBytes);
      log = (await storage.logs.read(repo, taskHash, inHash, result.executionId, 'stderr', { offset, limit: totalSize - offset })).data;
      cut = offset > 0;
    } catch {
      // A log that does not read says nothing, and the execution's error stands
    }
  }
  const error = result.error ?? '';
  if (log === '') return { stderr: error, cut };
  if (result.state !== 'error' || log.includes(error)) return { stderr: log, cut };
  const quoted = new Set(error.split('\n'));
  return { stderr: [error, ...log.split('\n').filter((line) => !quoted.has(line))].join('\n').trimEnd(), cut };
}

/** The manifests a delta left of the targets it was applied to. */
export type WrittenOf<T extends MutationTargets> = Extract<MutationWritten, { kind: T['kind'] }>;

/**
 * What a delta left of what it was applied to, once its launch has answered
 * ({@link executeLaunch}): the manifests, or the refusal, thrown.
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
export function appliedDelta<T extends MutationTargets>(targets: T, apply: MutationApply): WrittenOf<T> {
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
