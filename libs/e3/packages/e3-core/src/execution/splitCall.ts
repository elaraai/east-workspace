/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Split calls: a caller's program run over a dataset's pieces as a job, as e3
 * runs an index build.
 *
 * A split call is a split task whose program is the caller's. Its launch
 * writes the task object — the program as its body, on the call's runner, one
 * input per argument with the argument's partition, and the call's output kind
 * — and its job runs it with `TaskRunner.execute`, which runs a split task's
 * pieces and the merges of their outputs on the engine, each a unit cached on
 * its program and its inputs. So a relaunch is served from the cache, and a
 * call after an append reruns only the pieces whose rows changed. With `then`,
 * the job then runs that function once, detached, over the assembled output
 * and the arguments not partitioned: the pieces read the others. A `first`
 * call (#1110) is an `array` call whose job runs the pieces itself, in input
 * order, and stops once it has its first `limit` elements. What a job stores
 * beyond the task's output — those elements, or `then`'s value — is recorded
 * as an execution of the task under an identity of its own, which gc keeps it
 * by, as it keeps the task's output.
 *
 * What a caller may launch is one-shot's grant: `platform_free` launches only a
 * platform-free call ({@link splitCallPlatformUse}). The whole call goes
 * through `StorageBackend` and `TaskRunner`, so every backend shares it: the
 * one-shot routes of a server, and a caller with no server.
 *
 * @packageDocumentation
 */

import {
  ArrayType, BooleanType, IntegerType, OptionType, StringType, StructType, VariantType, encodeBeast2For, none, some, variant,
  type ValueTypeOf,
} from '@elaraai/east';
import {
  DiagnosticType, SplitCallReportType, TASK_OBJECT_KIND, TaskObjectType, decodeTaskObject, decodeUnitPlan, manifestByteSize,
  type ExecuteResult, type PartitionProgress, type SplitCallPlan, type SplitCallProgress, type SplitCallRequest, type TaskOutputKind,
  type TreePath,
} from '@elaraai/e3-types';
import { PermissionDeniedError } from '../errors.js';
import { executionGet, inputsHash } from '../executions.js';
import { openDatasetObject, readDatasetWhole, readManifest } from '../dataset-open.js';
import { touchReachable } from '../gc-graph.js';
import { withRunningWork } from '../running-work.js';
import { storeDatasetBytes } from '../store-collection.js';
import type { LockHandle, StorageBackend } from '../storage/interfaces.js';
import { workspaceGetDatasetHash } from '../trees.js';
import { uuidv7 } from '../uuid.js';
import { workspaceGetPackage } from '../workspaces.js';
import type { TaskResult, TaskRunner } from './interfaces.js';
import {
  invalidExecuteResult, programArity, programPlatformUse, resolveJobLimits, runnerPlatformUse,
  type ExecuteCeilings, type OneShotGrant, type ResolvedLimits,
} from './oneShot.js';
import { pieceSizes, planPieces } from './pieces.js';
import { FIRST_CALL_WIDTH, runFirstPieces } from './splitFirst.js';

const encodeTaskObject = encodeBeast2For(TaskObjectType);

/**
 * What a split call's job came to, as its store keeps it: hashes, not values,
 * so a store with small records can keep it.
 *
 * - `success`: the object holding the call's value: `then`'s, or the assembled
 *   output itself
 * - `failed`: a unit or `then` failed, or e3 could not run the task
 * - `invalid`: the request is wrong, and nothing ran
 * - `too_large`: `then`'s value was over the call's `maxResultBytes`
 * - `timed_out`: the job ran past its timeout, and was stopped
 *
 * `output` is the assembled output once the pieces ran; the log tails are
 * `then`'s, or a failed task's error. `report` is how the task ran, once it
 * has ({@link SplitCallReportType}): `none` for a call found wrong, and for one
 * whose pieces cannot be told.
 */
export const SplitCallOutcomeType = StructType({
  outcome: VariantType({
    failed:    StructType({ exitCode: IntegerType }),
    invalid:   StructType({ diagnostics: ArrayType(DiagnosticType) }),
    success:   StructType({ value: StringType }),
    timed_out: StructType({ ms: IntegerType }),
    too_large: StructType({ bytes: IntegerType, limit: IntegerType }),
  }),
  output: OptionType(StringType),
  stdout: StringType,
  stderr: StringType,
  stdoutTruncated: BooleanType,
  stderrTruncated: BooleanType,
  report: OptionType(SplitCallReportType),
});
export type SplitCallOutcome = ValueTypeOf<typeof SplitCallOutcomeType>;

/**
 * A dataset argument a split call read: its path, and the hash it was pinned
 * at, as the call's store keeps it. A split call's argument is a dataset
 * itself, never an index of a record.
 */
export interface SplitCallRead {
  /** The dataset's path. */
  readonly path: TreePath;
  /** The hash it was pinned at. */
  readonly hash: string;
}

/** A split call launched: the task its job runs, and what it read. */
export interface SplitCallTask {
  /** The task object's hash. */
  readonly task: string;
  /** The task's input hashes: one per argument, in argument order. */
  readonly inputs: readonly string[];
  /** The indexes of the call's `object` arguments, in argument order: what
   *  each names is re-referenced by the job before it runs
   *  ({@link splitCallReference}), never by the launch. */
  readonly objects: readonly number[];
  /** The hash of `then`'s IR bundle, or `null` when the call has none. */
  readonly then: string | null;
  /** A `first` call's limit: its task is an `array` call's, whose pieces the
   *  job runs until they hold this many elements; `null` for any other. */
  readonly first: number | null;
  /** The call's limits; its timeout is the job's. */
  readonly limits: ResolvedLimits;
  /** Each dataset argument's path and the hash it was pinned at, in argument
   *  order: what the call's result names it read. */
  readonly read: readonly SplitCallRead[];
}

/** Options for {@link splitCallPrepare}. */
export interface SplitCallOptions {
  /** What the caller may run: the grant the host's auth gave it. */
  grant: OneShotGrant;
  /** The most a request may ask for (default: a server's): its timeout is the
   *  job's, by default and at most. */
  ceilings?: ExecuteCeilings;
}

/** Options for {@link splitCallRun}. */
export interface SplitCallRunOptions {
  /**
   * Aborted when the caller stops this run to run the job again, as compute
   * with a time limit does. The run then throws, and the next is served the
   * units that finished from the execution cache.
   */
  signal?: AbortSignal;
  /** Pass `-v` to the stock runners. */
  verbose?: boolean;
  /** Told how far the job has got as each unit starts and finishes. */
  onProgress?: (progress: SplitCallProgress) => void;
  /**
   * When the job was launched, which its timeout counts from: its record's
   * `createdAt`. A run that goes on with a job handed over gets what is left
   * of the timeout, never a fresh one. Default: now, as for a job run in one
   * call.
   */
  launchedAt?: Date;
  /** Reads the time, in epoch milliseconds, which the job's timeout is counted
   *  by. Default: `Date.now`. */
  now?: () => number;
  /** How many units a `first` call keeps running at once (default
   *  {@link FIRST_CALL_WIDTH}): the host's cores, say, or its pool's width. */
  width?: number;
}

/**
 * Why a split call is not platform-free, or `null` when it is.
 *
 * @remarks
 * One-shot's test ({@link oneShotPlatformUse}), over each of a split call's
 * programs: a call is platform-free when its runner is a stock runtime given no
 * platform package, and none of its body, `then`, a dict's `merge` or a fold's
 * `combine` holds a `Platform` node.
 *
 * @param request - The request
 * @returns Why it is not platform-free: its runner, or the first platform
 *   function one of its programs calls; `null` when it is platform-free
 * @throws {Error} When one of its programs does not decode as a function.
 */
export function splitCallPlatformUse(request: SplitCallRequest): string | null {
  const runner = runnerPlatformUse(request.runner);
  if (runner !== null) return runner;
  const programs: [string, Uint8Array][] = [['body', request.bodyIr]];
  if (request.then.type === 'some') programs.push(['then', request.then.value]);
  if (request.output.type === 'dict' && request.output.value.merge.type === 'some') programs.push(['merge', request.output.value.merge.value]);
  if (request.output.type === 'fold') programs.push(['combine', request.output.value.combine]);
  for (const [what, ir] of programs) {
    const use = programPlatformUse(ir, what);
    if (use !== null) return use;
  }
  return null;
}

/**
 * Whether a caller whose one-shot grant is `platform_free` may poll a split
 * call's job, which its job records at launch.
 *
 * @remarks
 * It may when the call is platform-free ({@link splitCallPlatformUse}), or
 * when a `platform_free` caller launched it, which launches no other: its own
 * call, found wrong because a program does not decode, among them. A call one
 * of whose programs does not decode, launched under `any`, is not. So a
 * reader never polls the result of a call only an elevated grant could run.
 *
 * @param request - The call
 * @param grant - The grant of the caller who launched it
 * @returns Whether a `platform_free` caller may poll its job
 */
export function splitCallPlatformFree(request: SplitCallRequest, grant: OneShotGrant): boolean {
  if (grant === 'platform_free') return true;
  try {
    return splitCallPlatformUse(request) === null;
  } catch {
    return false;
  }
}

/**
 * Launches a split call: applies the caller's grant, pins its dataset
 * arguments, and writes what its job runs.
 *
 * @remarks
 * In order:
 * 1. **Grant.** `none` is refused, and so is `platform_free` with a call that
 *    is not platform-free, before anything is read or written. A
 *    `platform_free` caller's program that does not decode is `invalid`.
 * 2. **Shape.** A call on the custom runtime, one that partitions no argument,
 *    a `first` call whose limit is below 1, and one whose `then` does not take
 *    the assembled output and then each argument not partitioned — or does
 *    not decode — are `invalid`, naming what is wrong: `then`'s arity and the
 *    count it is given.
 * 3. **Pin.** Each dataset argument is pinned at the hash it holds, and an
 *    `object` argument's own object must be in the store; a partitioned
 *    argument must be a stored collection. What an `object` argument names —
 *    an earlier call's output, say, a collection of thousands of segments —
 *    is the job's to re-reference before it runs ({@link splitCallReference}):
 *    the launch answers a request, and reads nothing of it but its own object.
 * 4. **Write.** The value arguments go through the store's door, so a
 *    partitioned one is a collection the pieces are cut from; the programs and
 *    a fold's zero are stored as objects.
 * 5. **Task.** The task object: the program as its body, on the call's runner,
 *    an input per argument with its partition and no path, as an index build's
 *    are, and the call's output kind: an `array` for a `first` call, whose
 *    limit the job is given.
 *
 * Nothing names what this writes until the job's executions do, so it is
 * written holding the repository's running work.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param workspace - The workspace whose datasets the call reads
 * @param request - The call
 * @param options - The caller's grant, and the ceilings its limits are held to
 * @returns What the job runs, or the `invalid` result a wrong request answers
 * @throws {PermissionDeniedError} For `none`, and for `platform_free` with a
 *   call that is not platform-free (`path` `one-shot`).
 * @throws {WorkspaceNotFoundError} When there is no such workspace
 * @throws {WorkspaceNotDeployedError} When nothing is deployed to it
 */
export async function splitCallPrepare(
  storage: StorageBackend,
  repo: string,
  workspace: string,
  request: SplitCallRequest,
  options: SplitCallOptions,
): Promise<SplitCallTask | ExecuteResult> {
  if (options.grant === 'none') throw new PermissionDeniedError('one-shot');
  if (options.grant === 'platform_free') {
    let use: string | null;
    try {
      use = splitCallPlatformUse(request);
    } catch (err) {
      return invalidExecuteResult(`a program of the call does not decode as a function: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (use !== null) throw new PermissionDeniedError('one-shot');
  }
  if (request.runner.type === 'custom') {
    return invalidExecuteResult('a split call runs on a stock runner, east_c, east_node or east_py: not the custom runtime');
  }
  if (!request.args.some((arg) => arg.partition.type === 'some')) {
    return invalidExecuteResult('a split call partitions at least one of its arguments: its pieces are cut from it');
  }
  if (request.output.type === 'first') {
    const limit = request.output.value.limit;
    if (limit < 1n || limit > BigInt(Number.MAX_SAFE_INTEGER)) {
      return invalidExecuteResult(`a first call answers from 1 to ${Number.MAX_SAFE_INTEGER} elements: its limit is ${limit}`);
    }
  }
  if (request.then.type === 'some') {
    // The assembled output, then each argument the pieces do not cut.
    const given = 1 + request.args.filter((arg) => arg.partition.type === 'none').length;
    let arity: number;
    try {
      arity = programArity(request.then.value);
    } catch (err) {
      return invalidExecuteResult(`then does not decode as a function: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (arity !== given) {
      return invalidExecuteResult(`then takes ${argumentCount(arity)}, and the call gives it ${argumentCount(given)}: ` +
        'the assembled output, then each argument not partitioned, in order');
    }
  }
  await workspaceGetPackage(storage, repo, workspace);

  return withRunningWork(storage, repo, async () => {
    const inputs: string[] = [];
    const objects: number[] = [];
    const read: SplitCallRead[] = [];
    for (const [i, { arg, partition }] of request.args.entries()) {
      let hash: string;
      if (arg.type === 'dataset') {
        // Objects are immutable, so a dataset pinned by its hash is a snapshot.
        const pinned = await workspaceGetDatasetHash(storage, repo, workspace, arg.value);
        if (pinned.refType !== 'value' || pinned.hash === null) {
          return invalidExecuteResult(`Dataset argument ${i} is not assigned (ref type: ${pinned.refType})`);
        }
        hash = pinned.hash;
        read.push({ path: arg.value, hash });
      } else if (arg.type === 'object') {
        if (!await storage.objects.exists(repo, arg.value)) {
          return invalidExecuteResult(`Object argument ${i} names ${arg.value}, which the repository does not hold`);
        }
        hash = arg.value;
        objects.push(i);
      } else {
        hash = await storeDatasetBytes(storage, repo, arg.value);
      }
      if (partition.type === 'some' && await readManifest(storage, repo, hash) === null) {
        return invalidExecuteResult(`Argument ${i} is partitioned, and it is not a collection: its pieces are cut from an Array, a Set or a Dict`);
      }
      inputs.push(hash);
    }

    const program = await storage.objects.write(repo, request.bodyIr);
    const then = request.then.type === 'some' ? await storage.objects.write(repo, request.then.value) : null;
    let kind: TaskOutputKind;
    switch (request.output.type) {
      case 'array':
      // A `first` call's pieces are an `array` call's, which it shares.
      case 'first':
        kind = variant('array', null);
        break;
      case 'set':
        kind = variant('set', null);
        break;
      case 'dict': {
        const merge = request.output.value.merge;
        kind = variant('dict', { merge: merge.type === 'some' ? some(await storage.objects.write(repo, merge.value)) : none });
        break;
      }
      case 'fold':
        kind = variant('fold', {
          zero: await storeDatasetBytes(storage, repo, request.output.value.zero),
          combine: await storage.objects.write(repo, request.output.value.combine),
        });
        break;
    }
    const task = await storage.objects.write(repo, encodeTaskObject({
      kind: TASK_OBJECT_KIND,
      body: variant('east', { program }),
      runner: request.runner,
      inputs: request.args.map(({ partition }) => ({
        path: [],
        index: none,
        source: none,
        partition: partition.type === 'some' ? some(variant('cut', partition.value)) : none,
      })),
      output: { path: [], kind },
      role: variant('data', null),
      environment: none,
    }));
    const first = request.output.type === 'first' ? Number(request.output.value.limit) : null;
    return { task, inputs, objects, then, first, limits: resolveJobLimits(request.limits, options.ceilings), read };
  });
}

/**
 * Re-references what a launched split call's `object` arguments name, before
 * its job reads it.
 *
 * @remarks
 * An `object` argument may have been unreachable for a while — an earlier
 * call's output, say — and its launch checks only that its own object is in
 * the store: what it names may be a collection of thousands of segments, more
 * than a request has time to walk. So the job re-references each argument
 * with everything it names (`touchReachable`), and gc beside running work
 * leaves them while the job reads them. A job holds the repository's running
 * work, and answers no request.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param call - What the launch wrote
 * @returns The `invalid` outcome that names the first argument the store no
 *   longer holds whole, or `null` when it holds every one
 * @throws {GcReadError} When an object cannot be read for a reason other than
 *   its absence, or names other objects and does not decode.
 */
export async function splitCallReference(storage: StorageBackend, repo: string, call: SplitCallTask): Promise<SplitCallOutcome | null> {
  for (const i of call.objects) {
    const hash = call.inputs[i]!;
    if (!await touchReachable(storage, repo, [hash])) {
      return splitCallInvalid(invalidExecuteResult(`Object argument ${i} names ${hash}, which the repository does not hold whole`));
    }
  }
  return null;
}

/**
 * What a launched split call's pieces are, with no unit run: an explain's job.
 *
 * @remarks
 * The pieces are planned as the call's run plans them (`planPieces`), so the
 * count is the run's. Nothing of the plan is kept for a run: a launch that
 * follows plans the pieces again, which costs a read of each partitioned
 * argument's manifest, and finds the objects the explain stored. Planning
 * stores every piece's manifest, and re-cuts the segment at each boundary a
 * `by` or an argument partitioned with another moves, so it is a job's work,
 * never a request's: the request launches the call ({@link splitCallPrepare}),
 * and its job plans it, once it has re-referenced what the call's `object`
 * arguments name ({@link splitCallReference}).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param call - What the launch wrote
 * @param options - `signal`, the job's, which stops the planning between
 *   pieces
 * @returns The piece count, the argument they are cut over and what it weighs
 * @throws {Error} When the pieces cannot be planned: arguments partitioned
 *   together that are not cut by keys of the same types, say.
 * @throws The signal's reason, once it has aborted.
 */
export async function splitCallExplain(
  storage: StorageBackend,
  repo: string,
  call: SplitCallTask,
  options: { readonly signal?: AbortSignal; readonly tasksLock?: LockHandle } = {},
): Promise<SplitCallPlan> {
  const task = decodeTaskObject(await storage.objects.read(repo, call.task));
  const plan = await withRunningWork(storage, repo, () => planPieces(storage, repo, task.inputs, [...call.inputs], pieceSizes, options), options.tasksLock);
  return { pieces: BigInt(plan.pieces.length), over: BigInt(plan.primary), bytes: BigInt(plan.primaryBytes) };
}

/** A unit's progress, as a job reports it. */
function progressOf(progress: PartitionProgress): SplitCallProgress {
  const phase = progress.phase === 'partition' ? variant('partition', null)
    : progress.phase === 'merge' ? variant('merge', null)
    : variant('combine', null);
  return { phase, done: BigInt(progress.completed), units: BigInt(progress.total) };
}

/** `n` arguments, as a refusal counts them. */
function argumentCount(n: number): string {
  return `${n} argument${n === 1 ? '' : 's'}`;
}

/** A text's UTF-8 bytes. */
const utf8Bytes = new TextEncoder();

/** UTF-8 bytes as text: a sequence cut short reads as U+FFFD, and a leading
 *  byte order mark is kept as the character it is, as Node's own decode keeps
 *  it. */
const utf8Text = new TextDecoder('utf-8', { ignoreBOM: true });

/** The last `limit` bytes of a text, and whether it was cut. */
function tail(text: string, limit: number): { text: string; truncated: boolean } {
  const bytes = utf8Bytes.encode(text);
  if (bytes.length <= limit) return { text, truncated: false };
  return { text: utf8Text.decode(bytes.subarray(bytes.length - limit)), truncated: true };
}

/** The first of the identity a `first` call's elements are recorded under —
 *  then its limit, and the task's inputs — so they share no identity with the
 *  task's whole output, nor with a unit's. */
const FIRST_ANSWER = 'first';

/** The first of the identity `then`'s value is recorded under — then `then`'s
 *  program, the assembled output and the arguments not partitioned. */
const THEN_ANSWER = 'then';

/**
 * Records what a split call's job stored beyond the task's own output — a
 * `first` call's first elements, or `then`'s value — as an execution of the
 * call's task, under an identity of its own, that succeeded with it.
 *
 * @remarks
 * The job's record names what it stored only while the store keeps the record,
 * and roots nothing, so this is what gc keeps it by: an execution's output, as
 * the task's own output is kept, for as long as the history keeps the
 * execution. The identity is no input's hash, and so roots nothing more.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param call - The call, whose task the execution is of
 * @param identity - The execution's inputs: the answer's kind, then what it
 *   was made from
 * @param outputHash - What the job stored
 * @param startedAt - When the job began to make it, in epoch milliseconds
 * @param peakBytes - The largest peak its runners reached, when they reported
 *   one
 */
async function recordAnswer(
  storage: StorageBackend,
  repo: string,
  call: SplitCallTask,
  identity: string[],
  outputHash: string,
  startedAt: number,
  peakBytes: number | undefined,
): Promise<void> {
  const executionId = uuidv7();
  await storage.refs.executionWrite(repo, call.task, inputsHash(identity), executionId, variant('success', {
    executionId,
    inputHashes: identity,
    outputHash,
    startedAt: new Date(startedAt),
    completedAt: new Date(),
    peakBytes: peakBytes === undefined ? none : some(BigInt(peakBytes)),
    plan: none,
    unit: false,
  }));
}

/**
 * Runs a split call's job: the task over its pieces, and then `then`.
 *
 * @remarks
 * The task runs with `TaskRunner.execute`, as an index build's does: the
 * engine's pieces and merges, each a unit on the runner, under the budget, and
 * served from the execution cache when it ran before. With `then`, the
 * function then runs once, detached, over the assembled output and the
 * arguments not partitioned, and the value it returns is stored through the
 * store's door. A partitioned argument is the pieces' to read, and is never
 * staged for `then`.
 *
 * A `first` call's job runs its `array` task's pieces itself, in input order,
 * at most `options.width` at once ({@link runFirstPieces}): once the pieces
 * finished from the first hold its limit, the units still running are
 * stopped and none after them starts, and its output is the first `limit`
 * elements, which `then` is given. Those elements, which no execution of the
 * task holds, are recorded as an execution of their own: the task over its
 * inputs and the limit. So is `then`'s value, over `then`'s program and what it
 * was given. gc keeps each by its execution, as it keeps a task's output, and
 * every piece the call ran is cached.
 *
 * Before any unit runs, the job re-references what the call's `object`
 * arguments name ({@link splitCallReference}): an argument the store no longer
 * holds whole ends the call `invalid`, naming it, and nothing runs.
 *
 * The job's timeout is the call's, one budget for the whole job counted from
 * its launch (`options.launchedAt`), however many runs it takes: a run that
 * goes on with a job handed over gets what is left of it, and one that starts
 * with nothing left ends `timed_out` without running a unit. Once it passes,
 * the run is stopped and the call ends `timed_out`.
 *
 * @param storage - Storage backend
 * @param runner - The repository's task runner
 * @param repo - Repository identifier
 * @param call - What the launch wrote
 * @param options - The caller's signal, verbosity and progress, when the job
 *   was launched, and the clock its timeout is counted by
 * @returns What the job came to
 * @throws The signal's reason when `options.signal` stopped the run, which is
 *   the next run's to go on with.
 */
export async function splitCallRun(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  call: SplitCallTask,
  options: SplitCallRunOptions = {},
): Promise<SplitCallOutcome> {
  const now = options.now ?? Date.now;
  const launched = options.launchedAt?.getTime() ?? now();
  /** What is left of the job's timeout. */
  const left = (): number => call.limits.timeoutMs - (now() - launched);
  const quiet = { stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false };
  const timedOut = (output: string | null, report: SplitCallOutcome['report'] = none): SplitCallOutcome => ({
    outcome: variant('timed_out', { ms: BigInt(call.limits.timeoutMs) }),
    output: output === null ? none : some(output),
    ...quiet,
    report,
  });
  if (left() <= 0) return timedOut(null);
  const unheld = await splitCallReference(storage, repo, call);
  if (unheld !== null) return unheld;
  // The task's units as they settle, and the pieces it was cut into.
  let pieces: number | null = null;
  let ran = 0;
  let cached = 0;
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), left());
  const signal = options.signal === undefined ? deadline.signal : AbortSignal.any([options.signal, deadline.signal]);
  try {
    const execution = {
      signal,
      ...(options.verbose !== undefined && { verbose: options.verbose }),
      onPartitionProgress: (progress: PartitionProgress) => {
        if (progress.phase === 'partition') pieces = progress.total;
        if (progress.state === 'completed') {
          if (progress.cached === true) cached++;
          else ran++;
        }
        options.onProgress?.(progressOf(progress));
      },
    };
    const started = Date.now();
    const result = call.first === null
      ? await runner.execute(storage, call.task, [...call.inputs], execution)
      : await runFirstPieces(storage, runner, repo, call.task, call.inputs, call.first, { ...execution, width: options.width ?? FIRST_CALL_WIDTH });
    options.signal?.throwIfAborted();
    // How the task ran. Served whole from the cache it consulted no unit, and
    // its pieces are read from the execution that served it, as they are for
    // a run that took the task up past its pieces.
    const peakBytes = result.peakBytes === undefined ? none : some(BigInt(result.peakBytes));
    const counted = result.cached ? null : pieces;
    const cut = counted ?? await recordedPieces(storage, repo, call, result);
    const report: SplitCallOutcome['report'] = cut === null ? none : some({
      pieces: BigInt(cut),
      ran: BigInt(result.cached ? 0 : ran),
      cached: BigInt(result.cached ? 0 : cached),
      peakBytes,
    });
    if (result.state !== 'success' || result.outputHash === undefined) {
      if (deadline.signal.aborted) return timedOut(null, report);
      const stderr = tail(result.error ?? '', call.limits.maxLogBytes);
      return {
        outcome: variant('failed', { exitCode: BigInt(result.exitCode ?? -1) }),
        output: none,
        stdout: '',
        stderr: stderr.text,
        stdoutTruncated: false,
        stderrTruncated: stderr.truncated,
        report,
      };
    }
    const output = result.outputHash;
    // A `first` call's elements are a collection of their own, which no
    // execution of the task holds.
    if (call.first !== null) {
      await recordAnswer(storage, repo, call, [FIRST_ANSWER, String(call.first), ...call.inputs], output, started, result.peakBytes);
    }
    if (call.then === null) return { outcome: variant('success', { value: output }), output: some(output), ...quiet, report };

    const remaining = left();
    if (remaining <= 0) return timedOut(output, report);
    const task = decodeTaskObject(await storage.objects.read(repo, call.task));
    // The assembled output, then the arguments not partitioned, each by the
    // object it is.
    const unpartitioned = call.inputs.filter((_, i) => task.inputs[i]!.partition.type === 'none');
    const thenStarted = Date.now();
    const detached = await runner.runDetached({
      bodyIr: await storage.objects.read(repo, call.then),
      args: [output, ...unpartitioned].map((dataset) => ({ dataset })),
      runner: task.runner,
      limits: { ...call.limits, timeoutMs: remaining },
    }, {
      storage,
      signal,
      ...(options.verbose !== undefined && { verbose: options.verbose }),
    });
    options.signal?.throwIfAborted();
    const streams = {
      stdout: detached.stdout,
      stderr: detached.stderr,
      stdoutTruncated: detached.stdoutTruncated,
      stderrTruncated: detached.stderrTruncated,
    };
    switch (detached.kind) {
      case 'success': {
        const value = await storeDatasetBytes(storage, repo, detached.value);
        await recordAnswer(storage, repo, call, [THEN_ANSWER, call.then, output, ...unpartitioned], value, thenStarted, undefined);
        return { outcome: variant('success', { value }), output: some(output), ...streams, report };
      }
      case 'failed':
        // Stopped at the deadline, a detached run answers failed.
        if (deadline.signal.aborted) return { ...timedOut(output, report), ...streams };
        return { outcome: variant('failed', { exitCode: BigInt(detached.exitCode) }), output: some(output), ...streams, report };
      case 'too_large':
        return { outcome: variant('too_large', { bytes: BigInt(detached.bytes), limit: BigInt(detached.limit) }), output: some(output), ...streams, report };
      case 'timed_out':
        return { ...timedOut(output, report), ...streams };
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * How many pieces a split call's task was cut into, as the execution that
 * holds its output records it: the record's `plan` names the task's last
 * stage, whose `previous` chain leads back to the pieces; a task with no plan
 * was one piece.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param call - The call, whose task and inputs the execution is of
 * @param result - The task's result, naming its execution
 * @returns The pieces, or `null` when the execution did not succeed, or its
 *   record or plans cannot be read
 */
async function recordedPieces(storage: StorageBackend, repo: string, call: SplitCallTask, result: TaskResult): Promise<number | null> {
  if (result.state !== 'success') return null;
  try {
    const record = await executionGet(storage, repo, call.task, inputsHash([...call.inputs]), result.executionId);
    if (record === null || record.type !== 'success') return null;
    if (record.value.plan.type === 'none') return 1;
    for (let next: string | null = record.value.plan.value; next !== null;) {
      const plan = decodeUnitPlan(await storage.objects.read(repo, next));
      if (plan.stage.type === 'pieces') return plan.stage.value.length;
      next = plan.previous.type === 'some' ? plan.previous.value : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * A split call's result, as a poll answers it: the value read from the store,
 * spliced when it is a collection, up to `maxResultBytes`.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param outcome - What the job came to
 * @param read - What the call read, which the result names
 * @param maxResultBytes - The largest value answered inline; over it the result
 *   is `too_large`, and the caller reads the output by its hash
 * @returns The call's result
 */
export async function splitCallResult(
  storage: StorageBackend,
  repo: string,
  outcome: SplitCallOutcome,
  read: readonly SplitCallRead[],
  maxResultBytes: number,
): Promise<ExecuteResult> {
  const streams = {
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    stdoutTruncated: outcome.stdoutTruncated,
    stderrTruncated: outcome.stderrTruncated,
    inputs: read.map(({ path, hash }) => ({ path, index: none, hash })),
    // A split call is a one-shot's, which lays no draft, and so is ended by none
    drafts: [],
    draftEnd: none,
  };
  const ended = outcome.outcome;
  switch (ended.type) {
    case 'success': {
      const opened = await openDatasetObject(storage, repo, ended.value.value);
      const bytes = opened.manifest === null ? (await storage.objects.stat(repo, opened.hash)).size : manifestByteSize(opened.manifest);
      if (bytes > maxResultBytes) {
        return { outcome: variant('too_large', { bytes: BigInt(bytes), limit: BigInt(maxResultBytes) }), ...streams };
      }
      return { outcome: variant('success', { value: await readDatasetWhole(storage, repo, ended.value.value) }), ...streams };
    }
    case 'invalid':
      return { outcome: variant('invalid', ended.value), ...streams, inputs: [] };
    case 'failed':
      return { outcome: variant('failed', ended.value), ...streams };
    case 'too_large':
      return { outcome: variant('too_large', ended.value), ...streams };
    case 'timed_out':
      return { outcome: variant('timed_out', ended.value), ...streams };
  }
}

/**
 * The outcome a launch that found the request wrong files: `invalid`, and
 * nothing ran.
 *
 * @param result - The `invalid` result {@link splitCallPrepare} answered
 * @returns The job's outcome
 */
export function splitCallInvalid(result: ExecuteResult): SplitCallOutcome {
  const diagnostics = result.outcome.type === 'invalid' ? result.outcome.value.diagnostics : [];
  return {
    outcome: variant('invalid', { diagnostics }),
    output: none,
    stdout: result.stdout,
    stderr: result.stderr,
    stdoutTruncated: result.stdoutTruncated,
    stderrTruncated: result.stderrTruncated,
    report: none,
  };
}
