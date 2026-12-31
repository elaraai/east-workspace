/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The engine: a task whose work is split over its inputs, run as a unit per
 * piece and assembled by its output kind, a stage at a time.
 *
 * The pieces come from `pieces.ts`. Each runs the task's program as a unit of
 * its own, an execution cached on the task and the piece's inputs, so a re-run
 * after an edit runs only the pieces the edit touched. Their outputs are then
 * assembled by the task's output kind:
 *
 * - an array's are concatenated through the store's door, which re-cuts the
 *   seams between them;
 * - a set's, a dict's or a changes' are grouped where their key ranges overlap.
 *   A group of one is its own result; a larger one is merged by `merge` units over key
 *   ranges of about the pieces' middle size, each range through a tree of units
 *   of a fixed fan-in. The results, disjoint and in key order, are
 *   concatenated;
 * - a fold's partials are folded by `merge` units in piece order, through the
 *   same tree.
 *
 * The units run a stage at a time: the pieces, then each level of the tree.
 * Each stage is a `$plan` object, written as the stage starts and named by the
 * plan sidecar of the task's execution, which roots it for GC until the
 * execution ends. A run that stops mid-task takes the stage up again from its
 * plan, and finds the units that finished in the execution cache. Each plan
 * names the one before it, and the task's `success` record names the last, so
 * gc finds every unit the output was assembled from ({@link stageUnits}).
 * {@link SplitTask} is the stages; the dataflow runs their units beside every
 * other task's, and {@link executeSplitTask} runs them in a pool of its own for
 * a task run on its own.
 *
 * A task may be given the parts to assemble in place of pieces to plan: the
 * task that collects what a loop's steps added (`execution/loop.ts`), whose
 * parts are the steps' outputs, in step order. It has no pieces stage, and is
 * assembled from there as any task's pieces' outputs are.
 *
 * Both run a stage's first unit alone, to measure the stage's peak memory, and
 * the rest once it has settled, each expecting to need the largest peak a unit
 * of the stage has reached in the run, which a local runner reserves from its
 * budget. A peak comes from the unit's runner, or from the execution record of
 * a unit the cache serves. A backend whose units are stopped when they outgrow
 * their share opts out of measuring (`ExecuteOptions.firstWave`): every unit of
 * a stage starts at once, each expecting to need an estimate — the task's
 * previous peak; or, the first time a task runs, what the largest piece holds
 * of its rows decoded, as its program reads them, and for its merges the peak
 * its pieces reached — which the stage's measured peaks take over from.
 *
 * A merge is a unit cached like a piece, on the task and its parts. Nothing
 * here decodes a part whole: grouping reads each part's manifest and its last
 * segment, and a range is a small object the merge units read. The pieces, the
 * ranges and the tree come from the inputs and platform constants, never from
 * the pool width, the budget or timing, so a task writes the same bytes on
 * every machine at every `-j`.
 *
 * While the units run, the task's own execution is recorded `running`, under
 * the owner its driver passes, whose identity its record carries, and its log
 * names each unit's execution. An aborted run records it `cancelled`, for the
 * reason `aborted`; a run that yields leaves it `interrupted`, for the reason
 * `yielded`; and a failure is the lowest-index failing unit's. However it
 * ends, its end is recorded once its log is written and flushed, so a reader
 * that finds the task ended reads its whole log.
 *
 * Each execution of a task is a split scope ({@link SplitTask.scope}): a
 * random id its units are run under, which says whether a later unit reads
 * what each writes, and which ends as the execution does. A runner whose units
 * run on another host may keep a stage's outputs there for the next stage, and
 * keep nothing once the scope has ended; nothing of it is hashed or recorded.
 *
 * The engine runs wherever its driver does: it reaches storage through the
 * storage interfaces and runs units through the executor its driver gives, and
 * knows nothing of the process it runs in but the owner its driver names.
 *
 * @packageDocumentation
 */

import {
  SortedMap, SortedSet, StringType, compareFor, decodeBeast2ElementsFor, none, segmentKeyTypeOf, some, variant, walkIR,
  type AsyncFunctionIR, type FunctionIR, type IR,
} from '@elaraai/east';
import { decodedWeightFor } from '@elaraai/east/internal';
import {
  UNIT_PLAN_KIND,
  decodeUnitPlan,
  encodeUnitPlan,
  manifestByteSize,
  pathToString,
  type ExecutionOwner,
  type ExecutionStatus,
  type PartitionProgress,
  type TaskObject,
  type UnitPlanGroup,
  type UnitPlanStage,
} from '@elaraai/e3-types';
import { inputsHash } from '../executions.js';
import { uuidv7 } from '../uuid.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { DatasetSegments } from '../dataset-open.js';
import { keptObject } from '../memo.js';
import { storeCollection, storeDatasetBytes } from '../store-collection.js';
import { probeExecutionCache, type ExecuteOptions, type ExecutionIds, type ExecutionResult } from './cache.js';
import type { ExecutionLiveness, ExpectedPeakWatch, MergeParts, SplitScope, SplitUnit } from './interfaces.js';
import { planForEach, planPieces, pieceSizes, type ForEachPlan, type PiecePlan, type PieceSizes } from './pieces.js';
import { decodeProgramIR, emittedCollectionType } from './programs.js';
import { mergeComponents, mergeTreeGroups, mergeTreeLevels, planMergeRanges } from './steps.js';

/**
 * The identity a split task's own `running` record carries when its driver
 * names no owner — and a loop's, which is recorded as one is: pid 0, which the
 * local judgement of what still runs takes for no process at all.
 *
 * @internal
 */
export const NO_OWNER: ExecutionOwner = { pid: 0n, pidStartTime: 0n, bootId: '' };

/** The first of a merge unit's inputs as its execution records them — then its
 *  range, when it has one, and its parts — so no merge shares an identity with
 *  a piece of the same task. */
const MERGE_UNIT = 'merge';

/**
 * Whether a unit's inputs, as its execution records them, are a merge unit's
 * — a set's or a dict's merge over a key range, or a step of a fold's combine
 * — rather than a piece's: they begin with the merge's tag.
 *
 * @param inputHashes - The inputs a unit's execution record names
 * @returns Whether they are a merge unit's
 * @example
 * ```ts
 * isMergeUnitInputs(stageUnits(stage)[0]!.inputs); // true for a merge level's unit
 * ```
 */
export function isMergeUnitInputs(inputHashes: readonly string[]): boolean {
  return inputHashes[0] === MERGE_UNIT;
}

/** An error's message. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** How many manifests a stage's estimate reads at once. */
const ESTIMATE_READS = 16;

/** How many segments of an input are decoded to weigh its rows: its first,
 *  its middle and its last. */
const SAMPLE_SEGMENTS = 3;

/** What a runner holds beside the rows it decodes, in a first run's estimate
 *  of a piece: its runtime and the threads it frames on.
 *  @internal */
export const RUNNER_BYTES = 64 * 2 ** 20;

/** What a piece whose output is a Set, a Dict or changes buffers of what it
 *  emits, in a first run's estimate: the most a runner's run sorter holds before it
 *  writes a run (`v5/runs.ts`).
 *  @internal */
export const SORTER_BYTES = 64 * 2 ** 20;

/**
 * The largest peak resident memory a task's latest successful executions
 * recorded — its own, and those of its pieces and merges — or `undefined` when
 * none recorded one, or they cannot be read.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - Hash of the task object
 * @returns The peak, in bytes
 */
export async function previousPeak(storage: StorageBackend, repo: string, taskHash: string): Promise<number | undefined> {
  let latest: Awaited<ReturnType<StorageBackend['refs']['executionListLatest']>>;
  try {
    latest = await storage.refs.executionListLatest(repo, taskHash);
  } catch {
    return undefined;
  }
  let peak: number | undefined;
  for (const { status } of latest) {
    if (status.type === 'success' && status.value.peakBytes.type === 'some') {
      peak = Math.max(peak ?? 0, Number(status.value.peakBytes.value));
    }
  }
  return peak;
}

/** What a runner's pager keeps of an input it reads by key, at most: its
 *  cache of decoded segments (`v5/SPEC.md`, "The pager's cache").
 *  @internal */
export const PAGER_CACHE_BYTES = 256 * 2 ** 20;

/**
 * How a program reads one of its inputs, which is what a runner that opens it
 * lazily holds of it:
 * - `none`: nothing — the program never reads it, or only its size, which its
 *   index gives;
 * - `scan`: a segment at a time — the program only loops over it (`$.for`), or
 *   reads its first or its last key;
 * - `keyed`: the segments its reads by key or position reach (`get`, `has`,
 *   `range`, `prefix` and the like), as many as the runner's pager keeps — the
 *   program reads it so, and may loop over it too;
 * - `whole`: all of it — the program uses it any other way, for which the
 *   runner decodes it whole.
 */
export type InputRead = 'none' | 'scan' | 'keyed' | 'whole';

/** How a program uses one of its inputs ({@link inputUses}). */
export interface InputUse {
  /** What a runner that opens it lazily holds of it. */
  readonly read: InputRead;
  /** Whether the program goes over its rows: a loop over it, or a use a runner
   *  decodes it whole for. One it only looks keys up in, or asks its size, its
   *  first or its last key, it does not go over, and takes no longer over the
   *  more of it there is. */
  readonly walked: boolean;
}

/** The reads, from the least a runner holds to the most. */
const READS: readonly InputRead[] = ['none', 'scan', 'keyed', 'whole'];

/** The builtins a lazily opened input answers from its index. */
const SIZE_BUILTINS: ReadonlySet<string> = new Set(['DictSize', 'SetSize', 'ArraySize']);

/** The builtins a lazily opened input serves by key or position, decoding
 *  only the segments they reach: a read of one key, and a key range, which is
 *  a view its pager serves — placed by its two ends and read through the
 *  input's own cache, whatever is then read of it. */
const KEYED_BUILTINS: ReadonlySet<string> = new Set([
  'DictHas', 'DictGet', 'DictTryGet', 'DictGetOrDefault', 'DictRange', 'DictPrefix',
  'SetHas', 'SetRange', 'SetPrefix',
  'ArrayHas', 'ArrayGet', 'ArrayTryGet', 'ArrayGetOrDefault',
]);

/** The builtins that read a lazily opened input's two ends: its index gives
 *  the first key and its last segment the last, so a runner holds no more of
 *  it than a loop over it does. */
const END_BUILTINS: ReadonlySet<string> = new Set(['DictMinKey', 'DictMaxKey', 'SetMinKey', 'SetMaxKey']);

/** What a builtin that takes an input as its collection reads of it; none for
 *  one a runner decodes the input whole for. */
function builtinRead(builtin: string): InputRead | undefined {
  if (SIZE_BUILTINS.has(builtin)) return 'none';
  if (END_BUILTINS.has(builtin)) return 'scan';
  return KEYED_BUILTINS.has(builtin) ? 'keyed' : undefined;
}

/** Maximum memoized call-context signatures per helper function in {@link inputReads}. */
const MAX_FN_MEMO = 1024;

const compareString = compareFor(StringType);

/**
 * How a program reads each of its first `count` parameters — a task's inputs
 * — found by lexically scoped, inter-procedural analysis of its IR.
 *
 * @remarks
 * A loop over a parameter is a scan; a builtin that takes the parameter as its
 * collection reads none of it when the index answers it (its size), is a scan
 * when it reads its first or last key, and is a keyed read when the input
 * serves it by key or position — a key range among them, which is how a body
 * reads an index of a record. Analysis follows
 * immutable `Let` variable aliases (`$.const`), immutable `Let`-bound functions
 * (including `East.importFunction` helpers), inline `Function`/`AsyncFunction`
 * callees, and lexical shadowing across parameters, loops, `Match`, `TryCatch`,
 * and `Let` bindings, memoized by `(callee, boundTrackedParams)`. Any other
 * use — binding to a mutable variable (`$.let`), passing to an unknown callee,
 * returning, storing in a container, or any other builtin, which may build as
 * much again — reads it whole, as a runner then decodes it. A closure's capture
 * of it is not a use; what the closure does with it is. A parameter used in
 * several ways is read the most of them.
 *
 * @param program - The program's root function
 * @param count - How many of its parameters are inputs
 * @returns How each input is read, in parameter order
 */
export function inputReads(program: FunctionIR | AsyncFunctionIR, count: number): InputRead[] {
  return inputUses(program, count).map(({ read }) => read);
}

/**
 * How a program uses each of its first `count` parameters: how it reads each,
 * as {@link inputReads} says, and whether it goes over its rows.
 *
 * @param program - The program's root function
 * @param count - How many of its parameters are inputs
 * @returns How each input is used, in parameter order
 */
export function inputUses(program: FunctionIR | AsyncFunctionIR, count: number): InputUse[] {
  type FnIR = FunctionIR | AsyncFunctionIR;
  type Binding =
    | { readonly kind: 'input'; readonly index: number; readonly sig: string }
    | { readonly kind: 'fn'; readonly node: FnIR; readonly env: ReadonlyMap<string, Binding>; readonly sig: string };

  const params = program.value.parameters.slice(0, Math.max(0, count));
  const uses: { read: InputRead; walked: boolean }[] = params.map(() => ({ read: 'none', walked: false }));
  if (uses.length === 0) return uses;

  /** Notes a use of an input: a loop over it, and a use of it whole, go over it. */
  const mark = (index: number, read: InputRead, walked = read === 'scan' || read === 'whole'): void => {
    const use = uses[index]!;
    if (READS.indexOf(read) > READS.indexOf(use.read)) use.read = read;
    use.walked ||= walked;
  };

  const fnIds = new Map<FnIR, number>();
  const fnId = (node: FnIR): number => {
    let id = fnIds.get(node);
    if (id === undefined) {
      id = fnIds.size;
      fnIds.set(node, id);
    }
    return id;
  };

  const fnNames = new Map<FnIR, ReadonlySet<string>>();
  const referencedNames = (fn: FnIR): ReadonlySet<string> => {
    let names = fnNames.get(fn);
    if (names === undefined) {
      const found = new Set<string>();
      walkIR(fn.value.body as IR, (node) => {
        if (node.type === 'Variable') found.add(node.value.name);
      });
      names = found;
      fnNames.set(fn, names);
    }
    return names;
  };

  const envSig = (env: ReadonlyMap<string, Binding>): string => {
    if (env.size === 0) return '';
    return [...env.entries()]
      .sort(([a], [b]) => compareString(a, b))
      .map(([name, binding]) => `${name}=${binding.sig}`)
      .join(',');
  };

  const makeClosure = (node: FnIR, env: ReadonlyMap<string, Binding>): Extract<Binding, { kind: 'fn' }> => {
    const needed = referencedNames(node);
    const paramNames = new Set(node.value.parameters.map((p) => p.value.name));
    const captured = new Map<string, Binding>();
    for (const [name, binding] of env) {
      if (needed.has(name) && !paramNames.has(name)) captured.set(name, binding);
    }
    return { kind: 'fn', node, env: captured, sig: `f${fnId(node)}(${envSig(captured)})` };
  };

  const markReachableWhole = (env: ReadonlyMap<string, Binding>, seen = new Set<string>()): void => {
    for (const binding of env.values()) {
      if (binding.kind === 'input') {
        mark(binding.index, 'whole');
      } else if (!seen.has(binding.sig)) {
        seen.add(binding.sig);
        markReachableWhole(binding.env, seen);
      }
    }
  };

  const memo = new Map<FnIR, Set<string>>();

  const analyzeFunction = (fn: FnIR, env: ReadonlyMap<string, Binding>): void => {
    const needed = referencedNames(fn);
    const scoped = new Map<string, Binding>();
    for (const [name, binding] of env) {
      if (needed.has(name)) scoped.set(name, binding);
    }
    const sig = envSig(scoped);
    let seen = memo.get(fn);
    if (seen?.has(sig)) return;
    if (seen !== undefined && seen.size >= MAX_FN_MEMO) {
      markReachableWhole(scoped);
      return;
    }
    if (seen === undefined) {
      seen = new Set<string>();
      memo.set(fn, seen);
    }
    seen.add(sig);
    analyze(fn.value.body as IR, scoped);
  };

  const resolveValue = (node: IR, env: ReadonlyMap<string, Binding>): Binding | undefined => {
    if (node.type === 'Variable') return env.get(node.value.name);
    if (node.type === 'Function' || node.type === 'AsyncFunction') return makeClosure(node, env);
    if (node.type === 'Block') {
      const statements = node.value.statements as IR[];
      if (statements.length === 0) return undefined;
      const blockEnv = new Map(env);
      for (let i = 0; i < statements.length - 1; i++) analyzeStmt(statements[i]!, blockEnv);
      const last = statements[statements.length - 1]!;
      if (last.type === 'Let') {
        analyzeStmt(last, blockEnv);
        return undefined;
      }
      return resolveValue(last, blockEnv);
    }
    analyze(node, env);
    return undefined;
  };

  const analyzeLoopTarget = (target: IR, env: ReadonlyMap<string, Binding>): void => {
    const binding = resolveValue(target, env);
    if (binding?.kind === 'input') mark(binding.index, 'scan');
    else if (binding?.kind === 'fn') analyzeFunction(binding.node, binding.env);
  };

  const analyzeStmt = (stmt: IR, env: Map<string, Binding>): void => {
    if (stmt.type === 'Let') {
      const { variable, value } = stmt.value;
      const name = variable.value.name;
      if (!variable.value.mutable) {
        const binding = resolveValue(value as IR, env);
        if (binding !== undefined) env.set(name, binding);
        else env.delete(name);
      } else {
        analyze(value as IR, env);
        env.delete(name);
      }
      return;
    }
    analyze(stmt, env);
  };

  const analyze = (node: IR, env: ReadonlyMap<string, Binding>): void => {
    switch (node.type) {
      case 'Value':
      case 'Continue':
      case 'Break':
        return;

      case 'Variable': {
        const binding = env.get(node.value.name);
        if (binding?.kind === 'input') mark(binding.index, 'whole');
        else if (binding?.kind === 'fn') analyzeFunction(binding.node, binding.env);
        return;
      }

      case 'Error':
        analyze(node.value.message as IR, env);
        return;

      case 'TryCatch': {
        analyze(node.value.try_body as IR, env);
        const catchEnv = new Map(env);
        catchEnv.delete(node.value.message.value.name);
        catchEnv.delete(node.value.stack.value.name);
        analyze(node.value.catch_body as IR, catchEnv);
        analyze(node.value.finally_body as IR, env);
        return;
      }

      case 'Let':
        analyzeStmt(node, new Map(env));
        return;

      case 'Assign': {
        const target = env.get(node.value.variable.value.name);
        if (target?.kind === 'input') mark(target.index, 'whole');
        else if (target?.kind === 'fn') analyzeFunction(target.node, target.env);
        analyze(node.value.value as IR, env);
        return;
      }

      case 'As':
      case 'NewRef':
      case 'Variant':
      case 'UnwrapRecursive':
      case 'WrapRecursive':
      case 'Return':
        analyze(node.value.value as IR, env);
        return;

      case 'GetField':
        analyze(node.value.struct as IR, env);
        return;

      case 'Function':
      case 'AsyncFunction': {
        const closure = makeClosure(node, env);
        analyzeFunction(closure.node, closure.env);
        return;
      }

      case 'Call':
      case 'CallAsync': {
        const callee = resolveValue(node.value.function as IR, env);
        const args = node.value.arguments as IR[];
        if (callee?.kind === 'fn') {
          const callEnv = new Map(callee.env);
          const calleeParams = callee.node.value.parameters;
          for (let i = 0; i < calleeParams.length; i++) {
            const paramName = calleeParams[i]!.value.name;
            if (i < args.length) {
              const bound = resolveValue(args[i]!, env);
              if (bound !== undefined) callEnv.set(paramName, bound);
              else callEnv.delete(paramName);
            } else {
              callEnv.delete(paramName);
            }
          }
          for (let i = calleeParams.length; i < args.length; i++) analyze(args[i]!, env);
          analyzeFunction(callee.node, callEnv);
          return;
        }
        if (callee?.kind === 'input') mark(callee.index, 'whole');
        for (const arg of args) analyze(arg, env);
        return;
      }

      case 'NewArray':
      case 'NewSet':
      case 'NewVector':
      case 'NewMatrix':
        for (const v of node.value.values as IR[]) analyze(v, env);
        return;

      case 'NewDict':
        for (const entry of node.value.values as { key: IR; value: IR }[]) {
          analyze(entry.key, env);
          analyze(entry.value, env);
        }
        return;

      case 'Struct':
        for (const field of node.value.fields as { name: string; value: IR }[]) analyze(field.value, env);
        return;

      case 'Block': {
        const blockEnv = new Map(env);
        for (const stmt of node.value.statements as IR[]) analyzeStmt(stmt, blockEnv);
        return;
      }

      case 'IfElse':
        for (const branch of node.value.ifs as { predicate: IR; body: IR }[]) {
          analyze(branch.predicate, env);
          analyze(branch.body, env);
        }
        analyze(node.value.else_body as IR, env);
        return;

      case 'Match':
        analyze(node.value.variant as IR, env);
        for (const c of node.value.cases as { case: string; variable: { value: { name: string } }; body: IR }[]) {
          const caseEnv = new Map(env);
          caseEnv.delete(c.variable.value.name);
          analyze(c.body, caseEnv);
        }
        return;

      case 'While':
        analyze(node.value.predicate as IR, env);
        analyze(node.value.body as IR, env);
        return;

      case 'ForArray': {
        analyzeLoopTarget(node.value.array as IR, env);
        const bodyEnv = new Map(env);
        bodyEnv.delete(node.value.key.value.name);
        bodyEnv.delete(node.value.value.value.name);
        analyze(node.value.body as IR, bodyEnv);
        return;
      }

      case 'ForSet': {
        analyzeLoopTarget(node.value.set as IR, env);
        const bodyEnv = new Map(env);
        bodyEnv.delete(node.value.key.value.name);
        analyze(node.value.body as IR, bodyEnv);
        return;
      }

      case 'ForDict': {
        analyzeLoopTarget(node.value.dict as IR, env);
        const bodyEnv = new Map(env);
        bodyEnv.delete(node.value.key.value.name);
        bodyEnv.delete(node.value.value.value.name);
        analyze(node.value.body as IR, bodyEnv);
        return;
      }

      case 'Builtin': {
        const args = node.value.arguments as IR[];
        const read = builtinRead(node.value.builtin);
        if (args.length > 0 && read !== undefined) {
          const target = resolveValue(args[0]!, env);
          if (target?.kind === 'input') {
            mark(target.index, read, false);
          } else if (target?.kind === 'fn') {
            analyzeFunction(target.node, target.env);
          }
          for (let i = 1; i < args.length; i++) analyze(args[i]!, env);
          return;
        }
        for (const arg of args) analyze(arg, env);
        return;
      }

      case 'Platform':
        for (const arg of node.value.arguments as IR[]) analyze(arg, env);
        return;

      default: {
        const exhaustive: never = node;
        return exhaustive;
      }
    }
  };

  const rootEnv = new Map<string, Binding>();
  for (let i = 0; i < params.length; i++) {
    rootEnv.set(params[i]!.value.name, { kind: 'input', index: i, sig: `i${i}` });
  }
  for (let i = params.length; i < program.value.parameters.length; i++) {
    rootEnv.delete(program.value.parameters[i]!.value.name);
  }
  analyze(program.value.body as IR, rootEnv);
  return uses;
}

/** Sampled decoded-weight statistics for a stored collection. */
interface CollectionWeight {
  /** Decoded bytes per stored segment byte (`sampledDecodedWeight / sampledStoredBytes`). */
  readonly bytesRatio: number;
  /** Mean decoded bytes of one sampled segment (`sampledDecodedWeight / sampledSegments`). */
  readonly avgSegWeight: number;
}

/**
 * Sampled decoded weight of a stored collection: the decoded-to-stored byte
 * ratio and the mean decoded weight of one segment (east's `decodedWeightFor`,
 * by its type — east-c's layout, so in east-c the memory they hold), measured
 * over up to {@link SAMPLE_SEGMENTS} segments.
 *
 * @remarks
 * Scaling by stored bytes (`bytesRatio`) rather than row counts stays accurate
 * on heterogeneous collections whose sampled segments hold a few large rows
 * while other pieces hold thousands of small rows.
 *
 * @param opened - The collection
 * @returns The sampled byte ratio and average segment decoded weight; zeroes for an empty collection
 */
async function collectionWeight(opened: DatasetSegments): Promise<CollectionWeight> {
  const count = opened.segmentCount;
  if (count === 0) return { bytesRatio: 0, avgSegWeight: 0 };
  const type = opened.typeValue;
  const weigh = decodedWeightFor(type);
  const decode = decodeBeast2ElementsFor(type);
  const keyType = segmentKeyTypeOf(type);
  const compare = keyType === null ? null : compareFor(keyType) as (a: unknown, b: unknown) => number;
  let weight = 0;
  let stored = 0;
  const picks = [...new Set(Array.from({ length: SAMPLE_SEGMENTS }, (_, i) => Math.floor(i * (count - 1) / Math.max(1, SAMPLE_SEGMENTS - 1))))];
  for (const seg of picks) {
    const segBytes = await opened.segment(seg);
    const elements: unknown[] = [];
    for await (const element of decode([segBytes])) elements.push(element);
    // The segment as the pager keeps it: a container of its rows.
    const container = type.type === 'Set' ? new SortedSet(elements, compare!)
      : type.type === 'Dict' ? new SortedMap(elements as [unknown, unknown][], compare!)
        : elements;
    weight += weigh(container);
    stored += segBytes.byteLength;
  }
  return {
    bytesRatio: stored === 0 ? 0 : weight / stored,
    avgSegWeight: weight / picks.length,
  };
}

/**
 * What the largest of a split task's pieces holds of its inputs, as its
 * program reads them ({@link inputReads}): an input it only loops over, two
 * segments of it; one it reads by key, the segments its pager keeps, at most;
 * any other, all of its stored bytes scaled by the collection's sampled
 * decoded-to-stored byte ratio ({@link collectionWeight}). A value that is not
 * a collection counts at its stored bytes, and the runner's own memory and, for
 * a Set or Dict output, its sorter's buffer are added. A runner that decodes
 * its inputs whole, and a program that cannot be read, read every input whole.
 *
 * @remarks
 * The estimate the pieces' stage starts with the first time its task runs,
 * where a stage starts with one (`ExecuteOptions.firstWave`): the engine's, and
 * a `first` split call's pieces too (`runFirstPieces`).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param task - The task
 * @param inputHashes - Its input hashes
 * @param units - Its pieces
 * @param planned - The partitioned inputs the planning opened, by position,
 *   read rather than their manifests decoded again
 * @returns The bytes the largest piece is expected to hold
 */
export async function piecesWeight(
  storage: StorageBackend,
  repo: string,
  task: TaskObject,
  inputHashes: readonly string[],
  units: readonly SplitUnit[],
  planned: ReadonlyMap<number, DatasetSegments> = new Map(),
): Promise<number> {
  const uses = await taskInputUses(storage, repo, task);
  /** What a collection of `storedBytes` segment bytes holds as it is read. */
  const held = (read: InputRead, storedBytes: number, weight: CollectionWeight): number => {
    if (read === 'none') return 0;
    const whole = storedBytes * weight.bytesRatio;
    const scan = Math.min(whole, 2 * weight.avgSegWeight);
    if (read === 'scan') return scan;
    if (read === 'keyed') return Math.min(whole, PAGER_CACHE_BYTES + scan);
    return whole;
  };
  const partitioned: { index: number; read: InputRead; weight: CollectionWeight }[] = [];
  const eachInputs: { index: number; read: InputRead }[] = [];
  const { kind } = task.output;
  let shared = RUNNER_BYTES + (kind.type === 'set' || kind.type === 'dict' || kind.type === 'changes' ? SORTER_BYTES : 0);
  for (const [index, input] of task.inputs.entries()) {
    const { read } = uses[index]!;
    if (read === 'none') continue;
    if (input.partition.type === 'some' && input.partition.value.type === 'each') {
      eachInputs.push({ index, read });
      continue;
    }
    const hash = inputHashes[index]!;
    let opened: DatasetSegments;
    try {
      opened = planned.get(index) ?? await DatasetSegments.open(storage, repo, hash);
    } catch {
      shared += (await storage.objects.stat(repo, hash)).size;
      continue;
    }
    const weight = await collectionWeight(opened);
    if (input.partition.type === 'some') partitioned.push({ index, read, weight });
    else shared += held(read, manifestByteSize(opened.manifest), weight);
  }
  let largest = 0;
  // A few manifests at a time: a stage may have hundreds of pieces.
  if (partitioned.length > 0 || eachInputs.length > 0) {
    for (let at = 0; at < units.length; at += ESTIMATE_READS) {
      const weights = await Promise.all(units.slice(at, at + ESTIMATE_READS).map(async (unit) => {
        let bytes = 0;
        for (const { index, read, weight } of partitioned) {
          const piece = await DatasetSegments.open(storage, repo, unit.inputs[index]!);
          bytes += held(read, manifestByteSize(piece.manifest), weight);
        }
        for (const { index, read } of eachInputs) {
          const hash = unit.inputs[index]!;
          try {
            const opened = await DatasetSegments.open(storage, repo, hash);
            const weight = await collectionWeight(opened);
            bytes += held(read, manifestByteSize(opened.manifest), weight);
          } catch {
            bytes += (await storage.objects.stat(repo, hash)).size;
          }
        }
        return bytes;
      }));
      largest = Math.max(largest, ...weights);
    }
  }
  return Math.ceil(shared + largest);
}

/** How a program uses each of its parameters, from its IR bundle: one decoder for
 *  every program, so what it finds is kept by the program's hash
 *  ({@link keptObject}). */
function programUses(bytes: Uint8Array): InputUse[] {
  const program = decodeProgramIR(bytes);
  return inputUses(program, program.value.parameters.length);
}

/** Two uses of an input as one: the read that holds the most of it, and whether
 *  either goes over it. */
function bothUses(a: InputUse, b: InputUse): InputUse {
  return { read: READS[Math.max(READS.indexOf(a.read), READS.indexOf(b.read))]!, walked: a.walked || b.walked };
}

/** How the task's program uses each of its inputs: whole, every one, on a
 *  runner that decodes them so, or when the program cannot be read. Where
 *  functions run before the program, as they and it use the input between them.
 *  A task that names no runner has its inputs opened lazily, whatever runs it. */
async function taskInputUses(storage: StorageBackend, repo: string, task: TaskObject): Promise<InputUse[]> {
  const whole = task.inputs.map((): InputUse => ({ read: 'whole', walked: true }));
  const { body, runner } = task;
  if (body.type !== 'east' || runner.type === 'custom' || (runner.type !== 'default' && runner.value.decode.type === 'whole')) return whole;
  const { program, before } = body.value;
  try {
    const functions = await Promise.all([...before.map((each) => each.program), program].map((hash) => keptObject(storage, repo, hash, programUses)));
    // Each after the first is given what the one before it emitted, ahead of the inputs
    return task.inputs.map((_, index) => functions.map((uses, at) => uses[at === 0 ? index : index + 1]!).reduce(bothUses));
  } catch {
    return whole;
  }
}

/** Which of a task's partitioned inputs its pieces are cut over, by position:
 *  those its program goes over ({@link InputUse.walked}); every one, where it
 *  has only one, or goes over none. */
async function cutInputs(storage: StorageBackend, repo: string, task: TaskObject): Promise<ReadonlySet<number>> {
  const partitioned = [...task.inputs.keys()].filter((index) => task.inputs[index]!.partition.type === 'some');
  if (partitioned.length < 2) return new Set(partitioned);
  const uses = await taskInputUses(storage, repo, task);
  const walked = partitioned.filter((index) => uses[index]!.walked);
  return new Set(walked.length === 0 ? partitioned : walked);
}

/**
 * Plans the pieces of a task whose work is split over its inputs
 * ({@link planPieces}), cut over the partitioned inputs its program goes over.
 *
 * @remarks
 * Every partitioned input is cut at the same keys, but one the program only
 * looks keys up in costs a unit what it looks up, however much it holds, so it
 * moves no cut: a few rows joined to a large collection by key are one piece,
 * where cutting over the heavier would start a unit for each of its pieces.
 *
 * Whoever plans a task's pieces plans them here — its run, a `first` split
 * call's, and an explain — so each finds the pieces the others ran.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param task - The task, which {@link isSplitTask}, and no `e3.forEach` task
 * @param inputHashes - Its input hashes, in input order
 * @param options - `signal`, which stops the planning between pieces
 * @returns The pieces, the input they were cut over, and the sizes they were
 *   cut at
 * @throws As {@link planPieces} does
 */
export async function planTaskPieces(
  storage: StorageBackend,
  repo: string,
  task: TaskObject,
  inputHashes: readonly string[],
  options: { readonly signal?: AbortSignal } = {},
): Promise<PiecePlan> {
  return planPieces(storage, repo, task.inputs, inputHashes, pieceSizes, {
    ...(options.signal !== undefined && { signal: options.signal }),
    over: await cutInputs(storage, repo, task),
  });
}

/**
 * Whether a task's work is split over its inputs, and so runs on the engine: an
 * East body on a stock runner, emitting its output, with an input marked with
 * `e3.partition` or `e3.forEach`. One whose output is a collection its
 * operations are applied to (`patch`) runs as one unit: a piece of it would
 * leave a whole collection, not a part of one.
 *
 * @param task - The task object
 * @returns Whether the task runs on the engine
 */
export function isSplitTask(task: TaskObject): boolean {
  const output = task.output.kind.type;
  return task.body.type === 'east' && task.runner.type !== 'custom' && output !== 'value' && output !== 'patch'
    && task.inputs.some((input) => input.partition.type === 'some');
}

/**
 * Whether a task fans out one unit per item of a collection (`e3.forEach`).
 *
 * @param task - The task object
 * @returns Whether the task has an `each` split input
 */
export function isForEachTask(task: TaskObject): boolean {
  return task.inputs.some((input) => input.partition.type === 'some' && input.partition.value.type === 'each');
}

/**
 * Runs one unit of a split task on a cache miss, recording its execution under
 * the task and `inputHashes`.
 *
 * @param inputHashes - The unit's inputs as its execution records them: a
 *   piece's inputs, or a merge's
 * @param ids - The execution's identity
 * @param merge - What a merge unit merges, or `null` for a piece
 * @param expectedPeakBytes - The memory the unit is expected to need: the
 *   largest peak a unit of its stage has reached in the run, or its stage's
 *   estimate; `undefined` while there is neither
 * @param own - Whether the unit is the task's own execution (see
 *   {@link SplitUnit.own}), which its record then does not call a unit
 * @param guessed - Whether `expectedPeakBytes` is a guess from what the
 *   unit holds of its rows decoded, which no run of its program measured
 *   ({@link SplitTask.stagePeakGuessed})
 * @param scope - The execution of the task the unit runs in
 *   ({@link SplitTask.scope}); none for the one unit of a task that is one
 *   piece
 * @param expectedPeakWatch - Live view of the stage's expected peak memory
 *   ({@link SplitTask.stageEstimate}); none for a single-piece task
 * @returns The execution's result
 */
export type UnitExecutor = (
  inputHashes: string[],
  ids: ExecutionIds,
  merge: MergeParts | null,
  expectedPeakBytes: number | undefined,
  own: boolean,
  guessed?: boolean,
  scope?: SplitScope,
  expectedPeakWatch?: ExpectedPeakWatch,
) => Promise<ExecutionResult>;

/**
 * The units of a stage, in index order: a unit per piece, over its inputs; or,
 * for a merge level, a unit per run of a group's entries that holds two or
 * more, in group order. A run of one passes through to the next level.
 *
 * @remarks
 * A unit's execution is cached on the task and `inputsHash(unit.inputs)`, so
 * this is what a unit's identity is made from, for the drivers and for gc.
 *
 * @param stage - The stage, as its `$plan` holds it
 * @returns The stage's units
 */
export function stageUnits(stage: UnitPlanStage): SplitUnit[] {
  if (stage.type === 'pieces') return stage.value.map((inputs) => ({ inputs: [...inputs], merge: null, own: false }));
  return stage.value.groups.flatMap((group) => {
    const range = group.range.type === 'some' ? group.range.value : null;
    return mergeTreeGroups(group.entries)
      .filter((entries) => entries.length >= 2)
      .map((entries) => ({ inputs: [MERGE_UNIT, ...(range === null ? [] : [range]), ...entries], merge: { parts: entries, range }, own: false }));
  });
}

/**
 * How an execution settled, as its line in a log says it: a unit's in its
 * split task's, a step's task's in its loop's.
 *
 * @param result - The execution's result
 * @returns The word for how it ended, and ` peak=<bytes>` when its runner
 *   reported a peak, which ends the line
 */
export function settledAs(result: ExecutionResult): { readonly state: 'cancelled' | 'cached' | 'completed' | 'failed'; readonly peak: string } {
  return {
    state: result.cancelled ? 'cancelled' : result.cached ? 'cached' : result.state === 'success' ? 'completed' : 'failed',
    peak: result.peakBytes === undefined ? '' : ` peak=${result.peakBytes}`,
  };
}

/** A unit whose executor or cache probe threw — not the unit's own failure —
 *  with its index in its stage. */
export interface ThrownUnit {
  readonly index: number;
  readonly error: unknown;
}

/** A stage of a split task: units that run in any order, as many at once as
 *  the driver allows. */
export interface SplitStage {
  /** The stage's `$plan` object; `null` for a task that is one piece, whose
   *  one unit is the task's own execution. */
  readonly plan: string | null;
  /** The units, in index order: the order a failure is attributed in. */
  readonly units: readonly SplitUnit[];
  /** The merge level, from 1, and the number of levels the merges take;
   *  `null` for the pieces. */
  readonly merge: { readonly level: number; readonly levels: number } | null;
}

/**
 * A task whose work is split over its inputs, as the stages its units run in.
 *
 * @remarks
 * A driver opens the task and runs the stage's units, each probed in the
 * execution cache first unless the run is forced: one alone while the stage is
 * {@link measuring}, and then the rest, each expecting to need
 * {@link stagePeak}. A stage that starts with an estimate
 * (`ExecuteOptions.firstWave`) does not measure: all its units may start. It
 * reports each unit as it starts and as it settles, and advances the task
 * once every unit it started has settled: to the next stage,
 * or to the task's end. The task's own execution is recorded here: `running`
 * when its first stage starts, and its outcome when it ends, with the largest
 * peak of its units. A task that is one piece runs that unit under its own
 * identity, and records nothing more.
 */
export class SplitTask {
  /** The sizes the pieces were cut at, whose middle size a merge range aims
   *  for; `null` for a stage taken up from a plan, until a merge needs them. */
  private sizes: PieceSizes | null = null;
  /** The partitioned inputs the planning opened, by position, which the first
   *  run's estimate reads rather than decode their manifests again; none for
   *  a stage taken up from a plan. */
  private opened: ReadonlyMap<number, DatasetSegments> = new Map();
  /** The stage in progress, as its units see it. */
  private current!: SplitStage;
  /** The stage in progress, as its plan holds it; `null` for one piece. */
  private planned: UnitPlanStage | null = null;
  /** For each unit of a merge level, the group and the run of it it merges. */
  private runs: { group: number; run: number }[] = [];
  /** The level's groups, split into the runs its units merge. */
  private levelRuns: string[][][] = [];
  /** The phase the stage's units report their progress in. */
  private phase: PartitionProgress['phase'] = 'partition';
  /** The units of the stage that succeeded. */
  private done = 0;
  /** Whether the sidecar names a plan this task wrote, to clear when it ends. */
  private rooted = false;
  /** Whether the task's own execution is recorded `running`: from its first
   *  stage until it ends. */
  private running = false;
  /** Whether a terminal outcome (`finish` or `handBack`) has already been written. */
  private finished = false;
  /** The task's log appends, one at a time: a record waits for them. */
  private logWrites: Promise<void> = Promise.resolve();
  /** Whether the task took up a stage a plan named, rather than planning its
   *  pieces. */
  private tookUp = false;
  /** The units of the stage that settled, however they ended. */
  private settled = 0;
  /** The largest peak a unit of the stage has reached, in bytes. */
  private stagePeakBytes: number | undefined;
  /** The task's previous peak, in bytes — the largest among its latest
   *  successful executions — read once when the task opens to start its
   *  stages with an estimate; `undefined` when none recorded one. */
  private previousPeak: number | undefined;
  /** What the stage expects each unit to need before any has settled, and
   *  where that came from: the task's previous peak; what the largest piece
   *  holds of its rows decoded; or, for a merge level, the peak the task's
   *  units have reached in this run. `null` for a stage that measures. */
  private estimate: { readonly bytes: number; readonly from: 'previous' | 'rows' | 'run' } | null = null;
  /** The largest peak any unit of the task has reached, in bytes: the one its
   *  own execution records. */
  private peakBytes: number | undefined;
  /** Subscribers observing the current stage's {@link stagePeak} and {@link stagePeakGuessed}. */
  private stageListeners = new Set<() => void>();
  /** Per-stage live watch handed to units launched in the current stage. */
  private currentStageWatch: ExpectedPeakWatch | undefined;
  /** This execution's split scope ({@link scope}): an id made afresh, of
   *  nothing the task runs over, and its end. */
  private readonly scopeId = uuidv7();
  private readonly scopeEnded = new AbortController();
  /** Whether the task splits per collection item (`e3.forEach`) rather than by
   *  byte-range pieces (`e3.partition`). */
  private readonly forEach: boolean;
  /** The parts the task was given to assemble, in place of pieces it plans
   *  ({@link open}); `null` for a task that plans its pieces. */
  private given: readonly string[] | null = null;

  private constructor(
    private readonly storage: StorageBackend,
    private readonly repo: string,
    private readonly taskHash: string,
    private readonly task: TaskObject,
    private readonly inputHashes: string[],
    private readonly ids: ExecutionIds,
    private readonly options: ExecuteOptions,
    /** The owner the task's own execution is recorded under, whose identity
     *  its `running` and `interrupted` records carry. */
    private readonly owner: ExecutionOwner | null,
  ) {
    this.forEach = isForEachTask(task);
  }

  /** The stage in progress. */
  get stage(): SplitStage {
    return this.current;
  }

  /** Whether the task took up a stage a `$plan` named, rather than planning
   *  its pieces. */
  get resumed(): boolean {
    return this.tookUp;
  }

  /**
   * Whether the stage is measuring: none of its units has settled yet, and it
   * started with no estimate. A driver runs one unit of the stage while it
   * measures, and the rest once that one has settled.
   */
  get measuring(): boolean {
    return this.settled === 0 && this.estimate === null;
  }

  /**
   * The memory, in bytes, a unit of the stage is expected to need: the largest
   * peak resident memory a unit of the stage has reached in this run — as its
   * runner reported it, or as the execution record of one the cache served
   * holds it — or the stage's estimate, whichever is larger; `undefined` until
   * there is either. Each stage measures afresh: the pieces, and each level of
   * their merges.
   */
  get stagePeak(): number | undefined {
    if (this.estimate === null) return this.stagePeakBytes;
    // The task's previous peak is the same program's, and only raised; an
    // estimate made in this run gives way to the stage's own peaks.
    if (this.estimate.from === 'previous') return Math.max(this.estimate.bytes, this.stagePeakBytes ?? 0);
    return this.stagePeakBytes ?? this.estimate.bytes;
  }

  /**
   * Whether {@link stagePeak} is a guess from what a piece holds of its rows
   * decoded: the stage started with no peak of the task to go by, and none of
   * its units has reported one yet. A unit is then not capped by what it
   * reserves, since no run of the program measured it.
   */
  get stagePeakGuessed(): boolean {
    return this.estimate?.from === 'rows' && this.stagePeakBytes === undefined;
  }

  /**
   * Live view of this stage's {@link stagePeak} and {@link stagePeakGuessed}
   * ({@link ExpectedPeakWatch}) so queued units tighten their reservations as
   * soon as an earlier unit settles; `undefined` for a single-piece task.
   */
  get stageEstimate(): ExpectedPeakWatch | undefined {
    return this.currentStageWatch;
  }

  /**
   * The execution the stage's units run in, as each is given it
   * ({@link SplitScope}): one id for every stage of this execution, which
   * ends as the execution ends — however it ends, or once it is left
   * mid-stage — or once its driver lets it go ({@link endScope}). A piece
   * feeds a later unit unless the task's output is an array, whose pieces'
   * outputs are concatenated here; a merge does below the last level. None
   * for a task that is one piece, whose one unit is the task's own
   * execution.
   */
  get scope(): SplitScope | undefined {
    if (this.current.plan === null) return undefined;
    const merge = this.current.merge;
    const feeds = merge === null ? this.task.output.kind.type !== 'array' : merge.level < merge.levels;
    return { id: this.scopeId, feeds, ended: this.scopeEnded.signal };
  }

  /**
   * Ends the execution's {@link scope}: what its end does, and what a driver
   * does that lets the task go otherwise, as when advancing it threw. No unit
   * of the execution runs after it. Ending it again does nothing.
   */
  endScope(): void {
    this.stageListeners.clear();
    this.scopeEnded.abort();
  }

  /**
   * Opens a split task at its first stage: the stage `plan` names, when it is
   * one of this task's over these inputs, or else its pieces, planned now.
   *
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param taskHash - Hash of the task object
   * @param task - The task, which {@link isSplitTask}
   * @param inputHashes - The task's input hashes
   * @param ids - The task's own execution identity
   * @param options - The run's signal and progress callback
   * @param plan - The `$plan` of a stage the task was in, or `null`
   * @param owner - The owner the task's own execution is recorded under while
   *   its stages run: the process that drives them, which a probe finds
   *   exited if the execution cannot finish, or `null` for none, whose
   *   execution is never repaired as interrupted — what a driver passes when no
   *   other process can check its liveness. The execution's `running` record
   *   carries its pid, start time and boot id; pid 0 for none.
   * @param parts - The parts to assemble, in order, in place of pieces planned
   *   over the task's inputs: what a loop's steps added, for the task that
   *   collects them. The task then has no pieces stage: it opens at its first
   *   level of merges, or ends at once when its parts need none.
   * @returns The task; or its execution — recorded `error` when its pieces
   *   cannot be planned, or its outcome when it ended without a stage to run
   * @throws {Error} When the plan or the task's `running` record cannot be
   *   written.
   */
  static async open(
    storage: StorageBackend,
    repo: string,
    taskHash: string,
    task: TaskObject,
    inputHashes: string[],
    ids: ExecutionIds,
    options: ExecuteOptions,
    plan: string | null,
    owner: ExecutionOwner | null,
    parts?: readonly string[],
  ): Promise<SplitTask | ExecutionResult> {
    const split = new SplitTask(storage, repo, taskHash, task, inputHashes, ids, options, owner);
    split.given = parts ?? null;
    if (options.firstWave === 'estimate') split.previousPeak = await previousPeak(storage, repo, taskHash);
    let stage: UnitPlanStage | null = null;
    // The plan of the stage before the one taken up, which its plan names.
    let previous: string | null = null;
    if (plan !== null) {
      try {
        const named = decodeUnitPlan(await storage.objects.read(repo, plan));
        if (named.task === taskHash && named.inputs === ids.inHash) {
          stage = named.stage;
          previous = named.previous.type === 'some' ? named.previous.value : null;
          // The stages before this one reached it; this one adds its own.
          split.peakBytes = named.peakBytes.type === 'some' ? Number(named.peakBytes.value) : undefined;
        } else if (named.task === taskHash && (await storage.refs.executionPlanRead(repo, taskHash, named.inputs)) === plan) {
          // A stage of the task over inputs it no longer has, which nothing
          // takes up again: it is no longer rooted.
          await storage.refs.executionPlanWrite(repo, taskHash, named.inputs, null);
        }
      } catch {
        // Gone, or not a unit plan: the pieces are planned again.
      }
    }
    split.tookUp = stage !== null;
    if (stage === null && parts !== undefined) return split.openGiven(parts);
    // The input the pieces or items are planned over, when planned here.
    let cut: PiecePlan | null = null;
    let eachPlan: ForEachPlan | null = null;
    try {
      if (stage === null) {
        if (split.forEach) {
          eachPlan = await planForEach(storage, repo, task.inputs, inputHashes, options.signal === undefined ? {} : { signal: options.signal });
          split.sizes = pieceSizes(eachPlan.inputBytes);
          if (eachPlan.items.length === 0) {
            const emptyHash = await split.emptyOutput();
            if (typeof emptyHash !== 'string') return emptyHash;
            const path = task.inputs[eachPlan.input]!.path;
            const over = path.length === 0 ? `input-${eachPlan.input + 1}` : pathToString(path);
            split.current = { plan: null, units: [], merge: null };
            split.log(`plan forEach=0 over=${over} bytes=${eachPlan.inputBytes}\n`);
            return await split.successResult(emptyHash);
          }
          // Every e3.forEach unit receives its unwrapped item, even when there
          // is only one item — never `own: true` over the whole collection.
          stage = variant('pieces', eachPlan.items);
        } else {
          cut = await planTaskPieces(storage, repo, task, inputHashes, options.signal === undefined ? {} : { signal: options.signal });
          split.sizes = cut.sizes;
          split.opened = cut.opened;
          if (cut.pieces.length === 1) {
            split.current = { plan: null, units: [{ inputs: [...inputHashes], merge: null, own: true }], merge: null };
            return split;
          }
          stage = variant('pieces', cut.pieces);
        }
      }
    } catch (err) {
      // A run aborted while it planned stops between pieces/items, as it stops
      // between units.
      if (options.signal?.aborted) return split.cancel();
      return split.errorResult(`Failed to plan the task's ${split.forEach ? 'items' : 'pieces'}: ${messageOf(err)}`);
    }
    await split.begin(stage, previous);

    await split.recordRunning();
    // The log says which input the pieces/items were planned over: the heaviest
    // the program goes over, or the forEach collection. An input with no path — a
    // split call's, an index build's — is named by its position, 1-based, as
    // the planner's errors name it.
    if (cut !== null) {
      const path = task.inputs[cut.primary]!.path;
      const over = path.length === 0 ? `input-${cut.primary + 1}` : pathToString(path);
      split.log(`plan pieces=${cut.pieces.length} over=${over} bytes=${cut.primaryBytes}\n`);
    } else if (eachPlan !== null) {
      const path = task.inputs[eachPlan.input]!.path;
      const over = path.length === 0 ? `input-${eachPlan.input + 1}` : pathToString(path);
      split.log(`plan forEach=${eachPlan.items.length} over=${over} bytes=${eachPlan.inputBytes}\n`);
    }
    split.logWave();
    return split;
  }

  /** Records the task's execution `running` while its units run, under the
   *  owner its driver names, so a run that dies here is found interrupted;
   *  with no owner it never is. The owner is written first, so a run that dies
   *  between the two writes leaves no `running` record. */
  private async recordRunning(): Promise<void> {
    const { storage, repo, taskHash, ids, owner } = this;
    if (owner !== null) {
      await storage.refs.executionOwnerWrite(repo, taskHash, ids.inHash, ids.executionId, owner);
    }
    const identity = owner ?? NO_OWNER;
    await storage.refs.executionWrite(repo, taskHash, ids.inHash, ids.executionId, variant('running', {
      executionId: ids.executionId,
      inputHashes: this.inputHashes,
      startedAt: new Date(ids.startTime),
      pid: identity.pid,
      pidStartTime: identity.pidStartTime,
      bootId: identity.bootId,
      unit: false,
    }));
    this.running = true;
  }

  /** Opens a task at the parts it was given to assemble ({@link open}): its
   *  execution is recorded `running`, since grouping many parts by key range
   *  reads each, and the parts are assembled as a pieces stage's outputs are —
   *  to the task's end, or to its first level of merges. */
  private async openGiven(parts: readonly string[]): Promise<SplitTask | ExecutionResult> {
    this.current = { plan: null, units: [], merge: null };
    await this.recordRunning();
    this.log(`plan parts=${parts.length}\n`);
    if (parts.length === 0) {
      let empty: string | ExecutionResult;
      try {
        empty = await this.emptyOutput();
      } catch (err) {
        return this.errorResult(`Failed to store the empty output: ${messageOf(err)}`);
      }
      return typeof empty === 'string' ? this.successResult(empty) : empty;
    }
    return await this.assemble([...parts], null) ?? this;
  }

  /** The output of a task with nothing to assemble: a fold's `zero`, or the
   *  empty collection of the type its program emits into — or, for a task that
   *  runs no program, the type its body names. A task that runs as one unit
   *  has none, and its execution is recorded `error`. */
  private async emptyOutput(): Promise<string | ExecutionResult> {
    const { storage, repo, task } = this;
    const kind = task.output.kind;
    if (kind.type === 'fold') return storeDatasetBytes(storage, repo, await storage.objects.read(repo, kind.value.zero));
    if (kind.type === 'value' || kind.type === 'patch') return this.errorResult(`a task whose output kind is '${kind.type}' runs as one unit, and is never split`);
    if (task.body.type === 'collect') return storeCollection(storage, repo, task.body.value.type, []);
    if (task.body.type !== 'east') return this.errorResult('a split task runs an East program');
    // Changes are emitted into a Dict
    const into = kind.type === 'changes' ? 'dict' : kind.type;
    return storeCollection(storage, repo, emittedCollectionType(await storage.objects.read(repo, task.body.value.program), into), []);
  }

  /**
   * Reports a unit of the stage started.
   *
   * @param index - The unit's index in the stage
   */
  unitStarted(index: number): void {
    this.options.onPartitionProgress?.({ phase: this.phase, index, total: this.current.units.length, completed: this.done, state: 'started' });
  }

  /**
   * Reports a unit of the stage settled: its peak, toward {@link stagePeak};
   * its line in the task's log, naming its execution and its peak memory when
   * it has one, its peak last, and, on a line of its own after it, where its
   * time went when the host that ran it says so (`ExecutionResult.timing`):
   * `rack execution=<id> <timing>`; and its progress when it succeeded.
   *
   * @param index - The unit's index in the stage
   * @param result - The unit's result
   */
  unitSettled(index: number, result: ExecutionResult): void {
    const beforePeak = this.stagePeak;
    const beforeGuessed = this.stagePeakGuessed;
    this.settled++;
    if (result.peakBytes !== undefined) {
      this.stagePeakBytes = Math.max(this.stagePeakBytes ?? 0, result.peakBytes);
      this.peakBytes = Math.max(this.peakBytes ?? 0, result.peakBytes);
    }
    if (this.stagePeak !== beforePeak || this.stagePeakGuessed !== beforeGuessed) {
      for (const listener of [...this.stageListeners]) listener();
    }
    const total = this.current.units.length;
    if (this.current.plan !== null) {
      const merge = this.current.merge;
      const label = merge === null ? `${this.forEach ? 'item' : 'piece'} ${index + 1}/${total}` : `${this.phase} level ${merge.level}/${merge.levels} unit ${index + 1}/${total}`;
      const { state, peak } = settledAs(result);
      // Where its time went is a line of its own, after the unit's, so the
      // unit's line ends with its peak, as its grammar has it
      const timing = result.timing === undefined ? '' : `rack execution=${result.executionId} ${result.timing}\n`;
      this.log(`${label} ${state} task=${this.taskHash} inputs=${result.inputsHash} execution=${result.executionId} duration=${result.duration}${peak}\n${timing}`);
    }
    if (result.state === 'success') {
      this.done++;
      this.options.onPartitionProgress?.({
        phase: this.phase, index, total, completed: this.done, state: 'completed', cached: result.cached, duration: result.duration,
        ...(result.timing !== undefined && { timing: result.timing }),
      });
    }
  }

  /**
   * Advances the task once every unit of the stage the driver started has
   * settled: to its next stage, or to its end, which is recorded.
   *
   * @param results - Each unit's result, `undefined` for one that never ran
   * @param thrown - The units whose executor or cache probe threw
   * @returns The task's execution when it has ended — by an abort, the
   *   lowest-index failing unit, or its assembled output — or `null` when the
   *   next stage is in {@link stage}
   * @throws The error of the lowest-index unit that threw, once the task's
   *   execution is recorded `error`; or an error writing the next stage's plan.
   */
  async advance(results: readonly (ExecutionResult | undefined)[], thrown: readonly ThrownUnit[]): Promise<ExecutionResult | null> {
    const stage = this.current;
    const describe = (index: number): string => stage.merge === null
      ? `${this.forEach ? 'Item' : 'Piece'} ${index + 1} of ${stage.units.length}`
      : `${this.phase === 'merge' ? 'Merge' : 'Combine'} unit ${index + 1} of ${stage.units.length} at level ${stage.merge.level} of ${stage.merge.levels}`;
    if (stage.plan === null) {
      // One piece: its unit is the task's own execution.
      if (thrown.length > 0) throw thrown[0]!.error;
      return results[0] ?? this.cancel();
    }
    if (thrown.length > 0) {
      const unit = thrown.reduce((lowest, next) => (next.index < lowest.index ? next : lowest));
      try {
        await this.errorResult(`${describe(unit.index)} could not run: ${messageOf(unit.error)}`);
      } catch {
        // The record cannot be written either: the unit's own error stands.
      }
      throw unit.error;
    }
    if (this.options.signal?.aborted || results.some((result) => result?.cancelled)) return this.cancel();
    // Every unit that did not succeed was handed back by its runner
    // (`TaskResult.handedBack`), and none failed of its own: the task is
    // handed back, its stage kept for the run that takes it up again
    const unfinished = results.filter((result): result is ExecutionResult => result !== undefined && (result.state !== 'success' || result.outputHash === null));
    if (unfinished.length > 0 && unfinished.every((result) => result.handedBack !== undefined)) return this.handBack(unfinished[0]!.handedBack!);
    const failed = results.findIndex((result) => result !== undefined && (result.state !== 'success' || result.outputHash === null));
    if (failed >= 0) {
      const unit = results[failed]!;
      const detail = unit.state === 'failed'
        ? `failed (exit code ${unit.exitCode})${unit.error ? `: ${unit.error}` : ''}`
        // A unit reaching here in the success state wrote no output — an
        // executor's broken promise rather than a failure it reported — so it
        // is named for what it is.
        : unit.state === 'success'
          ? 'reported success without writing an output'
          : `errored: ${unit.error}`;
      return unit.state === 'failed'
        ? this.failedResult(unit.exitCode, `${describe(failed)} ${detail}`)
        : this.errorResult(`${describe(failed)} ${detail}`);
    }
    const outputs = results.map((result) => result!.outputHash!);

    // A merge level: the next level's groups are each run's output, or its one
    // entry.
    const planned = this.planned!;
    if (planned.type === 'merge') {
      const next = this.levelRuns.map((groupRuns) => groupRuns.map((run) => run[0]!));
      this.runs.forEach(({ group, run }, index) => {
        next[group]![run] = outputs[index]!;
      });
      const groups: UnitPlanGroup[] = planned.value.groups.map((group, g) => ({ range: group.range, entries: next[g]! }));
      const { level, levels } = planned.value;
      if (level === levels) return this.assembled(groups, groups[0]!.entries[0]!);
      await this.begin(variant('merge', { level: level + 1n, levels, groups }), stage.plan);
      return null;
    }

    // The pieces, assembled by the output kind.
    return this.assemble(outputs, stage.plan);
  }

  /**
   * Assembles outputs by the task's output kind — its pieces', or the parts it
   * was given: an array's are concatenated, which ends the task; a set's, a
   * dict's or a changes' are grouped where their key ranges overlap, and a
   * fold's are one group, which the first level of merges then takes up.
   *
   * @param outputs - The outputs, in piece order: one at least
   * @param previous - The plan of the stage that wrote them, which the first
   *   merge level's plan names; `null` for parts the task was given
   * @returns The task's execution when it has ended, or `null` when its first
   *   level of merges is in {@link stage}
   */
  private async assemble(outputs: string[], previous: string | null): Promise<ExecutionResult | null> {
    const kind = this.task.output.kind.type;
    const whose = this.given === null ? "pieces'" : "steps'";
    if (kind === 'array') {
      let outputHash: string;
      try {
        const { typeValue } = await DatasetSegments.open(this.storage, this.repo, outputs[0]!);
        outputHash = await storeCollection(this.storage, this.repo, typeValue, outputs.map((stored) => ({ stored })));
      } catch (err) {
        return this.errorResult(`Failed to concatenate the ${whose} outputs: ${messageOf(err)}`);
      }
      return this.successResult(outputHash);
    }
    const groups: UnitPlanGroup[] = [];
    if (kind === 'fold') {
      groups.push({ range: none, entries: outputs });
    } else if (kind === 'set' || kind === 'dict' || kind === 'changes') {
      // The outputs whose key ranges overlap merge over key ranges; one whose
      // range overlaps none is its own result.
      try {
        for (const component of (await mergeComponents(this.storage, this.repo, outputs)).components) {
          const parts = component.partitions.map((p) => outputs[p]!);
          if (parts.length === 1) {
            groups.push({ range: none, entries: parts });
            continue;
          }
          if (this.options.signal?.aborted) return await this.cancel();
          for (const range of await planMergeRanges(this.storage, this.repo, parts, (await this.cutSizes()).target)) {
            groups.push({ range: some(range), entries: parts });
          }
        }
      } catch (err) {
        return this.errorResult(`Failed to group the ${whose} outputs by key range: ${messageOf(err)}`);
      }
    } else {
      return this.errorResult(`a task whose output kind is '${kind}' runs as one unit, and is never split into pieces`);
    }
    const levels = mergeTreeLevels(groups.map((group) => group.entries.length));
    if (levels === 0) return this.assembled(groups, outputs[0]!);
    await this.begin(variant('merge', { level: 1n, levels: BigInt(levels), groups }), previous);
    return null;
  }

  /**
   * Ends the task stopped because the run was aborted: its execution is
   * recorded `cancelled`, for the reason `aborted`, with the cause as the last
   * line of its stderr log.
   *
   * @returns The task's execution
   */
  async cancel(): Promise<ExecutionResult> {
    const cause = "cancelled: e3 stopped the task's units because the run was aborted";
    this.endScope();
    if (this.finished) return this.ended('error', cause, null, true);
    await this.stoppedLine(cause);
    await this.finish(variant('cancelled', {
      executionId: this.ids.executionId,
      inputHashes: this.inputHashes,
      startedAt: new Date(this.ids.startTime),
      completedAt: new Date(),
      unit: false,
      reason: { kind: variant('aborted', null), message: cause },
    }));
    return this.ended('error', cause, null, true);
  }

  /**
   * Leaves the task mid-stage, for a run that yields, or that another process
   * took up: its execution is recorded `interrupted`, for the reason
   * `yielded`, once the reason is the last line of its stderr log and the log
   * is flushed, and its plan stays rooted for the run that takes the stage up
   * again. A task that has ended is left as it ended.
   *
   * @param by - Why the task is left: the run `yielded`, or another process
   *   took it up (`superseded`), which its log's last line says
   */
  async suspend(by: 'yielded' | 'superseded' = 'yielded'): Promise<void> {
    // A run that takes the stage up is another execution, with its own scope
    this.endScope();
    if (!this.running) return;
    const cause = by === 'yielded'
      ? 'interrupted: the run yielded mid-stage, and a resumed run takes the stage up again'
      : 'interrupted: another process took the run up mid-stage, and takes the stage up again';
    await this.stoppedLine(cause);
    await this.flushLog();
    await this.storage.refs.executionWrite(this.repo, this.taskHash, this.ids.inHash, this.ids.executionId, variant('interrupted', {
      executionId: this.ids.executionId,
      inputHashes: this.inputHashes,
      startedAt: new Date(this.ids.startTime),
      completedAt: new Date(),
      pid: (this.owner ?? NO_OWNER).pid,
      unit: false,
      reason: { kind: variant('yielded', null), message: cause },
    }));
  }

  /**
   * Leaves the task mid-stage for the units its runners handed back
   * (`TaskResult.handedBack`), none failing of its own: no failure of the
   * task's. Its execution is recorded `interrupted`, the reason the last line
   * of its stderr log, and its plan stays rooted for the run that takes the
   * stage up again.
   *
   * @param reason - Why the first such unit was handed back
   * @returns The task's result, which hands the task back
   */
  private async handBack(reason: string): Promise<ExecutionResult> {
    this.endScope();
    const cause = `interrupted: a unit of it was handed back (${reason}), and a run takes the stage up again`;
    await this.stoppedLine(cause);
    await this.flushLog();
    this.running = false;
    this.finished = true;
    await this.storage.refs.executionWrite(this.repo, this.taskHash, this.ids.inHash, this.ids.executionId, variant('interrupted', {
      executionId: this.ids.executionId,
      inputHashes: this.inputHashes,
      startedAt: new Date(this.ids.startTime),
      completedAt: new Date(),
      pid: (this.owner ?? NO_OWNER).pid,
      unit: false,
      reason: { kind: variant('host', 'handed_back'), message: cause },
    }));
    return { ...this.ended('error', cause, null, false), handedBack: reason };
  }

  /** Appends why the task stopped, `e3: <cause>`, as the last line of its
   *  stderr log, after every line the task logged; a line that cannot be
   *  written is warned of, and the task's end is recorded all the same. */
  private async stoppedLine(cause: string): Promise<void> {
    await this.logWrites;
    try {
      await this.storage.logs.append(this.repo, this.taskHash, this.ids.inHash, this.ids.executionId, 'stderr', `e3: ${cause}\n`);
    } catch (err) {
      console.warn(`Failed to append stderr log: ${messageOf(err)}`);
    }
  }

  /** Appends a line to the task's log, after every line before it; a line
   *  that cannot be written is warned of, and the task goes on. */
  private log(line: string): void {
    this.logWrites = this.logWrites.then(async () => {
      try {
        await this.storage.logs.append(this.repo, this.taskHash, this.ids.inHash, this.ids.executionId, 'stdout', line);
      } catch (err) {
        console.warn(`Failed to append the task's log: ${messageOf(err)}`);
      }
    });
  }

  /** Makes the task's log whole for every reader before a record of its end
   *  (`LogStore.flush`); a log that cannot be flushed is warned of, and the
   *  record is written all the same. */
  private async flushLog(): Promise<void> {
    try {
      await this.storage.logs.flush(this.repo, this.taskHash, this.ids.inHash, this.ids.executionId);
    } catch (err) {
      console.warn(`Failed to flush the task's log: ${messageOf(err)}`);
    }
  }

  /** The sizes the pieces were cut at: those the planning found, or, for a
   *  stage taken up from a plan, those the heaviest input they are cut over
   *  gives, as the planning weighed it. A task given its parts was cut from no
   *  input: its sizes are those an input of the parts' weight together gives,
   *  so a merge range holds about what a piece of such an input would. */
  private async cutSizes(): Promise<PieceSizes> {
    if (this.sizes === null) {
      if (this.given !== null) {
        let bytes = 0;
        // A few manifests at a time: a loop may have run many steps.
        for (let at = 0; at < this.given.length; at += ESTIMATE_READS) {
          const opened = await Promise.all(this.given.slice(at, at + ESTIMATE_READS).map((part) => DatasetSegments.open(this.storage, this.repo, part)));
          for (const part of opened) bytes += part.bytes;
        }
        this.sizes = pieceSizes(bytes);
        return this.sizes;
      }
      const weights = await Promise.all([...await cutInputs(this.storage, this.repo, this.task)]
        .map((index) => DatasetSegments.open(this.storage, this.repo, this.inputHashes[index]!).then((opened) => opened.bytes)));
      this.sizes = pieceSizes(Math.max(0, ...weights));
    }
    return this.sizes;
  }

  /** Starts a stage: writes its plan, naming the plan of the stage before it
   *  and the largest peak the stages before it reached, roots it, and lists its
   *  units. A plan is made of the stage's outputs and the execution records of
   *  the units before it, so writing it again, as a driver taking up a stage
   *  does, writes the same object. */
  private async begin(stage: UnitPlanStage, previous: string | null): Promise<void> {
    const plan = await this.storage.objects.write(this.repo, encodeUnitPlan({
      kind: UNIT_PLAN_KIND,
      task: this.taskHash,
      inputs: this.ids.inHash,
      stage,
      previous: previous === null ? none : some(previous),
      peakBytes: this.peakBytes === undefined ? none : some(BigInt(this.peakBytes)),
    }));
    await this.storage.refs.executionPlanWrite(this.repo, this.taskHash, this.ids.inHash, plan);
    this.rooted = true;
    this.planned = stage;
    this.done = 0;
    this.settled = 0;
    this.stagePeakBytes = undefined;
    this.stageListeners.clear();
    const listeners = new Set<() => void>();
    this.stageListeners = listeners;
    this.currentStageWatch = {
      current: () => this.stagePeak,
      guessed: () => this.stagePeakGuessed,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    };
    if (stage.type === 'pieces') {
      this.phase = 'partition';
      this.current = { plan, units: stageUnits(stage), merge: null };
    } else {
      const { level, levels, groups } = stage.value;
      this.phase = this.task.output.kind.type === 'fold' ? 'combine' : 'merge';
      this.levelRuns = groups.map((group) => mergeTreeGroups(group.entries));
      // Each unit's group and run, in the order stageUnits lists the units.
      this.runs = this.levelRuns.flatMap((groupRuns, group) =>
        groupRuns.flatMap((entries, run) => (entries.length < 2 ? [] : [{ group, run }])));
      this.current = { plan, units: stageUnits(stage), merge: { level: Number(level), levels: Number(levels) } };
    }
    this.estimate = this.options.firstWave === 'estimate' ? await this.estimateOf(this.current.units) : null;
    // The inputs as planned are read by that estimate alone: their manifests,
    // decoded, are let go rather than held for the run.
    this.opened = new Map();
    // The first stage's line follows the plan's, once the task is running.
    if (this.running) this.logWave();
  }

  /** Says in the task's log what a stage that starts with an estimate expects
   *  each unit to need, and where that came from. */
  private logWave(): void {
    if (this.estimate === null) return;
    const merge = this.current.merge;
    const stage = merge === null ? (this.forEach ? 'items' : 'pieces') : `${this.phase} level ${merge.level}/${merge.levels}`;
    this.log(`wave ${stage} units=${this.current.units.length} estimate=${this.estimate.bytes} from=${this.estimate.from}\n`);
  }

  /**
   * What each unit of a stage that starts with an estimate is expected to
   * need: the task's previous peak; or, the first time the task runs, for its
   * pieces what the largest piece holds if it decodes its inputs whole, and
   * for a merge level the largest peak the task's units have reached in this
   * run. `null`, so the stage measures, when there is none, or what a piece
   * weighs cannot be read.
   */
  private async estimateOf(units: readonly SplitUnit[]): Promise<{ bytes: number; from: 'previous' | 'rows' | 'run' } | null> {
    if (this.previousPeak !== undefined) return { bytes: this.previousPeak, from: 'previous' };
    if (this.current.merge !== null) return this.peakBytes === undefined ? null : { bytes: this.peakBytes, from: 'run' };
    try {
      return { bytes: await piecesWeight(this.storage, this.repo, this.task, this.inputHashes, units, this.opened), from: 'rows' };
    } catch {
      return null;
    }
  }

  /** The task's output once every group has one entry: a fold's one partial,
   *  or a set's or a dict's groups concatenated in key order. */
  private async assembled(groups: readonly UnitPlanGroup[], typeOf: string): Promise<ExecutionResult> {
    const entries = groups.map((group) => group.entries[0]!);
    if (entries.length === 1) return this.successResult(entries[0]!);
    let outputHash: string;
    try {
      const { typeValue } = await DatasetSegments.open(this.storage, this.repo, typeOf);
      outputHash = await storeCollection(this.storage, this.repo, typeValue, entries.map((stored) => ({ stored })));
    } catch (err) {
      return this.errorResult(`Failed to concatenate the merged outputs: ${messageOf(err)}`);
    }
    return this.successResult(outputHash);
  }

  /** Records the task's outcome, once its log is written and flushed, and
   *  unroots its plan. */
  private async finish(status: ExecutionStatus): Promise<void> {
    this.endScope();
    await this.logWrites;
    await this.flushLog();
    this.running = false;
    this.finished = true;
    await this.storage.refs.executionWrite(this.repo, this.taskHash, this.ids.inHash, this.ids.executionId, status);
    if (this.rooted) {
      await this.storage.refs.executionPlanWrite(this.repo, this.taskHash, this.ids.inHash, null);
      this.rooted = false;
    }
  }

  private ended(state: 'failed' | 'error', error: string, exitCode: number | null, cancelled: boolean): ExecutionResult {
    return {
      inputsHash: this.ids.inHash,
      executionId: this.ids.executionId,
      cached: false,
      state,
      outputHash: null,
      exitCode,
      duration: Date.now() - this.ids.startTime,
      error,
      cancelled,
    };
  }

  /** Records a unit's own failure as the task's `failed`. */
  private async failedResult(exitCode: number | null, error: string): Promise<ExecutionResult> {
    await this.finish(variant('failed', {
      executionId: this.ids.executionId,
      inputHashes: this.inputHashes,
      startedAt: new Date(this.ids.startTime),
      completedAt: new Date(),
      exitCode: BigInt(exitCode ?? -1),
      peakBytes: this.peakBytes === undefined ? none : some(BigInt(this.peakBytes)),
      unit: false,
    }));
    return { ...this.ended('failed', error, exitCode, false), ...(this.peakBytes !== undefined && { peakBytes: this.peakBytes }) };
  }

  private async errorResult(error: string): Promise<ExecutionResult> {
    await this.finish(variant('error', {
      executionId: this.ids.executionId,
      inputHashes: this.inputHashes,
      startedAt: new Date(this.ids.startTime),
      completedAt: new Date(),
      message: error,
      unit: false,
    }));
    return this.ended('error', error, null, false);
  }

  private async successResult(outputHash: string): Promise<ExecutionResult> {
    // The task ends in the stage it ran last, whose plan names those before.
    const plan = this.current.plan;
    await this.finish(variant('success', {
      executionId: this.ids.executionId,
      inputHashes: this.inputHashes,
      outputHash,
      startedAt: new Date(this.ids.startTime),
      completedAt: new Date(),
      peakBytes: this.peakBytes === undefined ? none : some(BigInt(this.peakBytes)),
      plan: plan === null ? none : some(plan),
      unit: false,
    }));
    return {
      inputsHash: this.ids.inHash,
      executionId: this.ids.executionId,
      cached: false,
      state: 'success',
      outputHash,
      exitCode: 0,
      duration: Date.now() - this.ids.startTime,
      error: null,
      cancelled: false,
      ...(this.peakBytes !== undefined && { peakBytes: this.peakBytes }),
    };
  }
}

/** How a pool of units ended. */
interface PoolOutcome {
  /** Each unit's result, `undefined` for one that never ran. */
  results: (ExecutionResult | undefined)[];
  /** The units that threw. */
  thrown: ThrownUnit[];
}

/**
 * Runs `count` units: one at a time until `measured` holds, and then the rest,
 * at most `width` at once. The pool takes no unit after one fails or throws, or
 * once `signal` aborts, and waits for the units in flight, so none runs on
 * after the task's execution has ended.
 *
 * @param count - The number of units
 * @param width - The most units in flight at once
 * @param signal - The run's abort signal
 * @param measured - Whether the stage has measured a unit, so the rest may run
 *   at once
 * @param unit - Runs unit `index`
 * @returns How the pool ended
 */
async function runPool(
  count: number,
  width: number,
  signal: AbortSignal | undefined,
  measured: () => boolean,
  unit: (index: number) => Promise<ExecutionResult>,
): Promise<PoolOutcome> {
  const results: (ExecutionResult | undefined)[] = Array.from({ length: count }, () => undefined);
  const thrown: ThrownUnit[] = [];
  let next = 0;
  let stopped = false;
  /** Runs units until the pool takes no more, or while `probing`, until the
   *  stage has measured a unit. */
  const work = async (probing: boolean): Promise<void> => {
    while (!(probing && measured())) {
      const index = next++;
      if (index >= count || stopped || signal?.aborted) return;
      try {
        const result = await unit(index);
        results[index] = result;
        // A unit e3 stopped because the run was aborted is not a failure.
        if ((result.state !== 'success' || result.outputHash === null) && !result.cancelled) stopped = true;
      } catch (error) {
        thrown.push({ index, error });
        stopped = true;
        return;
      }
    }
  };
  await work(true);
  await Promise.all(Array.from({ length: Math.min(width, count) }, () => work(false)));
  return { results, thrown };
}

/** How a driver runs a split task on its own ({@link executeSplitTask}). */
export interface SplitTaskDriver {
  /** The most units in flight at once, a positive integer. */
  readonly width: number;
  /** The owner the task's own execution is recorded under while its stages
   *  run, or `null` for none (see {@link SplitTask.open}). */
  readonly owner: ExecutionOwner | null;
  /**
   * Whether a unit recorded `running` can still finish, as the runner that
   * started it judges it — its `TaskRunner.executionAlive` — for each unit's
   * probe of the execution cache. A driver whose units run on other hosts
   * passes its runner's, so a unit still running elsewhere is left as it is and
   * handed to the executor, which attaches to it rather than running it again.
   * The root entry's `executeSplitTask` takes it as optional, and judges as the
   * local runner does, on this host, without it.
   */
  readonly executionAlive: ExecutionLiveness;
}

/**
 * Executes a task whose work is split over its inputs on its own: runs each
 * stage's units in a pool, and records the result under the task's own
 * `(taskHash, inputsHash)` identity.
 *
 * @remarks
 * `taskExecute` calls it after its cache probe and task decode, and a remote
 * runner calls it for a task run outside the dataflow — an index build — with
 * an `execute` that runs each unit where it runs. The stage the plan sidecar
 * names is taken up again, so a run that stopped mid-task resumes where it
 * stopped. Every unit is probed in the execution cache here, with the driver's
 * judgement of whether a unit recorded `running` can still finish, and run by
 * `execute` only on a miss: a unit still running on another host is handed to
 * `execute` as it is, never rewritten as interrupted by a host that cannot see
 * it. A stage's first unit runs alone, and the rest then as many at once as
 * the driver's width, each expecting to need the largest peak the stage has
 * reached. The driver holds the task in memory from its first stage to its
 * end; one that cannot drives {@link SplitTask} a step at a time instead.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param taskHash - Hash of the task object
 * @param task - The task, which {@link isSplitTask}
 * @param inputHashes - The task's input hashes
 * @param ids - The task's execution identity
 * @param options - Execution options: the run's signal, progress callback and
 *   `force`
 * @param execute - Runs one unit on a cache miss
 * @param driver - The pool's width, the owner of the task's execution, and
 *   the judgement of whether a unit recorded running can still finish
 * @param parts - The parts to assemble, in order, in place of pieces planned
 *   over the task's inputs (see {@link SplitTask.open}); absent for a task
 *   that plans its pieces
 * @returns The task's execution result
 * @throws {RangeError} When the width is not a positive integer.
 * @throws The error of the lowest-index unit whose executor or cache probe
 *   threw, once the task's execution is recorded `error`.
 */
export async function executeSplitTask(
  storage: StorageBackend,
  repo: string,
  taskHash: string,
  task: TaskObject,
  inputHashes: string[],
  ids: ExecutionIds,
  options: ExecuteOptions,
  execute: UnitExecutor,
  driver: SplitTaskDriver,
  parts?: readonly string[],
): Promise<ExecutionResult> {
  const { width, owner, executionAlive } = driver;
  if (!(Number.isInteger(width) && width >= 1)) {
    throw new RangeError(`width must be a positive integer, got ${width}`);
  }
  let plan: string | null = null;
  try {
    plan = await storage.refs.executionPlanRead(repo, taskHash, ids.inHash);
  } catch {
    // Unreadable: the pieces are planned again.
  }
  const split = await SplitTask.open(storage, repo, taskHash, task, inputHashes, ids, options, plan, owner, parts);
  if (!(split instanceof SplitTask)) return split;
  try {
    for (;;) {
      const { units } = split.stage;
      const scope = split.scope;
      // Coalesce identical unit input sets within a stage (e.g. duplicate
      // elements in an Array passed to e3.forEach) so each distinct unit runs
      // at most once while every index receives its output in order.
      const unitRuns = new Map<string, Promise<ExecutionResult>>();
      const outcome = await runPool(units.length, width, options.signal, () => !split.measuring, async (index) => {
        const unit = units[index]!;
        split.unitStarted(index);
        const unitHash = inputsHash(unit.inputs);
        const existing = unitRuns.get(unitHash);
        let result: ExecutionResult;
        if (existing !== undefined) {
          const settled = await existing;
          result = settled.state === 'success' ? { ...settled, cached: true, duration: 0 } : settled;
        } else {
          const run = (async () => (options.force ? null : await probeExecutionCache(storage, repo, taskHash, unitHash, executionAlive))
            ?? await execute(unit.inputs, { inHash: unitHash, executionId: uuidv7(), startTime: Date.now() }, unit.merge, split.stagePeak, unit.own,
              split.stagePeakGuessed, scope, split.stageEstimate))();
          run.catch(() => {});
          unitRuns.set(unitHash, run);
          result = await run;
        }
        split.unitSettled(index, result);
        return result;
      });
      const result = await split.advance(outcome.results, outcome.thrown);
      if (result !== null) return result;
    }
  } finally {
    // However the task ends, its scope ends with it: one whose advance threw too
    split.endScope();
  }
}
